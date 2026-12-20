# Mann Ki Baat — Project Handoff (`PROJECT.md`)

> **Purpose:** Complete, accurate handoff guide for continuing development with **Codex** or another AI coding assistant.  
> **Repository:** `https://github.com/avinavkumar0045/Video_Meet.git`  
> **Current Git Branch:** `dual_hand&face` (`3aac345`, tracking `origin/dual_hand&face`)  
> **Local Project Root:** `/Volumes/Avinav T7/Meeting` *(symlinked from `/Users/avinavkumar0045/Documents/WEB DEV/PROJECTS/Meeting`)*  
> **Last Updated:** 2026-12-20

---

## 1. Project Overview

**Mann Ki Baat** is a full-stack real-time video conferencing web app designed to help **mute and deaf users participate naturally in social life, classrooms, interviews, and family calls**.

It pairs standard **WebRTC** peer-to-peer video calling, screen sharing, and **Socket.IO** chat with a **100% browser-side American Sign Language (ASL) recognition pipeline** using **MediaPipe** (`HandLandmarker` + `PoseLandmarker` Lite) and **TensorFlow.js** — translating dynamic two-handed ASL gestures and hand-to-face positions into live captions and multi-word sentences at **zero server inference cost** and **full user privacy** (camera frames never leave the browser).

---

## 2. Tech Stack & Architecture

| Layer | Technologies | Key Files |
| :--- | :--- | :--- |
| **Frontend** | React, Vite 7, React Router, Material UI, Lucide React, CSS Modules | `FRONTEND/src/pages/*`, `FRONTEND/src/styles/*` |
| **Real-Time Comms** | WebRTC (Mesh P2P), Socket.IO (Signaling + Chat + AI Broadcast) | `FRONTEND/src/pages/videoMeet.jsx`, `BACKEND/` |
| **Backend & DB** | Node.js, Express, MongoDB (Mongoose), JWT + bcrypt | `BACKEND/` |
| **Edge AI (Browser)** | `@mediapipe/tasks-vision` (WASM/GPU), `@tensorflow/tfjs` (WebGL) | `FRONTEND/src/utils/signRecognizer.js`, `FRONTEND/src/utils/landmarkPreprocess.js` |
| **ML Pipeline** | Python 3.11 (OpenCV, MediaPipe `0.10.13`, TensorFlow/Keras) + Node.js TF.js exporter | `ML_PIPELINE/extract_dataset.py`, `ML_PIPELINE/train_model.py`, `ML_PIPELINE/export_weights.js` |

---

## 3. Current Deployed AI Model (Verified)

* **Input Tensor Shape:** `[batch, 30, 191]` (30-frame rolling window × 191 geometric features/frame)
* **Output Classes:** **56 classes** (`idle` negative class + **55 conversational ASL signs**)
* **Architecture:** `Conv1D(96, k=3)` → `MaxPooling1D(2)` → `Dropout(0.25)` → `Conv1D(64, k=3)` → `Dropout(0.20)` → `GRU(64)` → `Dropout(0.25)` → `Dense(96, relu)` → `Dense(56, softmax)`
* **Deployed Checkpoint (`FRONTEND/public/model/checkpoint_meta.json`):**
  * **Best Epoch:** `58`
  * **Validation Accuracy:** **`98.14%`**
  * **Training Accuracy:** **`98.69%`**
  * **Validation Loss:** `0.1139`
  * **Saved At:** `2026-11-30T03:22:30.505040+00:00`
  * **Artifact Sizes:** `model.json` (4.1 KB), `model.weights.bin` (430 KB), `labels.json` (585 B), `checkpoint_meta.json` (145 B)
  * **Backup Copy:** `ML_PIPELINE/best_model_checkpoint/` (`best_model.keras`, `best_weights.json`, `labels.json`, `checkpoint_meta.json`)

### Exact 191-Feature Vector per Frame
**CRITICAL:** `FRONTEND/src/utils/landmarkPreprocess.js` and `ML_PIPELINE/extract_dataset.py` **must always stay mathematically identical**:
* **`[0..87]` Left Hand (88 floats, zero-padded if absent):**
  * 63 wrist-centered, max-abs-scaled 3D coordinates (`21 × 3`)
  * 15 normalized 3D finger joint angles (`[0, 1]`)
  * 10 normalized inter-fingertip distances (scaled by palm span `wrist -> middle MCP`)
* **`[88..175]` Right Hand (88 floats, zero-padded if absent):** Same 88 features.
* **`[176..178]` Inter-Hand Vector (3 floats):** Normalized `(dx, dy, dz)` from Left Wrist to Right Wrist (scaled by average palm span × 6, clamped to `[-1, 1]`).
* **`[179..190]` Hand-to-Face/Ear/Mouth Spatial Anchors (12 floats):** From MediaPipe Pose Lite (`0: nose`, `7: left_ear`, `8: right_ear`, `9: mouth_left`, `10: mouth_right`, `11: left_shoulder`, `12: right_shoulder`), normalized by shoulder/ear span:
  * 6 floats for Left Wrist → `(dx, dy)` from Mouth Center, Left Ear, Nose
  * 6 floats for Right Wrist → `(dx, dy)` from Mouth Center, Right Ear, Nose

### Exact 56 Class Labels (`idle` + 55 ASL Signs)
* **Negative:** `idle`
* **Greetings & Courtesy (5):** `hello`, `goodbye`, `thank_you`, `sorry`, `please`
* **Reactions (7):** `yes`, `no`, `agree`, `disagree`, `like`, `good`, `bad`
* **Call Coordination (8):** `help`, `stop`, `wait`, `fine`, `finish`, `again`, `see`, `hear`
* **Questions & Understanding (5):** `what`, `who`, `why`, `listen`, `understand`
* **Pronouns & People (6):** `i`, `you`, `we`, `they`, `name`, `friend`
* **Core Verbs (13):** `want`, `need`, `know`, `think`, `learn`, `work`, `talk`, `ask`, `tell`, `meet`, `go`, `come`, `give`
* **Time & Connectors (6):** `today`, `tomorrow`, `later`, `before`, `after`, `more`
* **Questions & Modifiers (5):** `where`, `when`, `how`, `can`, `not`

---

## 4. Key Frontend Features & Smoothness Optimizations

* **Design System:** Dark navy SaaS theme (`#050A14`, glassmorphic cards, `#4F7CFF` blue / `#7C5CFF` purple / `#35E878` green). Logo colors: `Mann` (`#FF9933`), `Ki` (`#FFFFFF`), `Baat` (`#138808`), acting as a button back to `/`.
* **Browser Inference Engine (`FRONTEND/src/utils/signRecognizer.js`):**
  * Runs **WebGL shader warmup** (`tf.zeros([1, 30, 191])`) during `initialize()` to prevent first-sign UI freeze.
  * Loads `HandLandmarker` (`numHands: 2`) and `PoseLandmarker` Lite (`numPoses: 1`) from `@mediapipe/tasks-vision`.
  * Caps vision loop to ~22 FPS (`MIN_FRAME_INTERVAL_MS = 45`) with an `isInferring` lock and `tf.tidy()` cleanup so WebRTC video stays smooth.
  * Uses `inferenceStride = 2`, 2-of-3 majority consensus, 1.8s per-gesture cooldown, softer `idle` reset (2 consecutive hits), and thresholds `0.60` default / `0.70` strict.
* **Live Meeting UI (`FRONTEND/src/pages/videoMeet.jsx`):**
  * Immediate `Loading AI...` button state while WASM + models load.
  * Top-left glassmorphic status pill (`Show Hand` → `Buffering (N/30)` → `AI Tracking`).
  * Real-time **dual-hand 21-point `<canvas>` skeleton overlay** (blue `#4F7CFF` & purple `#7C5CFF` bones, `#35E878` joints).
  * **Live Sentence Builder (`.sentenceBar`):** Accumulates up to 8 recognized signs (e.g., `I • NEED • HELP • PLEASE`) and auto-clears after a 6-second pause.
  * Broadcasts detected signs globally over Socket.IO as `[AI Sign]: <GESTURE>`.

---

## 5. Development History (What Was Completed)

1. **UI/UX Overhaul:** Rebuilt landing, auth, dashboard, lobby, and meeting room with dark SaaS design tokens and Indian-flag logo.
2. **Feature Engineering (63 → 88 features):** Added 15 finger joint angles + 10 inter-fingertip distances and introduced negative `idle` class.
3. **Spatiotemporal Upgrade (1 frame → 30 frames):** Replaced single-frame MLP with a 30-frame sliding-window sequence model (grounded in ASL-LEX 2.0: 851 ms ± 301 ms mean sign duration).
4. **Browser Smoothness & Visual Feedback:** Added WebGL warmup, non-overlapping throttled inference, loading state, status pill, and live hand-skeleton `<canvas>`.
5. **Dual-Hand Bimanual Upgrade (88 → 179 features):** WLASL audit showed 40%–83% of frames in `agree`, `what`, `again`, `wait`, `disagree`, `help`, `finish`, `stop`, and `good` use both hands. Added Left/Right slots, inter-hand wrist vector, adaptive stride, `idle` balancing, and horizontal mirror augmentation.
6. **Face/Ear/Mouth Spatial Anchors (179 → 191 features):** Added MediaPipe Pose Lite to distinguish signs by location near mouth (`thank_you`), ear (`hear`), nose/forehead (`hello`, `see`), and open space (`goodbye`).
7. **Fast Python Training + Best-Epoch Checkpointing:** Replaced 5+ hour pure-JS Node training with `train_model.py` (~30–40s on Apple M2) + `export_weights.js` (handles Keras 3 GRU `[2, 192]` bias → TF.js `[192]` bias conversion automatically).
8. **56-Class Sentence Expansion & Sentence Builder:** Expanded 25 → 55 conversational signs (`98.14%` val accuracy) and added the rolling `.sentenceBar` UI.
9. **Repository Hygiene:** Updated `.gitignore` to exclude `ML_PIPELINE/dataset_cache/`, `ML_PIPELINE/raw_videos/`, `ML_PIPELINE/gesture_dataset.json`, and `ML_PIPELINE/best_model_checkpoint/`.
10. **Presentation Deck:** Created light-theme, mute-inclusion-focused 4-slide presentation at `Mann_Ki_Baat_Presentation.pptx` featuring real app screenshots (`InMeetPage.png`, `MeetingCreationPage.png`), ASL context, UN SDGs (10, 4, 8, 9), and the user's real ASL photograph on Slide 1.

---

## 6. Critical Environment Gotchas (Read Before Coding!)

* **Use Python 3.11, NOT default Python 3.14:** MediaPipe `0.10.13` (which includes `mp.solutions.hands` and `mp.solutions.pose`) is installed in `/opt/homebrew/bin/python3.11`. Always set `export MPLCONFIGDIR="/tmp/matplotlib"` before running extraction.
* **Do NOT use `@tensorflow/tfjs-node`:** Native `node-gyp` compilation fails because of spaces in paths (`/Volumes/Avinav T7/Meeting` and `WEB DEV`). Always train in Python (`train_model.py`) and export with Node pure-JS (`export_weights.js`).
* **Do NOT import `tensorflowjs` in Python:** Installed `tensorflowjs` hits a `protobuf` version mismatch via `tensorflow_decision_forests`. `train_model.py` → `best_weights.json` → `node export_weights.js` bypasses this cleanly.
* **Do NOT rewrite working backend:** Keep existing Express / MongoDB / Socket.IO / WebRTC architecture intact.

---

## 7. Common Commands

```bash
# Run Frontend (React + Vite)
cd "/Volumes/Avinav T7/Meeting/FRONTEND" && npm run dev
npm run build

# Run Backend (Express + Socket.IO + MongoDB)
cd "/Volumes/Avinav T7/Meeting/BACKEND" && npm run dev

# Re-extract 30x191 dual-hand + pose dataset from local WLASL cache
cd "/Volumes/Avinav T7/Meeting"
export MPLCONFIGDIR="/tmp/matplotlib"
/opt/homebrew/bin/python3.11 ML_PIPELINE/extract_dataset.py

# Train Conv1D + GRU in Python (~40s) with best-epoch checkpointing & export to frontend
cd "/Volumes/Avinav T7/Meeting/ML_PIPELINE"
/opt/homebrew/bin/python3.11 train_model.py && node export_weights.js
```

---

## 8. Suggested Next Steps for Codex

1. **Signer-Independent Validation:** Split `extract_dataset.py` / `train_model.py` by WLASL `signer_id` (or official `split`: train/val/test) to measure true generalization on unseen signers (since sliding-window splits can slightly inflate `val_accuracy`).
2. **Real-World `idle` Data:** Record a short webcam clip of natural resting/typing/adjusting-glasses poses to further reduce false positives in live calls.
3. **Web Worker Inference:** Move `tf.model.predict` into a Web Worker if running on lower-end laptops.
4. **Text-to-Speech (TTS) & Speech-to-Text (STT):** Add Web Speech Synthesis to speak received `[AI Sign]` messages aloud for hearing participants, and Web Speech API captions for mute/deaf users.
5. **Commit Pending Files:** Check `git status` — currently `ML_PIPELINE/train_model.js` is modified and `PROJECT.md`, `PROJECT_REPORT.md`, and `Mann_Ki_Baat_Presentation.pptx` are untracked.
6. **Production Deployment:** Build `FRONTEND/dist/` and serve via Express on Render with `MONGO_URL`, `JWT_SECRET`, and `PORT` environment variables.
