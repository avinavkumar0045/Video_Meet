import assert from "node:assert/strict";
import { test } from "node:test";
import { RecognitionPerformance, StatusThrottle } from "../src/utils/recognitionPerformance.js";

test("status updates throttle progress while preserving immediate state changes", () => {
    let now = 0;
    const statuses = [];
    const throttle = new StatusThrottle(status => statuses.push(status), () => now);
    throttle.update({ state: "buffering", frames: 1 });
    now = 40;
    throttle.update({ state: "buffering", frames: 2 });
    now = 250;
    throttle.update({ state: "buffering", frames: 7 });
    now = 260;
    throttle.update({ state: "tracking", frames: 30 });
    throttle.update({ state: "tracking", frames: 30 });
    assert.deepEqual(statuses.map(status => status.frames), [1, 7, 30]);
});

test("performance histories remain bounded and classifier stride adapts with hysteresis", () => {
    let now = 0;
    const metrics = new RecognitionPerformance(() => now);
    for (let i = 0; i < 250; i++) {
        metrics.frame(50);
        metrics.record("hands", i);
    }
    assert.equal(metrics.inferenceStride, 6);
    assert.equal(metrics.timings.hands.length, 120);
    assert.equal(metrics.snapshot({}, {}), null);
    now = 10000;
    const report = metrics.snapshot({ numTensors: 10, numBytes: 20, unreliable: true }, { classifier: "cpu" });
    assert.equal(report.fps, 25);
    assert.equal(report.stageMs.hands.p95, 244);
    assert.equal(report.memoryApproximate, true);
    for (let i = 0; i < 250; i++) metrics.frame(5);
    assert.equal(metrics.inferenceStride, 2);
});
