import assert from "node:assert/strict";
import { test } from "node:test";
import { TemporalSampler, SAMPLE_INTERVAL_MS } from "../src/utils/temporalSampler.js";
import { FEATURE_COUNT } from "../src/utils/landmarkPreprocess.js";

const frame = new Array(FEATURE_COUNT).fill(0.5);

test("30 FPS camera observations map to a stable 25 Hz grid", () => {
    const sampler = new TemporalSampler();
    const samples = [];
    for (let index = 0; index < 36; index++) {
        samples.push(...sampler.push(index * (1000 / 30), frame).samples);
    }
    assert.equal(samples.length, 30);
    assert.ok(samples.every(sample => sample.detected));
    assert.deepEqual(samples.map(sample => sample.timestamp),
        Array.from({ length: 30 }, (_, index) => index * SAMPLE_INTERVAL_MS));
});

test("short gaps insert missing-landmark frames and long gaps reset the timeline", () => {
    const sampler = new TemporalSampler();
    sampler.push(0, frame);
    const result = sampler.push(80, frame);
    assert.equal(result.discontinuity, false);
    assert.equal(result.samples.length, 2);
    assert.equal(result.samples[0].detected, false);
    assert.ok(result.samples[0].features.every(value => value === 0));
    assert.equal(result.samples[1].detected, true);
    assert.equal(sampler.push(500, frame).discontinuity, true);
    assert.equal(sampler.push(10, frame).discontinuity, true);
});

test("no-hand frames are zero vectors and duplicate video frames are not sampled", () => {
    const sampler = new TemporalSampler();
    const { samples } = sampler.push(100, null);
    assert.equal(samples[0].detected, false);
    assert.equal(samples[0].features.length, FEATURE_COUNT);
    assert.ok(samples[0].features.every(value => value === 0));
    assert.equal(sampler.push(100, frame).samples.length, 0);
});
