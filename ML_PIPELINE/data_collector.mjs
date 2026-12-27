import { FilesetResolver, HandLandmarker, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/vision_bundle.mjs";
import { preprocessTwoHands, PREPROCESSING_VERSION } from "./landmarkPreprocess.js";
import { TemporalSampler, SAMPLE_RATE_HZ, SEQUENCE_LENGTH } from "./temporalSampler.js";

const element = id => document.getElementById(id);
const video = element("video");
const consent = element("consent");
const labelSelect = element("label");
const partition = element("partition");
const signerInput = element("signerId");
const sampler = new TemporalSampler();
const records = [];
const signerPartitions = new Map();
let stream;
let hands;
let pose;
let take;
let loading = false;
let generation = 0;
let animation;

const status = message => { element("status").textContent = message; };

function updateControls() {
    element("startCamera").disabled = !consent.checked || loading || Boolean(stream);
    element("stopCamera").disabled = !stream && !loading;
    element("record").disabled = !stream || !hands || !pose || !consent.checked || Boolean(take) || !labelSelect.options.length;
    for (const input of [signerInput, partition, labelSelect, element("idleContext"), element("lighting"), element("distance"), element("viewpoint")]) {
        input.disabled = Boolean(take) || (input === labelSelect && !labelSelect.options.length);
    }
    element("idleContextLabel").hidden = labelSelect.value !== "idle";
    const train = records.filter(record => record.split === "train").length;
    const test = records.length - train;
    element("counts").textContent = `Training: ${train} · Independent test: ${test}`;
    element("downloadTrain").disabled = !train || !consent.checked;
    element("downloadTest").disabled = !test || !consent.checked;
    element("clearSamples").disabled = !records.length || Boolean(take);
}

function stopCamera() {
    generation++;
    loading = false;
    take = null;
    cancelAnimationFrame(animation);
    stream?.getTracks().forEach(track => track.stop());
    hands?.close();
    pose?.close();
    stream = hands = pose = null;
    video.srcObject = null;
    sampler.reset();
    updateControls();
}

async function startCamera() {
    if (!consent.checked || loading || stream) return;
    const active = ++generation;
    loading = true;
    status("Loading camera and landmark models…");
    updateControls();

    let captured, handDetector, poseDetector;
    try {
        captured = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        if (active !== generation) return;
        const vision = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm");
        if (active !== generation) return;
        handDetector = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
                delegate: "GPU",
            },
            runningMode: "VIDEO", numHands: 2,
        });
        if (active !== generation) return;
        poseDetector = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
                delegate: "GPU",
            },
            runningMode: "VIDEO", numPoses: 1,
        });
        if (active !== generation) return;
        stream = captured;
        hands = handDetector;
        pose = poseDetector;
        video.srcObject = stream;
        status("Camera ready. Select a sign and record a take.");
        animation = requestAnimationFrame(processFrame);
    } catch {
        if (active === generation) status("Camera or detector initialization failed. Check permissions and network access.");
    } finally {
        if (stream !== captured) {
            captured?.getTracks().forEach(track => track.stop());
            handDetector?.close();
            poseDetector?.close();
        }
        if (active === generation) {
            loading = false;
            updateControls();
        }
    }
}

function startTake() {
    const pseudonym = signerInput.value.trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,40}$/.test(pseudonym)) {
        status("Enter an anonymous signer ID using 2–40 letters, numbers, underscores or hyphens.");
        return;
    }
    if (!consent.checked || !hands || !pose || take) return;
    const signer = `webcam:${pseudonym}`;
    if (signerPartitions.has(signer) && signerPartitions.get(signer) !== partition.value) {
        status("This signer already belongs to the other partition. Use a different consenting signer.");
        return;
    }
    take = {
        startAt: performance.now() + 3000,
        samples: [],
        metadata: {
            video_id: `webcam-${crypto.randomUUID()}`,
            signer_id: signer,
            split: partition.value,
            wlasl_split: "webcam",
            label: labelSelect.value,
            source: "webcam",
            consent: true,
            augmentation: "original",
            preprocessing_version: PREPROCESSING_VERSION,
            sample_rate_hz: SAMPLE_RATE_HZ,
            window_start: 0,
            environment: {
                lighting: element("lighting").value,
                distance: element("distance").value,
                viewpoint: element("viewpoint").value,
            },
            ...(labelSelect.value === "idle" ? {
                negative_kind: "natural_idle", idle_context: element("idleContext").value,
            } : {}),
        },
    };
    sampler.reset();
    status("Get ready… 3");
    updateControls();
}

function finishTake() {
    const { metadata, samples } = take;
    take = null;
    const detected = samples.filter(sample => sample.detected).length;
    if (metadata.label !== "idle" && detected < 20) {
        status("Take discarded: fewer than 20 frames had visible hands. Adjust the camera and retry.");
        updateControls();
        return;
    }
    signerPartitions.set(metadata.signer_id, metadata.split);
    const firstTimestamp = samples[0].timestamp;
    records.push({
        ...metadata,
        detected_frames: detected,
        timestamps_ms: samples.map(sample => Math.round(sample.timestamp - firstTimestamp)),
        sequence: samples.map(sample => sample.features),
    });
    status(`Saved ${metadata.label} take (${detected}/30 detected frames).`);
    updateControls();
}

function processFrame() {
    if (!stream || !hands || !pose) return;
    if (take && consent.checked) {
        const remaining = take.startAt - performance.now();
        if (remaining > 0) status(`Get ready… ${Math.ceil(remaining / 1000)}`);
        else if (video.readyState >= 2) {
            const timestamp = video.currentTime * 1000;
            if (sampler.isDue(timestamp)) {
                try {
                    const now = performance.now();
                    const result = hands.detectForVideo(video, now);
                    const features = result.landmarks?.length
                        ? preprocessTwoHands(result.landmarks, result.handednesses, pose.detectForVideo(video, now).landmarks?.[0])
                        : null;
                    const sampled = sampler.push(timestamp, features);
                    if (sampled.discontinuity) {
                        take = null;
                        status("Take discarded due to a camera timing gap. Try another take.");
                        updateControls();
                    } else {
                        take.samples.push(...sampled.samples.slice(0, SEQUENCE_LENGTH - take.samples.length));
                        status(`Recording ${take.metadata.label}: ${take.samples.length}/30`);
                        if (take.samples.length === SEQUENCE_LENGTH) finishTake();
                    }
                } catch {
                    take = null;
                    status("Detection failed. Try another take.");
                    updateControls();
                }
            }
        }
    }
    animation = requestAnimationFrame(processFrame);
}

function download(split) {
    const selected = records.filter(record => record.split === split);
    if (!consent.checked || !selected.length) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(selected)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `webcam_${split}_sequences.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

consent.addEventListener("change", () => {
    if (!consent.checked) {
        stopCamera();
        status("Camera stopped. Consent is required before recording or exporting.");
    }
    updateControls();
});
labelSelect.addEventListener("change", updateControls);
element("startCamera").addEventListener("click", startCamera);
element("stopCamera").addEventListener("click", () => {
    stopCamera();
    status("Camera stopped.");
});
element("record").addEventListener("click", startTake);
element("downloadTrain").addEventListener("click", () => download("train"));
element("downloadTest").addEventListener("click", () => download("test"));
element("clearSamples").addEventListener("click", () => {
    records.length = 0;
    signerPartitions.clear();
    status("Recorded takes cleared.");
    updateControls();
});
window.addEventListener("pagehide", stopCamera);

try {
    const response = await fetch("./labels.json", { cache: "no-store" });
    if (!response.ok) throw new Error("Labels unavailable");
    const labels = await response.json();
    for (const label of labels) {
        const option = document.createElement("option");
        option.value = label;
        option.textContent = label.replaceAll("_", " ");
        labelSelect.appendChild(option);
    }
} catch {
    status("Could not load the model label mapping. Run ML_PIPELINE/serve_collector.py.");
}
updateControls();
