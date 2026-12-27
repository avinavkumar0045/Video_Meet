import * as tf from "@tensorflow/tfjs";
import { FEATURE_COUNT, PREPROCESSING_VERSION } from "./landmarkPreprocess.js";

import { SEQUENCE_LENGTH } from "./temporalSampler.js";
export { SEQUENCE_LENGTH } from "./temporalSampler.js";

async function fetchArtifact(directory, name, binary = false, signal) {
    const response = await fetch(`${directory}/${name}`, { cache: "no-store", signal });
    if (!response.ok) throw new Error(`Failed to load model artifact ${name} (${response.status}).`);
    return binary ? response.arrayBuffer() : response.json();
}

function sameArray(a, b) {
    return Array.isArray(a) && Array.isArray(b)
        && a.length === b.length && a.every((value, index) => value === b[index]);
}

async function sha256(buffer) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export async function loadGestureModel(directory = "/model", { signal } = {}) {
    const [manifest, labels, checkpoint] = await Promise.all([
        fetchArtifact(directory, "model.json", false, signal),
        fetchArtifact(directory, "labels.json", false, signal),
        fetchArtifact(directory, "checkpoint_meta.json", false, signal),
    ]);
    const metadata = manifest.userDefinedMetadata;
    if (!metadata || !metadata.releaseId || metadata.releaseId !== checkpoint.releaseId
        || metadata.preprocessingVersion !== PREPROCESSING_VERSION
        || checkpoint.preprocessingVersion !== PREPROCESSING_VERSION
        || metadata.weightsSha256 !== checkpoint.weightsSha256
        || metadata.datasetSha256 !== checkpoint.datasetSha256
        || metadata.evaluationSha256 !== checkpoint.evaluationSha256
        || !sameArray(metadata.inputShape, [SEQUENCE_LENGTH, FEATURE_COUNT])
        || !sameArray(checkpoint.inputShape, metadata.inputShape)) {
        throw new Error("Incompatible or mismatched gesture model release.");
    }

    if (!Array.isArray(labels) || !labels.includes("idle")
        || !labels.every(label => typeof label === "string" && label.length > 0)
        || new Set(labels).size !== labels.length
        || !sameArray(labels, metadata.labels) || !sameArray(labels, checkpoint.labels)) {
        throw new Error("Gesture model label ordering is invalid.");
    }

    const { releaseId, ...contract } = metadata;
    const releaseBytes = new TextEncoder().encode(JSON.stringify({
        ...contract,
        modelTopology: manifest.modelTopology,
    }));
    if ((await sha256(releaseBytes)).slice(0, 16) !== releaseId) {
        throw new Error("Gesture model topology does not match the release.");
    }

    const weightGroup = manifest.weightsManifest?.[0];
    if (manifest.weightsManifest?.length !== 1 || !sameArray(weightGroup?.paths, ["model.weights.bin"])) {
        throw new Error("Unexpected gesture model weights manifest.");
    }
    const weights = await fetchArtifact(directory, "model.weights.bin", true, signal);
    if (await sha256(weights) !== metadata.weightsSha256) {
        throw new Error("Gesture model weights do not match the release.");
    }

    const model = await tf.loadLayersModel(tf.io.fromMemory({
        modelTopology: manifest.modelTopology,
        weightSpecs: weightGroup.weights,
        weightData: weights,
        userDefinedMetadata: metadata,
    }));

    if (model.inputs.length !== 1 || model.outputs.length !== 1
        || !sameArray(model.inputs[0].shape, [null, SEQUENCE_LENGTH, FEATURE_COUNT])
        || !sameArray(model.outputs[0].shape, [null, labels.length])) {
        model.dispose();
        throw new Error("Gesture model input or output shape is incompatible.");
    }

    return { model, labels };
}
