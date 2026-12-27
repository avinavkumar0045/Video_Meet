/** Bounded local-only diagnostics. No frames, landmarks or captions are retained. */
export class RecognitionPerformance {
    constructor(now = () => performance.now()) {
        this.now = now;
        this.started = now();
        this.lastReport = this.started;
        this.frames = 0;
        this.totalFrames = 0;
        this.timings = {};
        this.averageFrameMs = 0;
        this.inferenceStride = 2;
    }

    record(stage, milliseconds) {
        const values = this.timings[stage] ||= [];
        values.push(milliseconds);
        if (values.length > 120) values.shift();
    }

    frame(milliseconds) {
        this.frames++;
        this.totalFrames++;
        this.record("processing", milliseconds);
        this.averageFrameMs = this.averageFrameMs ? 0.9 * this.averageFrameMs + 0.1 * milliseconds : milliseconds;
        // Reduce classifier frequency, never reinterpret slow frames as a faster timeline.
        if (this.totalFrames % 25 === 0) {
            if (this.averageFrameMs > 32) this.inferenceStride = Math.min(6, this.inferenceStride + 1);
            else if (this.averageFrameMs < 20) this.inferenceStride = Math.max(2, this.inferenceStride - 1);
        }
    }

    snapshot(memory, backend) {
        const now = this.now();
        if (now - this.lastReport < 1000) return null;
        const stageMs = Object.fromEntries(Object.entries(this.timings).map(([stage, values]) => {
            const sorted = [...values].sort((a, b) => a - b);
            return [stage, {
                samples: sorted.length,
                p50: sorted[Math.floor((sorted.length - 1) * 0.5)],
                p95: sorted[Math.ceil((sorted.length - 1) * 0.95)],
            }];
        }));
        const fps = this.frames * 1000 / (now - this.lastReport);
        this.frames = 0;
        this.lastReport = now;
        return {
            fps, stageMs, backend, inferenceStride: this.inferenceStride,
            tensors: memory.numTensors, tensorBytes: memory.numBytes,
            memoryApproximate: Boolean(memory.unreliable),
        };
    }
}

/** State transitions are immediate; progress updates are capped at four per second. */
export class StatusThrottle {
    constructor(emit, now = () => performance.now()) {
        this.emit = emit;
        this.now = now;
        this.last = null;
        this.lastAt = -Infinity;
    }

    update(status) {
        const now = this.now();
        const changed = status.state !== this.last?.state;
        if (!changed && (now - this.lastAt < 250 || JSON.stringify(status) === JSON.stringify(this.last))) return;
        this.last = status;
        this.lastAt = now;
        this.emit?.(status);
    }
}
