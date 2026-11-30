/* Exports Python-trained best_weights.json into TF.js model.json + model.weights.bin for the React frontend. */
const fs = require('fs');
const tf = require('@tensorflow/tfjs');

async function exportWeights() {
    const checkpointDir = './best_model_checkpoint';
    const frontendDir = '../FRONTEND/public/model';

    if (!fs.existsSync(`${checkpointDir}/best_weights.json`)) {
        console.error("Error: best_weights.json not found. Run train_model.py first.");
        return;
    }

    const labels = JSON.parse(fs.readFileSync(`${checkpointDir}/labels.json`, 'utf8'));
    const rawWeights = JSON.parse(fs.readFileSync(`${checkpointDir}/best_weights.json`, 'utf8'));

    // Build exact matching TF.js Conv1D + GRU architecture (30 frames x 191 features)
    const model = tf.sequential();
    model.add(tf.layers.conv1d({ inputShape: [30, 191], filters: 96, kernelSize: 3, padding: 'same', activation: 'relu' }));
    model.add(tf.layers.maxPooling1d({ poolSize: 2 }));
    model.add(tf.layers.dropout({ rate: 0.25 }));
    model.add(tf.layers.conv1d({ filters: 64, kernelSize: 3, padding: 'same', activation: 'relu' }));
    model.add(tf.layers.dropout({ rate: 0.2 }));
    model.add(tf.layers.gru({ units: 64, returnSequences: false }));
    model.add(tf.layers.dropout({ rate: 0.25 }));
    model.add(tf.layers.dense({ units: 96, activation: 'relu' }));
    model.add(tf.layers.dense({ units: labels.length, activation: 'softmax' }));

    // Load Python-trained weights into TF.js tensors (handle Keras 3 GRU [2, 192] bias -> TF.js [192] bias if needed)
    const expectedShapes = model.getWeights().map(t => t.shape);
    const weightTensors = rawWeights.map((w, idx) => {
        const expected = expectedShapes[idx];
        if (w.shape.length === 2 && w.shape[0] === 2 && expected.length === 1 && expected[0] === w.shape[1]) {
            const len = w.shape[1];
            const combined = new Float32Array(len);
            for (let i = 0; i < len; i++) {
                combined[i] = w.data[i] + w.data[len + i];
            }
            return tf.tensor(combined, expected, 'float32');
        }
        return tf.tensor(w.data, w.shape, 'float32');
    });
    model.setWeights(weightTensors);

    if (!fs.existsSync(frontendDir)) {
        fs.mkdirSync(frontendDir, { recursive: true });
    }

    await model.save(tf.io.withSaveHandler(async (artifacts) => {
        const modelJSON = {
            format: artifacts.format,
            generatedBy: artifacts.generatedBy,
            convertedBy: artifacts.convertedBy,
            modelTopology: artifacts.modelTopology,
            weightsManifest: [{
                paths: ['model.weights.bin'],
                weights: artifacts.weightSpecs
            }]
        };
        fs.writeFileSync(`${frontendDir}/model.json`, JSON.stringify(modelJSON));
        fs.writeFileSync(`${frontendDir}/model.weights.bin`, Buffer.from(artifacts.weightData));
        return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: 'JSON' } };
    }));

    fs.writeFileSync(`${frontendDir}/labels.json`, JSON.stringify(labels, null, 2));
    if (fs.existsSync(`${checkpointDir}/checkpoint_meta.json`)) {
        fs.copyFileSync(`${checkpointDir}/checkpoint_meta.json`, `${frontendDir}/checkpoint_meta.json`);
    }

    weightTensors.forEach(t => t.dispose());
    console.log("Success! Python-trained Conv1D + GRU weights exported to FRONTEND/public/model/");
}

exportWeights();
