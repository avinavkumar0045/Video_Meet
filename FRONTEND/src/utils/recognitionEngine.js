import * as tf from "@tensorflow/tfjs";
import { FilesetResolver, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import { FEATURE_COUNT, preprocessTwoHands } from "./landmarkPreprocess.js";
import { loadGestureModel } from "./modelLoader.js";
import { SEQUENCE_LENGTH, TemporalSampler } from "./temporalSampler.js";
import { RecognitionPerformance } from "./recognitionPerformance.js";

const HAND_MODEL = "/vision/1.0.1/hand_landmarker.task";
const POSE_MODEL = "/vision/1.0.1/pose_landmarker_lite.task";
const STRICT_CLASSES = new Set(["agree", "disagree", "see", "hear", "listen", "what", "why"]);
let initializationQueue = Promise.resolve();

/** The same engine runs in a worker or, on unsupported browsers, a lazy fallback. */
export class RecognitionEngine {
    constructor({ backend = "auto", assetBase = globalThis.location?.origin || "" } = {}) {
        this.preference = backend;
        this.assetBase = assetBase;
        this.abort = new AbortController();
        this.sampler = new TemporalSampler();
        this.metrics = new RecognitionPerformance();
        this.buffer = [];
        this.votes = [];
        this.frames = 0;
        this.lastInferenceFrame = 0;
        this.noHandFrames = 0;
        this.idleCount = 0;
        this.currentGesture = null;
        this.lastEmit = 0;
        this.disposed = false;
        this.processing = false;
        this.backend = {};
    }

    assertActive() {
        if (this.disposed) throw new Error("Recognition was cancelled.");
    }

    initialize() {
        // MediaPipe's loader owns a shared factory; overlapping enable/cancel cycles
        // in the main-thread fallback must not initialize two graphs concurrently.
        const pending = initializationQueue.then(() => this.initializeResources());
        initializationQueue = pending.catch(() => {});
        return pending;
    }

    async initializeResources() {
        this.initializing = true;
        try {
            this.assertActive();
            let gpu = false;
            if (this.preference !== "cpu") {
                try { gpu = await tf.setBackend("webgl"); } catch { /* CPU is supported without WebGL. */ }
            }
            if (!gpu) await tf.setBackend("cpu");
            await tf.ready();
            this.assertActive();
            const loaded = await loadGestureModel(`${this.assetBase}/model`, { signal: this.abort.signal });
            this.model = loaded.model;
            this.labels = loaded.labels;
            this.assertActive();
            try {
                await this.warmup();
            } catch (error) {
                if (tf.getBackend() === "cpu") throw error;
                await tf.setBackend("cpu");
                await this.warmup();
            }
            this.backend.classifier = tf.getBackend();
            this.assertActive();
            // Build/dev scripts copy the WASM from the installed, lockfile-pinned SDK.
            const useModule = typeof document === "undefined";
            const vision = await FilesetResolver.forVisionTasks(`${this.assetBase}/vision/1.0.1/wasm`, useModule);
            if (useModule) {
                // SDK 1.0.1 consumes ModuleFactory for each graph. ES module imports
                // are cached, so retain its exported factory for the second task/retry.
                this.visionFactory = (await import(/* @vite-ignore */ vision.wasmLoaderPath)).default;
            }
            this.assertActive();
            this.hands = await this.createDetector(HandLandmarker, vision, HAND_MODEL, { numHands: 2 }, "hands");
            this.assertActive();
            this.pose = await this.createDetector(PoseLandmarker, vision, POSE_MODEL, { numPoses: 1 }, "pose");
            this.assertActive();
            this.metrics = new RecognitionPerformance();
            return this.backend;
        } catch (error) {
            this.dispose();
            throw error;
        } finally {
            this.initializing = false;
            if (this.disposed) this.release();
        }
    }

    async warmup() {
        const prediction = tf.tidy(() => this.model.predict(tf.zeros([1, SEQUENCE_LENGTH, FEATURE_COUNT])));
        try { await prediction.data(); } finally { prediction.dispose(); }
    }

    async createDetector(Type, vision, modelAssetPath, options, name) {
        const response = await fetch(`${this.assetBase}${modelAssetPath}`, { signal: this.abort.signal });
        if (!response.ok) throw new Error("Could not load vision model.");
        const modelAssetBuffer = new Uint8Array(await response.arrayBuffer());
        this.assertActive();
        const create = delegate => {
            if (this.visionFactory) globalThis.ModuleFactory = this.visionFactory;
            return Type.createFromOptions(vision, {
                baseOptions: { modelAssetBuffer, delegate }, runningMode: "VIDEO", ...options,
            });
        };
        if (this.preference !== "cpu") {
            try {
                const detector = await create("GPU");
                this.backend[name] = "GPU";
                return detector;
            } catch { this.assertActive(); }
        }
        const detector = await create("CPU");
        this.backend[name] = "CPU";
        return detector;
    }

    resetMotion() {
        this.buffer = [];
        this.votes = [];
        this.currentGesture = null;
        this.idleCount = 0;
        this.noHandFrames = 0;
    }

    async processFrame(source, timestamp) {
        this.assertActive();
        if (this.processing) throw new Error("Only one recognition frame may be in flight.");
        if (!this.sampler.isDue(timestamp)) return null;
        this.processing = true;
        const started = performance.now();
        try {
            const handStarted = performance.now();
            const hands = this.hands.detectForVideo(source, started);
            this.metrics.record("hands", performance.now() - handStarted);
            const hasHands = Boolean(hands.landmarks?.length);
            let features = null;
            if (hasHands) {
                const poseStarted = performance.now();
                const pose = this.pose.detectForVideo(source, started);
                this.metrics.record("pose", performance.now() - poseStarted);
                features = preprocessTwoHands(hands.landmarks, hands.handednesses, pose.landmarks?.[0]);
            }
            const { samples, discontinuity } = this.sampler.push(timestamp, features);
            if (discontinuity) this.resetMotion();
            this.frames += samples.length;
            this.buffer.push(...samples);
            if (this.buffer.length > SEQUENCE_LENGTH) this.buffer.splice(0, this.buffer.length - SEQUENCE_LENGTH);
            let status = { state: "no-hand", bufferProgress: 0 };
            let gesture = null;
            if (!hasHands) {
                this.noHandFrames += samples.length;
                this.votes = [];
                this.currentGesture = null;
                if (this.noHandFrames >= 5) this.buffer = [];
            } else {
                this.noHandFrames = 0;
                const detected = this.buffer.filter(sample => sample.detected).length;
                const tracking = this.buffer.length === SEQUENCE_LENGTH && detected >= 20;
                status = { state: tracking ? "tracking" : "buffering", frames: detected,
                    bufferProgress: Math.round(detected / SEQUENCE_LENGTH * 100) };
                if (tracking && this.frames - this.lastInferenceFrame >= this.metrics.inferenceStride) {
                    this.lastInferenceFrame = this.frames;
                    const classificationStarted = performance.now();
                    gesture = await this.classify();
                    this.metrics.record("classifier", performance.now() - classificationStarted);
                }
            }
            this.assertActive();
            this.metrics.frame(performance.now() - started);
            return { status, gesture, landmarks: hasHands ? hands.landmarks : null,
                metrics: this.metrics.snapshot(tf.memory(), this.backend) };
        } finally {
            this.processing = false;
            if (this.disposed) this.release();
        }
    }

    async classify() {
        const prediction = tf.tidy(() => this.model.predict(tf.tensor3d([this.buffer.map(sample => sample.features)])));
        let scores;
        try { scores = await prediction.data(); } finally { prediction.dispose(); }
        this.assertActive();
        let maxIndex = 0;
        for (let index = 1; index < scores.length; index++) {
            if (scores[index] > scores[maxIndex]) maxIndex = index;
        }
        const label = this.labels[maxIndex];
        if (label === "idle" || scores[maxIndex] < (STRICT_CLASSES.has(label) ? 0.70 : 0.60)) {
            this.idleCount++;
            if (this.idleCount >= 2) { this.votes = []; this.currentGesture = null; }
            return null;
        }
        this.idleCount = 0;
        this.votes.push(label);
        if (this.votes.length > 3) this.votes.shift();
        const now = performance.now();
        if (this.votes.filter(vote => vote === label).length >= 2
            && (this.currentGesture !== label || now - this.lastEmit >= 1800)) {
            this.currentGesture = label;
            this.lastEmit = now;
            return label;
        }
        return null;
    }

    release() {
        this.model?.dispose();
        this.hands?.close();
        this.pose?.close();
        this.model = this.hands = this.pose = null;
        this.resetMotion();
    }

    dispose() {
        this.disposed = true;
        this.abort.abort();
        if (!this.processing && !this.initializing) this.release();
    }
}
