import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile, mkdtemp, cp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { verifyModelDirectory } from "./verify-model-release.mjs";

test("release check accepts the selected model and rejects stale build bytes", async t => {
    const release = JSON.parse(await readFile(new URL("../model-release.json", import.meta.url)));
    const directory = await mkdtemp(path.join(tmpdir(), "meeting-model-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await cp(new URL("../FRONTEND/public/model", import.meta.url), directory, { recursive: true });
    assert.equal(await verifyModelDirectory(directory, release), release.releaseId);
    await writeFile(path.join(directory, "model.weights.bin"), "stale");
    await assert.rejects(verifyModelDirectory(directory, release), /Model artifact mismatch/);
});
