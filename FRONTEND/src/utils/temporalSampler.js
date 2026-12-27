import { FEATURE_COUNT } from "./landmarkPreprocess.js";

export const SAMPLE_RATE_HZ = 25;
export const SAMPLE_INTERVAL_MS = 1000 / SAMPLE_RATE_HZ;
export const SEQUENCE_LENGTH = 30;

/** Align video observations to a 25 Hz timeline, marking brief detector gaps explicitly. */
export class TemporalSampler {
    constructor() {
        this.reset();
    }

    reset() {
        this.nextTimestamp = null;
        this.lastTimestamp = null;
    }

    isDue(timestamp) {
        if (!Number.isFinite(timestamp) || timestamp === this.lastTimestamp) return false;
        return this.nextTimestamp === null || timestamp < this.lastTimestamp
            || timestamp >= this.nextTimestamp - SAMPLE_INTERVAL_MS / 2;
    }

    push(timestamp, features) {
        if (!this.isDue(timestamp)) return { samples: [], discontinuity: false };
        let discontinuity = this.lastTimestamp !== null && timestamp < this.lastTimestamp;
        if (this.nextTimestamp === null || discontinuity) this.nextTimestamp = timestamp;

        let missing = Math.max(0, Math.round((timestamp - this.nextTimestamp) / SAMPLE_INTERVAL_MS));
        if (missing > 2) {
            // A long camera pause or overloaded device must not join unrelated motions.
            discontinuity = true;
            missing = 0;
            this.nextTimestamp = timestamp;
        }

        const samples = [];
        const detected = Array.isArray(features) && features.length === FEATURE_COUNT && features.every(Number.isFinite);
        for (let i = 0; i < missing; i++) {
            samples.push({ features: new Array(FEATURE_COUNT).fill(0), detected: false, timestamp: this.nextTimestamp });
            this.nextTimestamp += SAMPLE_INTERVAL_MS;
        }
        samples.push({
            features: detected ? features : new Array(FEATURE_COUNT).fill(0),
            detected,
            timestamp: this.nextTimestamp,
        });
        this.nextTimestamp += SAMPLE_INTERVAL_MS;
        this.lastTimestamp = timestamp;
        return { samples, discontinuity };
    }
}
