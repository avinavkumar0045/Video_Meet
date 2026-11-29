/* This script trains a Dual-Hand Spatiotemporal Conv1D + GRU Neural Network on (30 frames x 179 features) sequences and saves the best-performing epoch weights automatically. */
const fs = require('fs');
const tf = require('@tensorflow/tfjs');

async function saveModelToDir(model, targetDir, labels, meta = null) {
    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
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
        fs.writeFileSync(`${targetDir}/model.json`, JSON.stringify(modelJSON));
        fs.writeFileSync(`${targetDir}/model.weights.bin`, Buffer.from(artifacts.weightData));
        return { modelArtifactsInfo: { dateSaved: new Date(), modelTopologyType: 'JSON' } };
    }));

    fs.writeFileSync(`${targetDir}/labels.json`, JSON.stringify(labels, null, 2));
    if (meta) {
        fs.writeFileSync(`${targetDir}/checkpoint_meta.json`, JSON.stringify(meta, null, 2));
    }
}

async function trainDualHandModel() {
    console.log("Loading Dual-Hand Spatiotemporal 30-frame dataset...");
    
    if (!fs.existsSync('./gesture_dataset.json')) {
        console.error("Error: gesture_dataset.json not found. Run extract_dataset.py first.");
        return;
    }

    const rawData = JSON.parse(fs.readFileSync('./gesture_dataset.json', 'utf8'));
    console.log(`Loaded ${rawData.length} total sequence samples.`);

    // 26 Classes: 1 Idle class + 25 sign gestures
    const LABELS = [
        "idle",
        "hello", "goodbye", "thank_you", "sorry", "please",
        "yes", "no", "agree", "disagree", "like", "good", "bad",
        "help", "stop", "wait", "fine", "finish", "again", "see", "hear",
        "what", "who", "why", "listen", "understand"
    ];
    
    console.log(`Configured for ${LABELS.length} classes.`);

    // Validate sequence shape (30 frames x 179 dual-hand features)
    const validData = rawData.filter(item => 
        LABELS.includes(item.label) && 
        Array.isArray(item.sequence) && 
        item.sequence.length === 30 &&
        item.sequence[0].length === 179
    );
    
    console.log(`Valid (30, 179) samples matched to classes: ${validData.length}`);
    if (validData.length === 0) {
        console.error("No valid sequences of shape (30, 179) found.");
        return;
    }

    tf.util.shuffle(validData);

    // Construct 3D Tensor: [batch_size, 30, 179]
    const xs = tf.tensor3d(validData.map(item => item.sequence));
    const ys = tf.tensor1d(validData.map(item => LABELS.indexOf(item.label)), 'int32');
    const ysOneHot = tf.oneHot(ys, LABELS.length);

    // Build Fast Dual-Hand Multi-Scale Conv1D + GlobalAveragePooling1D Model
    // (Parallelizable in pure JS: trains ~50x faster than GRU with no recurrent unrolling)
    const model = tf.sequential();

    // 1. Temporal Convolution over 179 dual-hand geometric features
    model.add(tf.layers.conv1d({
        inputShape: [30, 179],
        filters: 96,
        kernelSize: 3,
        padding: 'same',
        activation: 'relu'
    }));
    model.add(tf.layers.maxPooling1d({ poolSize: 2 }));
    model.add(tf.layers.dropout({ rate: 0.25 }));

    // 2. Second Temporal Convolution Layer (captures longer stroke patterns)
    model.add(tf.layers.conv1d({
        filters: 128,
        kernelSize: 5,
        padding: 'same',
        activation: 'relu'
    }));
    model.add(tf.layers.dropout({ rate: 0.25 }));

    // 3. Global Average Pooling across time steps (replaces slow GRU loop)
    model.add(tf.layers.globalAveragePooling1d());

    // 4. Dense Classification Head
    model.add(tf.layers.dense({ units: 64, activation: 'relu' }));
    model.add(tf.layers.dropout({ rate: 0.2 }));
    model.add(tf.layers.dense({ units: LABELS.length, activation: 'softmax' }));

    model.compile({
        optimizer: tf.train.adam(0.001),
        loss: 'categoricalCrossentropy',
        metrics: ['accuracy']
    });

    const frontendModelDir = '../FRONTEND/public/model';
    const backupCheckpointDir = './best_model_checkpoint';
    let bestValAcc = -1;
    let bestEpoch = 0;

    console.log("Training Dual-Hand Conv1D + GRU Sequence Model with Best-Epoch Checkpointing...");
    await model.fit(xs, ysOneHot, {
        epochs: 55,
        batchSize: 32,
        validationSplit: 0.2,
        callbacks: {
            onEpochEnd: async (epoch, logs) => {
                const trainAcc = logs.acc ?? logs.accuracy ?? 0;
                const valAcc = logs.val_acc ?? logs.val_accuracy ?? trainAcc;

                if ((epoch + 1) % 5 === 0 || epoch === 0) {
                    console.log(`Epoch ${epoch + 1}/55: loss = ${logs.loss.toFixed(4)}, accuracy = ${(trainAcc * 100).toFixed(2)}%, val_loss = ${logs.val_loss.toFixed(4)}, val_accuracy = ${(valAcc * 100).toFixed(2)}%`);
                }

                // Save best weights immediately whenever validation accuracy improves
                if (valAcc > bestValAcc) {
                    bestValAcc = valAcc;
                    bestEpoch = epoch + 1;
                    const meta = {
                        bestEpoch,
                        bestValAccuracy: Number((bestValAcc * 100).toFixed(2)),
                        trainAccuracy: Number((trainAcc * 100).toFixed(2)),
                        valLoss: Number(logs.val_loss.toFixed(4)),
                        savedAt: new Date().toISOString()
                    };
                    await saveModelToDir(model, backupCheckpointDir, LABELS, meta);
                    await saveModelToDir(model, frontendModelDir, LABELS, meta);
                    console.log(`  ★ New best checkpoint saved at Epoch ${bestEpoch} (val_accuracy = ${(bestValAcc * 100).toFixed(2)}%)`);
                }
            }
        }
    });

    console.log(`\nTraining complete! Best weights from Epoch ${bestEpoch} (val_accuracy = ${(bestValAcc * 100).toFixed(2)}%) are safely stored in:`);
    console.log(`  1. Backup:   ML_PIPELINE/best_model_checkpoint/`);
    console.log(`  2. Frontend: FRONTEND/public/model/`);
}

trainDualHandModel();
