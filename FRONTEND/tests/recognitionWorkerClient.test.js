import assert from "node:assert/strict";
import { test } from "node:test";
import { RecognitionWorkerClient } from "../src/utils/recognitionWorkerClient.js";

function fakeWorker() {
    return { messages: [], terminated: false,
        postMessage(message) { this.messages.push(message); },
        terminate() { this.terminated = true; },
    };
}

test("worker requests cannot queue frames and stale replies cannot resolve new work", async () => {
    const worker = fakeWorker();
    const client = new RecognitionWorkerClient(worker);
    const first = client.request("frame");
    await assert.rejects(client.request("frame"), /busy/);
    worker.onmessage({ data: { id: 900, result: "stale" } });
    assert.ok(client.pending);
    worker.onmessage({ data: { id: 1, result: "first" } });
    assert.equal(await first, "first");
    const second = client.request("frame");
    worker.onmessage({ data: { id: 1, result: "stale" } });
    worker.onmessage({ data: { id: 2, result: "second" } });
    assert.equal(await second, "second");
    client.dispose();
});

test("worker cancellation and timeout reject pending work and terminate resources", async () => {
    for (const timeout of [false, true]) {
        const worker = fakeWorker();
        const client = new RecognitionWorkerClient(worker);
        const pending = client.request("initialize", {}, [], timeout ? 5 : 30000);
        if (!timeout) client.dispose();
        await assert.rejects(pending, timeout ? /timed out/ : /cancelled/);
        assert.equal(worker.terminated, true);
        assert.equal(client.pending, null);
        assert.equal(worker.onmessage, null);
        await assert.rejects(client.request("frame"), /closed/);
    }
});
