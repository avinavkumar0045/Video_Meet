/* Export only Keras checkpoints that pass numerical TensorFlow.js parity checks. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');
const tf = require('@tensorflow/tfjs');

const CHECKPOINT_DIR = path.join(__dirname, 'best_model_checkpoint/signer_independent/diverse_training');
const FRONTEND_DIR = path.join(__dirname, '../FRONTEND/public/model');
const PROBABILITY_TOLERANCE = 1e-4;
const PREPROCESSING_VERSION = 'dual-hand-pose-191-v1';

const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const sameArray = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const toArrayBuffer = buffer => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

function buildModel(reference) {
    const gru = reference.gruConfig;
    if (gru.units !== 64 || gru.reset_after !== false || gru.recurrent_activation !== 'sigmoid'
        || gru.activation !== 'tanh' || gru.return_sequences !== false || gru.use_bias !== true) {
        throw new Error('Unsupported GRU configuration. Train the TensorFlow.js-compatible model first.');
    }
    if (!sameArray(reference.inputShape, [30, 191])) {
        throw new Error('Unsupported model input shape.');
    }

    const model = tf.sequential();
    model.add(tf.layers.conv1d({ inputShape: reference.inputShape, filters: 96, kernelSize: 3, padding: 'same', activation: 'relu' }));
    model.add(tf.layers.maxPooling1d({ poolSize: 2 }));
    model.add(tf.layers.dropout({ rate: 0.25 }));
    model.add(tf.layers.conv1d({ filters: 64, kernelSize: 3, padding: 'same', activation: 'relu' }));
    model.add(tf.layers.dropout({ rate: 0.2 }));
    model.add(tf.layers.gru({
        units: gru.units,
        activation: gru.activation,
        recurrentActivation: gru.recurrent_activation,
        resetAfter: gru.reset_after,
        returnSequences: gru.return_sequences,
        useBias: gru.use_bias
    }));
    model.add(tf.layers.dropout({ rate: 0.25 }));
    model.add(tf.layers.dense({ units: 96, activation: 'relu' }));
    model.add(tf.layers.dense({ units: reference.labels.length, activation: 'softmax' }));
    return model;
}

function loadWeights(model, rawWeights) {
    const expected = model.weights.map(weight => weight.shape);
    if (rawWeights.length !== expected.length) {
        throw new Error('Checkpoint weight count does not match the model.');
    }
    rawWeights.forEach((weight, index) => {
        const size = expected[index].reduce((product, value) => product * value, 1);
        if (!sameArray(weight.shape, expected[index]) || weight.data.length !== size
            || !weight.data.every(Number.isFinite)) {
            throw new Error(`Invalid weight tensor ${index}: expected shape ${expected[index]}.`);
        }
    });
    const tensors = rawWeights.map(weight => tf.tensor(weight.data, weight.shape, 'float32'));
    try {
        model.setWeights(tensors);
    } finally {
        tensors.forEach(tensor => tensor.dispose());
    }
}

async function serializeModel(model) {
    let artifacts;
    await model.save(tf.io.withSaveHandler(async value => {
        artifacts = value;
        return { modelArtifactsInfo: tf.io.getModelArtifactsInfoForJSON(value) };
    }));
    return artifacts;
}

function argmax(values) {
    return values.reduce((best, value, index) => value > values[best] ? index : best, 0);
}

async function verifyParity(artifacts, reference, inputBuffer) {
    const rows = reference.probabilities;
    const inputSize = reference.inputShape.reduce((product, value) => product * value, 1);
    const sampleCount = Object.values(reference.sampleCounts).reduce((sum, count) => sum + count, 0);
    if (!rows.length || rows.length !== sampleCount || inputBuffer.length !== rows.length * inputSize * 4
        || rows.some(row => row.length !== reference.labels.length || !row.every(Number.isFinite))) {
        throw new Error('Malformed Keras parity fixture.');
    }
    const inputs = new Float32Array(toArrayBuffer(inputBuffer));
    const model = await tf.loadLayersModel(tf.io.fromMemory(artifacts));
    let maxError = 0;
    let totalError = 0;
    let disagreements = 0;
    let thresholdDisagreements = 0;

    try {
        for (let start = 0; start < rows.length; start += 16) {
            const count = Math.min(16, rows.length - start);
            const probabilities = tf.tidy(() => {
                const tensor = tf.tensor3d(inputs.subarray(start * inputSize, (start + count) * inputSize),
                    [count, ...reference.inputShape]);
                return model.predict(tensor).arraySync();
            });
            probabilities.forEach((scores, index) => {
                const expected = rows[start + index];
                const prediction = argmax(scores);
                const expectedPrediction = argmax(expected);
                if (prediction !== expectedPrediction) disagreements++;
                for (const threshold of [0.60, 0.70]) {
                    if ((scores[prediction] >= threshold) !== (expected[expectedPrediction] >= threshold)) {
                        thresholdDisagreements++;
                    }
                }
                scores.forEach((score, classIndex) => {
                    if (!Number.isFinite(score)) throw new Error('Non-finite exported prediction.');
                    const error = Math.abs(score - expected[classIndex]);
                    maxError = Math.max(maxError, error);
                    totalError += error;
                });
            });
        }
    } finally {
        model.dispose();
    }

    const result = {
        samples: rows.length,
        sampleCounts: reference.sampleCounts,
        probabilityTolerance: PROBABILITY_TOLERANCE,
        maxAbsoluteProbabilityError: maxError,
        meanAbsoluteProbabilityError: totalError / (rows.length * reference.labels.length),
        topClassDisagreements: disagreements,
        thresholdDisagreements
    };
    if (maxError > PROBABILITY_TOLERANCE || disagreements || thresholdDisagreements) {
        throw new Error(`Model parity failed: ${JSON.stringify(result)}`);
    }
    return result;
}

async function exportWeights(checkpointDir, frontendDir) {
    const reference = readJson(path.join(checkpointDir, 'parity_reference.json'));
    const labels = readJson(path.join(checkpointDir, 'labels.json'));
    const checkpoint = readJson(path.join(checkpointDir, 'checkpoint_meta.json'));
    const evaluationBytes = fs.readFileSync(path.join(checkpointDir, 'evaluation_report.json'));
    const evaluation = JSON.parse(evaluationBytes);
    const weightsBytes = fs.readFileSync(path.join(checkpointDir, 'best_weights.json'));
    const inputBuffer = fs.readFileSync(path.join(checkpointDir, 'parity_inputs.bin'));

    if (!Array.isArray(labels) || !labels.includes('idle') || new Set(labels).size !== labels.length
        || !labels.every(label => typeof label === 'string' && label.length)
        || !sameArray(labels, reference.labels) || !sameArray(labels, evaluation.labels)
        || checkpoint.datasetSha256 !== reference.datasetSha256
        || reference.preprocessingVersion !== PREPROCESSING_VERSION
        || checkpoint.preprocessingVersion !== reference.preprocessingVersion
        || !sameArray(checkpoint.gruConfig, reference.gruConfig)
        || evaluation.datasetSha256 !== reference.datasetSha256
        || evaluation.bestEpoch !== checkpoint.bestEpoch
        || sha256(weightsBytes) !== reference.weightsSha256
        || sha256(inputBuffer) !== reference.inputsSha256
        || sha256(evaluationBytes) !== reference.evaluationSha256) {
        throw new Error('Checkpoint, label mapping, evaluation and parity fixture do not match.');
    }

    const model = buildModel(reference);
    let artifacts;
    try {
        loadWeights(model, JSON.parse(weightsBytes));
        artifacts = await serializeModel(model);
    } finally {
        model.dispose();
    }

    const weights = Buffer.from(artifacts.weightData);
    const metadata = {
        preprocessingVersion: reference.preprocessingVersion,
        inputShape: reference.inputShape,
        labels,
        weightsSha256: sha256(weights),
        evaluationSha256: reference.evaluationSha256,
        datasetSha256: reference.datasetSha256,
    };
    metadata.releaseId = sha256(JSON.stringify({ ...metadata, modelTopology: artifacts.modelTopology })).slice(0, 16);
    const modelJson = {
        format: artifacts.format,
        generatedBy: artifacts.generatedBy,
        convertedBy: artifacts.convertedBy,
        modelTopology: artifacts.modelTopology,
        weightsManifest: [{ paths: ['model.weights.bin'], weights: artifacts.weightSpecs }],
        userDefinedMetadata: metadata,
    };
    // Verify the same topology, weights and metadata that will be read by the browser.
    const parity = await verifyParity({
        modelTopology: modelJson.modelTopology,
        weightSpecs: modelJson.weightsManifest[0].weights,
        weightData: toArrayBuffer(weights),
        userDefinedMetadata: metadata,
    }, reference, inputBuffer);

    const metrics = Object.fromEntries(['validation', 'test'].map(split => [
        split, {
            windowAccuracy: evaluation[split].windows.accuracy,
            videoAccuracy: evaluation[split].videos.accuracy,
            videoMacroF1: evaluation[split].videos.macroF1,
        },
    ]));
    const release = { ...checkpoint, ...metadata, metrics, parity };

    // Prepare all files before replacing the browser artifacts. Publish the model manifest last.
    fs.mkdirSync(frontendDir, { recursive: true });
    const staging = fs.mkdtempSync(path.join(frontendDir, '.export-'));
    try {
        fs.writeFileSync(path.join(staging, 'model.weights.bin'), weights);
        fs.writeFileSync(path.join(staging, 'labels.json'), JSON.stringify(labels, null, 2));
        fs.writeFileSync(path.join(staging, 'checkpoint_meta.json'), JSON.stringify(release, null, 2));
        fs.writeFileSync(path.join(staging, 'model.json'), JSON.stringify(modelJson));
        for (const file of ['model.weights.bin', 'labels.json', 'checkpoint_meta.json', 'model.json']) {
            fs.renameSync(path.join(staging, file), path.join(frontendDir, file));
        }
    } finally {
        fs.rmSync(staging, { recursive: true, force: true });
    }

    fs.writeFileSync(path.join(checkpointDir, 'export_parity.json'), JSON.stringify(release, null, 2));
    console.log(`Published model release ${metadata.releaseId} to ${frontendDir}`);
    console.log(JSON.stringify(parity, null, 2));
}

if (require.main === module) {
    const { values } = parseArgs({
        options: {
            'checkpoint-dir': { type: 'string', default: CHECKPOINT_DIR },
            'output-dir': { type: 'string', default: FRONTEND_DIR },
        },
    });
    exportWeights(path.resolve(values['checkpoint-dir']), path.resolve(values['output-dir'])).catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}

module.exports = { exportWeights, verifyParity };
