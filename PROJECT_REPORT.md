# Mann Ki Baat — Project & Technical Development Report

> **Project:** Mann Ki Baat (Inclusive WebRTC Video Conferencing with In-Browser AI Sign Language Recognition)  
> **Repository:** `https://github.com/avinavkumar0045/Video_Meet.git`  
> **Last Updated:** 2026-11-30

---

## 1. Executive Summary

**Mann Ki Baat** is a full-stack real-time video conferencing platform built to make digital meetings inclusive for deaf and mute individuals. It combines **WebRTC** peer-to-peer video/audio calling, **Socket.IO** signaling and chat, and a **100% browser-side AI Sign Language Recognition** pipeline powered by **MediaPipe** and **TensorFlow.js**—translating dynamic American Sign Language (ASL) gestures into live captions and multi-word sentences at **zero server inference cost**.

---

## 2. Core Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, Vite, Material UI, Lucide React, CSS Modules |
| **Real-Time Communication** | WebRTC (Mesh P2P), Socket.IO (Signaling & Chat) |
| **Backend & Database** | Node.js, Express, MongoDB (Mongoose), JWT + bcrypt |
| **Edge AI / Computer Vision** | `@mediapipe/tasks-vision` (HandLandmarker + PoseLandmarker Lite, WASM/GPU), `@tensorflow/tfjs` (WebGL) |
| **ML Training Pipeline** | Python 3.11 (OpenCV, MediaPipe, TensorFlow/Keras) + Node.js (`export_weights.js`) |

---

## 3. Key Architectural & Feature Developments

### A. From Static Single-Frame to Spatiotemporal Action Recognition (`[30, 191]`)
* **Problem:** ASL signs are dynamic actions over time, not frozen images. Single-frame dense models confused signs with similar hand shapes (e.g., `see` vs. `hear`, `thank_you` vs. `goodbye`).
* **Solution:**
  * Adopted a **30-frame temporal sliding window** ($\approx 1.0\text{ s}$ at 30 FPS), grounded in ASL-LEX 2.0 linguistic benchmarks ($851\text{ ms} \pm 301\text{ ms}$ mean sign duration).
  * Upgraded from a flat Dense MLP to a **Conv1D + GRU Spatiotemporal Sequence Network** (`Conv1D(96)` $\to$ `MaxPooling1D(2)` $\to$ `Conv1D(64)` $\to$ `GRU(64)` $\to$ `Dense(96)` $\to$ `Softmax(56)`).

### B. 191-Dimensional Dual-Hand + Face/Ear/Mouth Spatial Feature Vector
* **Dual-Hand Tracking (`numHands: 2`):** Dataset auditing on WLASL showed 40%–83% of frames in signs like `agree`, `what`, `again`, `wait`, `disagree`, `help`, and `finish` use both hands.
  * `0..87`: Left Hand (63 normalized coords + 15 finger joint angles + 10 inter-fingertip distances).
  * `88..175`: Right Hand (same 88 geometric features, zero-padded if absent).
  * `176..178`: Relative `(dx, dy, dz)` Left-to-Right wrist vector.
* **Face / Ear / Mouth Spatial Anchors (`PoseLandmarker` Lite):**
  * `179..190`: 12 scale-invariant `(dx, dy)` vectors from both wrists to **Mouth Center**, **Nearest Ear**, and **Nose**, scaled by shoulder/ear span—enabling the model to distinguish `thank_you` (mouth), `hear` (ear), `hello` (forehead), and `goodbye` (open space).

### C. Dataset Expansion, Balancing & Fast Python Training
* **56-Class Sentence-Level Vocabulary (`idle` + 55 signs):** Expanded from 8 $\to$ 25 $\to$ **55 conversational signs** (greetings, pronouns, core verbs, time connectors, and questions) sourced from the **WLASL** benchmark.
* **Negative `idle` Class & Mirror Augmentation:** Added background `idle` clips to suppress false triggers when hands are resting, plus horizontal mirror augmentation (`x -> 1 - x`, swapping Left $\leftrightarrow$ Right slots) and adaptive sliding stride.
* **Fast M2 Python Training + Best-Epoch Checkpointing:** Replaced 5+ hour pure-JS Node training with Python TensorFlow/Keras (`train_model.py`, ~30–40s total) + `export_weights.js`, saving the highest `val_accuracy` epoch automatically to `ML_PIPELINE/best_model_checkpoint/` and `FRONTEND/public/model/`.

### D. Browser Smoothness & Live Sentence Builder UX
* **WebGL Shader Pre-Warmup:** Runs a dummy `tf.zeros([1, 30, 191])` pass during `initialize()` to eliminate first-sign UI freezes.
* **Non-Overlapping Cadenced Inference:** Caps vision processing to ~22 FPS with an `isInferring` lock and `tf.tidy()` cleanup so WebRTC video stays fluid.
* **Live Visual Feedback (`videoMeet.jsx`):** Added `Loading AI...` state, a top-left status pill (`Show Hand` $\to$ `Buffering (N/30)` $\to$ `AI Tracking`), a real-time 21-point **dual-hand skeleton `<canvas>` overlay**, and a **Live Sentence Strip** (`I • NEED • HELP • PLEASE`) that auto-clears after a 6-second pause.

---

## 4. Repository Hygiene
* Updated `.gitignore` to exclude large ML datasets (`ML_PIPELINE/dataset_cache/`, `ML_PIPELINE/raw_videos/`, `ML_PIPELINE/gesture_dataset.json`, `ML_PIPELINE/best_model_checkpoint/`) so the repository stays lightweight on GitHub.
