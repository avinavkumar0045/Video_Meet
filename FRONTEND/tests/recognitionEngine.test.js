import assert from "node:assert/strict";
import { test } from "node:test";
import { RecognitionEngine } from "../src/utils/recognitionEngine.js";
import { SignRecognizer } from "../src/utils/signRecognizer.js";

test("engine skips pose for no hands, ignores duplicate timestamps and resets across gaps", async () => {
    const engine = new RecognitionEngine();
    let poseCalls = 0;
    let handCalls = 0;
    let visible = false;
    let closes = 0;
    engine.hands = { close: () => closes++, detectForVideo: () => {
        handCalls++;
        return { landmarks: visible ? [Array.from({ length: 21 }, (_, i) => ({ x: i / 30, y: i / 40, z: 0 }))] : [],
            handednesses: [[{ categoryName: "Left" }]] };
    } };
    engine.pose = { close: () => closes++, detectForVideo: () => { poseCalls++; return { landmarks: [] }; } };
    assert.equal((await engine.processFrame({}, 0)).status.state, "no-hand");
    assert.equal(poseCalls, 0);
    assert.equal(await engine.processFrame({}, 0), null);
    assert.equal(handCalls, 1);
    visible = true;
    await engine.processFrame({}, 40);
    assert.equal(poseCalls, 1);
    assert.equal(engine.buffer.length, 2);
    await engine.processFrame({}, 1000);
    assert.equal(engine.buffer.length, 1);
    engine.dispose();
    engine.dispose();
    assert.equal(closes, 2);
});

test("late frame snapshots are closed and cannot send predictions after cancellation", async t => {
    let completeSnapshot;
    let closed = false;
    let requested = false;
    let gestures = 0;
    globalThis.document = { hidden: false };
    globalThis.createImageBitmap = () => new Promise(resolve => { completeSnapshot = resolve; });
    t.after(() => { delete globalThis.document; delete globalThis.createImageBitmap; });
    const client = new SignRecognizer(() => gestures++);
    client.worker = { request: () => { requested = true; }, dispose() {} };
    client.running = true;
    const pending = client.tick({ currentTime: 1, readyState: 2 }, client.generation);
    client.dispose();
    completeSnapshot({ close() { closed = true; } });
    await pending;
    assert.equal(closed, true);
    assert.equal(requested, false);
    assert.equal(gestures, 0);
    assert.equal(client.inFlight, false);
});
