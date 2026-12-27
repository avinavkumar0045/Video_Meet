import { StatusThrottle } from "./recognitionPerformance.js";
import { RecognitionWorkerClient } from "./recognitionWorkerClient.js";
import { TemporalSampler } from "./temporalSampler.js";

/** Owns camera scheduling and cancellation; ML dependencies load only on initialize. */
export class SignRecognizer {
    constructor(onGestureDetected, options = {}) {
        this.onGestureDetected = onGestureDetected;
        this.options = options;
        this.status = new StatusThrottle(options.onStatusChange);
        this.disposed = false;
        this.running = false;
        this.generation = 0;
        this.frameRequest = null;
        this.lastVideoTimestamp = -Infinity;
        this.captureSampler = new TemporalSampler();
        this.lastDrawing = -Infinity;
        this.inFlight = false;
        this.initialization = null;
    }

    initialize() {
        if (this.disposed) return Promise.reject(new Error("Recognizer has been disposed."));
        if (!this.initialization) this.initialization = this.loadResources();
        return this.initialization;
    }

    async loadResources() {
        const options = { backend: this.options.backend || "auto", assetBase: location.origin };
        if (this.options.execution !== "main" && typeof Worker !== "undefined"
            && typeof createImageBitmap === "function" && typeof OffscreenCanvas !== "undefined") {
            try {
                this.worker = new RecognitionWorkerClient(new Worker(new URL("./recognition.worker.js", import.meta.url), { type: "module" }));
                this.backend = await this.worker.request("initialize", { options }, [], 60000);
                if (this.disposed) throw new Error("Recognition was cancelled.");
                this.execution = "worker";
                return;
            } catch {
                this.worker?.dispose();
                this.worker = null;
                if (this.disposed) throw new Error("Recognition was cancelled.");
            }
        }
        const { RecognitionEngine } = await import("./recognitionEngine.js");
        if (this.disposed) throw new Error("Recognition was cancelled.");
        this.engine = new RecognitionEngine(options);
        this.backend = await this.engine.initialize();
        if (this.disposed) { this.engine.dispose(); throw new Error("Recognition was cancelled."); }
        this.execution = "main";
    }

    start(video) {
        if (this.disposed || !this.execution || this.running) throw new Error("Recognizer is not ready.");
        this.running = true;
        const generation = ++this.generation;
        this.status.update({ state: "no-hand", bufferProgress: 0 });
        this.schedule(video, generation);
    }

    schedule(video, generation) {
        if (!this.running || generation !== this.generation) return;
        this.frameRequest = requestAnimationFrame(() => {
            this.frameRequest = null;
            this.tick(video, generation).catch(() => {
                if (generation !== this.generation) return;
                this.dispose();
                this.status.update({ state: "error", bufferProgress: 0 });
            });
        });
    }

    async tick(video, generation) {
        if (!this.running || generation !== this.generation) return;
        const timestamp = video.currentTime * 1000;
        const now = performance.now();
        if (document.hidden || video.readyState < 2 || timestamp === this.lastVideoTimestamp
            || !this.captureSampler.isDue(timestamp) || this.inFlight) {
            this.schedule(video, generation);
            return;
        }
        this.lastVideoTimestamp = timestamp;
        this.captureSampler.push(timestamp, null);
        this.inFlight = true;
        let bitmap;
        try {
            let result;
            if (this.worker) {
                bitmap = await createImageBitmap(video);
                if (generation !== this.generation) return;
                result = await this.worker.request("frame", { frame: bitmap, timestamp }, [bitmap], 10000);
            } else {
                result = await this.engine.processFrame(video, timestamp);
            }
            if (generation !== this.generation || !result) return;
            this.status.update(result.status);
            if (result.gesture) this.onGestureDetected(result.gesture);
            if (!result.landmarks || now - this.lastDrawing >= 66) {
                this.options.onLandmarks?.(result.landmarks);
                this.lastDrawing = now;
            }
            if (result.metrics) {
                this.options.onMetrics?.({ ...result.metrics, execution: this.execution,
                    roundTripMs: performance.now() - now,
                    jsHeapBytes: performance.memory?.usedJSHeapSize ?? null });
            }
        } finally {
            bitmap?.close();
            this.inFlight = false;
            this.schedule(video, generation);
        }
    }

    stop() { this.dispose(); }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.running = false;
        this.generation++;
        if (this.frameRequest !== null) cancelAnimationFrame(this.frameRequest);
        this.frameRequest = null;
        this.worker?.dispose();
        this.worker = null;
        this.engine?.dispose();
        this.engine = null;
        this.options.onLandmarks?.(null);
        this.status.update({ state: "off", bufferProgress: 0 });
    }
}
