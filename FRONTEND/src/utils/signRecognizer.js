/* This class isolates the client-side AI logic using a 30-frame spatiotemporal sliding window (FIFO buffer) with Conv1D + GRU inference, WebGL warmup, cadenced throttling, and live status/landmark callbacks. */
import * as tf from "@tensorflow/tfjs";
import { FilesetResolver, HandLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import { preprocessTwoHands } from "./landmarkPreprocess.js";

export class SignRecognizer {
    constructor(onGestureDetected, options = {}) {
        this.onGestureDetected = onGestureDetected; // Callback to update React UI
        this.onStatusChange = options.onStatusChange || null;
        this.onLandmarks = options.onLandmarks || null;

        this.model = null;
        this.handLandmarker = null;
        this.poseLandmarker = null;
        this.isPredicting = false;
        this.isInferring = false;
        this.lastVideoTime = -1;
        this.lastProcessTimestamp = 0;
        this.MIN_FRAME_INTERVAL_MS = 45; // Cap vision processing to ~22 FPS so WebRTC video stays at 60 FPS

        // 56 Classes: 1 Idle class + 55 conversational & sentence-building signs
        this.labels = [
            "idle",
            "hello", "goodbye", "thank_you", "sorry", "please",
            "yes", "no", "agree", "disagree", "like", "good", "bad",
            "help", "stop", "wait", "fine", "finish", "again", "see", "hear",
            "what", "who", "why", "listen", "understand",
            "i", "you", "we", "they", "name", "friend",
            "want", "need", "know", "think", "learn", "work", "talk", "ask", "tell",
            "meet", "go", "come", "give",
            "today", "tomorrow", "later", "before", "after", "more",
            "where", "when", "how", "can", "not"
        ];

        // Temporal Sequence Buffer Configuration
        this.SEQUENCE_LENGTH = 30; // 30 frames ~= 1.0–1.3s
        this.frameBuffer = [];     // FIFO queue of [30, 191] features
        this.inferenceStride = 2;  // Evaluate every 2nd processed frame (~10-11 evals/sec)
        this.frameCounter = 0;

        // Tuned 56-Class Confidence Thresholds & Responsive Smoothing
        this.CONFIDENCE_FLOOR = 0.60;
        this.STRICT_FLOOR = 0.70;
        this.strictClasses = new Set(["agree", "disagree", "see", "hear", "listen", "what", "why"]);

        this.majorityVoteQueue = []; // Rolling consensus queue (size = 3)
        this.consecutiveIdleCount = 0;
        this.currentGesture = null;
        this.lastEmitTime = 0;
        this.COOLDOWN_MS = 1800;
    }

    emitStatus(status) {
        if (this.onStatusChange) {
            this.onStatusChange(status);
        }
    }

    async initialize() {
        console.log("Loading TensorFlow Spatiotemporal Model...");
        this.model = await tf.loadLayersModel('/model/model.json');

        // Pre-compile WebGL shaders so the first live hand raise has zero UI freeze
        const warmupOut = tf.tidy(() => {
            const dummy = tf.zeros([1, this.SEQUENCE_LENGTH, 191]);
            return this.model.predict(dummy);
        });
        await warmupOut.data();
        warmupOut.dispose();

        console.log("Loading MediaPipe HandLandmarker (2 Hands) + PoseLandmarker (Lite)...");
        const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm");
        this.handLandmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numHands: 2
        });
        this.poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numPoses: 1
        });

        console.log("AI Subsystem Ready (pre-warmed 30-frame Dual-Hand + Face/Pose Conv1D+GRU).");
    }

    start(videoElement) {
        if (!this.model || !this.handLandmarker) {
            console.error("SignRecognizer not initialized yet!");
            return;
        }
        this.isPredicting = true;
        this.isInferring = false;
        this.frameBuffer = [];
        this.majorityVoteQueue = [];
        this.consecutiveIdleCount = 0;
        this.currentGesture = null;
        this.lastVideoTime = -1;
        this.emitStatus({ state: "no-hand", bufferProgress: 0 });
        this.predictLoop(videoElement);
    }

    stop() {
        this.isPredicting = false;
        this.isInferring = false;
        this.frameBuffer = [];
        this.majorityVoteQueue = [];
        this.consecutiveIdleCount = 0;
        this.currentGesture = null;
        if (this.onLandmarks) this.onLandmarks(null);
        this.emitStatus({ state: "off", bufferProgress: 0 });
    }

    async predictLoop(videoElement) {
        if (!this.isPredicting) return;

        const now = performance.now();
        const dueForFrame = now - this.lastProcessTimestamp >= this.MIN_FRAME_INTERVAL_MS;

        // Process only when new video frame is ready and cadence interval has elapsed
        if (
            dueForFrame &&
            videoElement &&
            videoElement.currentTime !== this.lastVideoTime &&
            videoElement.readyState >= 2
        ) {
            this.lastProcessTimestamp = now;
            this.lastVideoTime = videoElement.currentTime;
            this.frameCounter++;

            const results = this.handLandmarker.detectForVideo(videoElement, now);
            const poseResults = this.poseLandmarker ? this.poseLandmarker.detectForVideo(videoElement, now) : null;
            const poseLandmarks = poseResults?.landmarks?.[0] || null;

            if (results.landmarks && results.landmarks.length > 0) {
                if (this.onLandmarks) this.onLandmarks(results.landmarks);

                const features = preprocessTwoHands(results.landmarks, results.handednesses, poseLandmarks);

                if (features && features.length === 191) {
                    this.frameBuffer.push(features);
                    if (this.frameBuffer.length > this.SEQUENCE_LENGTH) {
                        this.frameBuffer.shift();
                    }

                    const bufferLen = this.frameBuffer.length;
                    if (bufferLen < this.SEQUENCE_LENGTH) {
                        this.emitStatus({
                            state: "buffering",
                            bufferProgress: Math.round((bufferLen / this.SEQUENCE_LENGTH) * 100),
                            frames: bufferLen
                        });
                    } else {
                        this.emitStatus({ state: "tracking", bufferProgress: 100 });
                    }

                    // Run non-overlapping sequence inference every 'inferenceStride' frames
                    if (
                        bufferLen === this.SEQUENCE_LENGTH &&
                        this.frameCounter % this.inferenceStride === 0 &&
                        !this.isInferring
                    ) {
                        this.isInferring = true;
                        try {
                            const prediction = tf.tidy(() => {
                                const inputTensor = tf.tensor3d([this.frameBuffer]);
                                return this.model.predict(inputTensor);
                            });
                            const scores = await prediction.data();
                            prediction.dispose();

                            let maxScore = -1;
                            let maxIndex = 0;
                            for (let i = 0; i < scores.length; i++) {
                                if (scores[i] > maxScore) {
                                    maxScore = scores[i];
                                    maxIndex = i;
                                }
                            }

                            const detected = this.labels[maxIndex];
                            const threshold = this.strictClasses.has(detected)
                                ? this.STRICT_FLOOR
                                : this.CONFIDENCE_FLOOR;

                            if (detected !== "idle" && maxScore >= threshold) {
                                this.consecutiveIdleCount = 0;
                                this.majorityVoteQueue.push(detected);
                                if (this.majorityVoteQueue.length > 3) {
                                    this.majorityVoteQueue.shift();
                                }

                                // Fast 2-of-3 consensus
                                const matchCount = this.majorityVoteQueue.filter(g => g === detected).length;
                                if (matchCount >= 2) {
                                    const currentTime = performance.now();
                                    const isNewGesture = this.currentGesture !== detected;
                                    const cooldownPassed = currentTime - this.lastEmitTime >= this.COOLDOWN_MS;

                                    if (isNewGesture || cooldownPassed) {
                                        this.currentGesture = detected;
                                        this.lastEmitTime = currentTime;
                                        this.onGestureDetected(detected);
                                    }
                                }
                            } else if (detected === "idle") {
                                this.consecutiveIdleCount++;
                                // Only reset consensus if idle persists for 2+ evaluations (avoids single-frame blip drops)
                                if (this.consecutiveIdleCount >= 2) {
                                    this.majorityVoteQueue = [];
                                    this.currentGesture = null;
                                }
                            }
                        } finally {
                            this.isInferring = false;
                        }
                    }
                }
            } else {
                if (this.onLandmarks) this.onLandmarks(null);
                if (this.frameBuffer.length > 0) {
                    this.frameBuffer.shift();
                }
                this.majorityVoteQueue = [];
                this.consecutiveIdleCount = 0;
                this.currentGesture = null;
                this.emitStatus({ state: "no-hand", bufferProgress: 0 });
            }
        }

        if (this.isPredicting) {
            requestAnimationFrame(() => this.predictLoop(videoElement));
        }
    }
}
