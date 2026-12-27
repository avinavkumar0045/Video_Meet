const assert = require('node:assert/strict');
const { test } = require('node:test');
const tf = require('@tensorflow/tfjs');
const { verifyParity } = require('./export_weights');

async function createFixture() {
    const model = tf.sequential();
    model.add(tf.layers.flatten({ inputShape: [1, 2] }));
    model.add(tf.layers.dense({ units: 2, activation: 'softmax', kernelInitializer: 'zeros', biasInitializer: 'zeros' }));

    let artifacts;
    await model.save(tf.io.withSaveHandler(async value => {
        artifacts = value;
        return { modelArtifactsInfo: tf.io.getModelArtifactsInfoForJSON(value) };
    }));
    model.dispose();

    const reference = {
        inputShape: [1, 2],
        labels: ['idle', 'hello'],
        sampleCounts: { synthetic: 1 },
        probabilities: [[0.5, 0.5]],
    };
    return { artifacts, reference, inputBuffer: Buffer.from(new Float32Array([0, 0]).buffer) };
}

test('accepts an equivalent serialized model', async () => {
    const { artifacts, reference, inputBuffer } = await createFixture();
    const result = await verifyParity(artifacts, reference, inputBuffer);
    assert.equal(result.maxAbsoluteProbabilityError, 0);
    assert.equal(result.topClassDisagreements, 0);
});

test('rejects a changed reference probability or top class', async () => {
    const { artifacts, reference, inputBuffer } = await createFixture();
    reference.probabilities = [[0.1, 0.9]];
    await assert.rejects(verifyParity(artifacts, reference, inputBuffer), /Model parity failed/);
});

test('rejects truncated reference input bytes', async () => {
    const { artifacts, reference, inputBuffer } = await createFixture();
    await assert.rejects(verifyParity(artifacts, reference, inputBuffer.subarray(0, 4)), /Malformed Keras parity fixture/);
});
