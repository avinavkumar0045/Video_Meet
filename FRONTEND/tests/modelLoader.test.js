import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { loadGestureModel } from "../src/utils/modelLoader.js";

const modelDirectory = new URL("../public/model/", import.meta.url);

function mockArtifacts(context, transform = async (_name, bytes) => bytes) {
    context.mock.method(globalThis, "fetch", async url => {
        const name = url.split("/").at(-1);
        const bytes = await readFile(new URL(name, modelDirectory));
        return new Response(await transform(name, bytes));
    });
}

test("loads the published model and label order", async context => {
    mockArtifacts(context);
    const { model, labels } = await loadGestureModel();
    try {
        assert.deepEqual(model.inputs[0].shape, [null, 30, 191]);
        assert.deepEqual(model.outputs[0].shape, [null, 56]);
        assert.equal(labels.length, 56);
        assert.equal(labels[0], "idle");
        assert.equal(model.getUserDefinedMetadata().labels[1], labels[1]);
    } finally {
        model.dispose();
    }
});

test("rejects a reordered label mapping", async context => {
    mockArtifacts(context, async (name, bytes) => {
        if (name !== "labels.json") return bytes;
        const labels = JSON.parse(bytes);
        [labels[1], labels[2]] = [labels[2], labels[1]];
        return JSON.stringify(labels);
    });
    await assert.rejects(loadGestureModel(), /label ordering/);
});

test("rejects a mixed checkpoint release", async context => {
    mockArtifacts(context, async (name, bytes) => {
        if (name !== "checkpoint_meta.json") return bytes;
        return JSON.stringify({ ...JSON.parse(bytes), releaseId: "different" });
    });
    await assert.rejects(loadGestureModel(), /mismatched gesture model release/);
});

test("rejects corrupted weight bytes", async context => {
    mockArtifacts(context, async (name, bytes) => {
        if (name !== "model.weights.bin") return bytes;
        bytes[0] ^= 1;
        return bytes;
    });
    await assert.rejects(loadGestureModel(), /weights do not match/);
});

test("rejects an incompatible preprocessing version", async context => {
    mockArtifacts(context, async (name, bytes) => {
        if (name !== "model.json") return bytes;
        const manifest = JSON.parse(bytes);
        manifest.userDefinedMetadata.preprocessingVersion = "unknown";
        return JSON.stringify(manifest);
    });
    await assert.rejects(loadGestureModel(), /mismatched gesture model release/);
});

test("rejects modified model topology", async context => {
    mockArtifacts(context, async (name, bytes) => {
        if (name !== "model.json") return bytes;
        const manifest = JSON.parse(bytes);
        manifest.modelTopology.config.layers.at(-1).config.units = 55;
        return JSON.stringify(manifest);
    });
    await assert.rejects(loadGestureModel(), /topology does not match/);
});
