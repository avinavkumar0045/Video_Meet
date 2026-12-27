import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

export async function verifyModelDirectory(directory, release) {
    for (const [name, expected] of Object.entries(release.artifacts)) {
        assert.equal(digest(await readFile(path.join(directory, name))), expected, `Model artifact mismatch: ${name}`);
    }
    const manifest = JSON.parse(await readFile(path.join(directory, "model.json"), "utf8"));
    const checkpoint = JSON.parse(await readFile(path.join(directory, "checkpoint_meta.json"), "utf8"));
    const labels = JSON.parse(await readFile(path.join(directory, "labels.json"), "utf8"));
    const { releaseId, ...contract } = manifest.userDefinedMetadata;
    assert.equal(releaseId, release.releaseId, "Unexpected selected release");
    assert.equal(checkpoint.releaseId, releaseId);
    assert.equal(digest(JSON.stringify({ ...contract, modelTopology: manifest.modelTopology })).slice(0, 16), releaseId);
    assert.equal(contract.weightsSha256, release.artifacts["model.weights.bin"]);
    assert.deepEqual(contract.labels, labels);
    assert.deepEqual(checkpoint.labels, labels);
    return releaseId;
}

async function main() {
    const release = JSON.parse(await readFile(path.join(root, "model-release.json"), "utf8"));
    await verifyModelDirectory(path.join(root, "FRONTEND/public/model"), release);
    if (process.argv.includes("--dist")) {
        await readFile(path.join(root, "FRONTEND/dist/index.html"));
        await verifyModelDirectory(path.join(root, "FRONTEND/dist/model"), release);
        const vision = JSON.parse(await readFile(path.join(root, "vision-assets.json"), "utf8"));
        for (const [name, asset] of Object.entries(vision.assets)) {
            const bytes = await readFile(path.join(root, "FRONTEND/dist/vision", vision.sdkVersion, name));
            assert.equal(digest(bytes), asset.sha256, `Built vision asset mismatch: ${name}`);
        }
    }
    if (process.argv.includes("--checkpoint")) {
        for (const [name, expected] of Object.entries(release.checkpoint.artifacts)) {
            const bytes = await readFile(path.join(root, release.checkpoint.directory, name));
            assert.equal(digest(bytes), expected, `Selected checkpoint mismatch: ${name}`);
        }
    }
    console.log(`Verified model release ${release.releaseId}${process.argv.includes("--dist") ? " in the production build" : ""}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
