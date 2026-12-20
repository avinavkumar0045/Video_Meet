# Mann Ki Baat — Full Project Documentation

> **Type:** Full-Stack Video Meeting Platform + Browser-Side AI Sign Language Recognition  
> **Stack:** React · Vite · Material UI · WebRTC · Socket.IO · Node.js · Express · MongoDB · MediaPipe · TensorFlow.js  
> **Last Updated:** 2026-12-20

---

## Table of Contents
1. [Project Overview](#1-project-overview)
2. [Original Base Repository — What Existed](#2-original-base-repository--what-existed)
3. [All Planned Objectives](#3-all-planned-objectives)
4. [What Has Been Implemented — Detailed Log](#4-what-has-been-implemented--detailed-log)
5. [File & Folder Structure](#5-file--folder-structure)
6. [AI Pipeline — Technical Deep Dive](#6-ai-pipeline--technical-deep-dive)
7. [Pending / Future Objectives](#7-pending--future-objectives)
8. [Deployment Plan](#8-deployment-plan)

---

## 1. Project Overview

**Mann Ki Baat** is a full-stack, real-time video meeting application designed to facilitate accessible communication. The core innovation is a **100% browser-side AI pipeline** that detects hand gestures using MediaPipe's Hand Landmarker and classifies them using a custom-trained TensorFlow.js neural network — converting sign language into text and broadcasting it to all meeting participants in real time via Socket.IO, with zero additional server cost.

The project is structured around two goals:
- **A production-quality video meeting platform** (comparable to Google Meet) with authentication, WebRTC, chat, and screen sharing.
- **An accessibility-first AI feature** that enables muted or non-verbal participants to communicate through recognized hand gestures.

---

## 2. Original Base Repository — What Existed

The project was inherited with the following baseline functionality already working:

### Backend (`/BACKEND`)
| Feature | Status |
|---|---|
| Node.js + Express server on port 8000 | ✅ Working |
| Socket.IO server for real-time signaling | ✅ Working |
| WebRTC signaling (offer/answer/ICE candidates) | ✅ Working |
| User join/leave room management | ✅ Working |
| In-meeting text chat via Socket.IO `chat-message` event | ✅ Working |
| MongoDB + Mongoose connection | ✅ Working |
| User model (schema defined) | ✅ Working |
| Auth routes (signup, login) with bcrypt password hashing | ✅ Working |
| `withAuth` JWT middleware | ✅ Working |

### Frontend (`/FRONTEND`)
| Feature | Status |
|---|---|
| React + Vite project setup | ✅ Working |
| React Router DOM for page navigation | ✅ Working |
| Material UI component library integrated | ✅ Working |
| Landing/Home page with branding | ✅ Working |
| Authentication page (Login/Signup) | ✅ Working |
| Video meeting room page (`videoMeet.jsx`) | ✅ Working |
| Local camera + microphone access via `getUserMedia` | ✅ Working |
| WebRTC peer-to-peer video calling (multi-user) | ✅ Working |
| Audio mute/unmute toggle | ✅ Working |
| Video on/off toggle | ✅ Working |
| Screen sharing via `getDisplayMedia` | ✅ Working |
| In-meeting chat panel with send/receive messages | ✅ Working |
| Protected routes using `withAuth.jsx` HOC | ✅ Working |

---

## 3. All Planned Objectives

### Phase 1 — UI/UX Polishing ✅ COMPLETE
- Apply a unified global dark theme across all pages using MUI `ThemeProvider`.
- Fix the `logo3.png` image overflow bug on the Join a Meet page.
- Make the navbar branding ("Mann Ki Baat") a clickable button routing to the home page.
- Add name overlays (bottom-left) on each video tile in the meeting room.
- Add a "Camera Off" avatar icon overlay when a participant's video is disabled.
- Replace the hardcoded chat notification number with a smart unread dot badge that only appears when a new message arrives while the chat panel is closed.

### Phase 2 — AI Sign Language Recognition Pipeline ✅ IN PROGRESS
- Install `@mediapipe/tasks-vision` and `@tensorflow/tfjs` in the frontend.
- Build an isolated `ML_PIPELINE/` folder containing all training utilities, completely separate from the production React app.
- Create a browser-based **Data Collector** (`data_collector.html`) to record normalized hand landmarks from a webcam.
- Create a **Landmark Preprocessing utility** (`landmarkPreprocess.js`) that normalizes 21 MediaPipe 3D landmarks relative to the wrist and flattens them into a 63-element feature vector.
- Train a custom **Dense Neural Network** on 8 self-recorded ASL gesture classes using TensorFlow.js.
- Export the trained model (`model.json` + `model.weights.bin`) to `FRONTEND/public/model/` for static serving.
- Create an isolated AI class `signRecognizer.js` with full MediaPipe + TF.js inference and **temporal smoothing** (debouncing via 5-frame consensus + 3-second cooldown).
- Integrate the AI module into `videoMeet.jsx` with a toggle button (Hand icon) in the meeting control bar.
- Show a pop-in animated overlay on the local video tile when a gesture is detected.
- Broadcast the detected gesture to all meeting participants via Socket.IO as a chat message: `[AI Sign]: HELLO`.

### Phase 3 — Deployment ⬜ PENDING
- Configure the Express backend to serve the Vite production `dist/` build as static files.
- Create a single-service deployment on **Render** (one Web Service for both frontend and backend).
- Configure all environment variables (`MONGO_URL`, `JWT_SECRET`) on Render's dashboard.
- Ensure `.env` is in `.gitignore` and never pushed to the repository.

### Phase 4 — Documentation & Version Control ✅ COMPLETE
- Update `README.md` with full feature list, tech stack, and embedded screenshots.
- Create `changelog.txt` for timestamped development logs.
- Create `PROJECT_DOCS.md` (this file) for a comprehensive technical reference.
- Push all UI changes to the `UI-polishing` branch and merge.

---

## 4. What Has Been Implemented — Detailed Log

### 4.1 Global Dark Theme
- **File:** `FRONTEND/src/App.jsx`
- **What:** Wrapped the entire React Router in a MUI `ThemeProvider` with `createTheme({ palette: { mode: 'dark' } })`.
- **Why:** Previously each page had its own local `ThemeProvider`, causing inconsistent theming. Centralizing it means any new page automatically inherits the dark theme.
- **Impact:** Removed redundant local `ThemeProvider` from `authentication.jsx`.

### 4.2 Logo Overflow Fix
- **File:** `FRONTEND/src/pages/home.jsx`, `landing.jsx`
- **What:** Added `maxWidth: '100%'` and `height: 'auto'` inline styles to the `<img>` tag for `logo3.png`.
- **Why:** The image had no size constraints, causing it to overflow its parent container and capture the entire viewport on the Join a Meet page.

### 4.3 Clickable Navbar Branding
- **File:** `FRONTEND/src/pages/home.jsx`
- **What:** Wrapped the "Mann Ki Baat" text and logo `<img>` in an `onClick` handler using React Router's `useNavigate` hook, routing to `/home`.
- **Why:** Standard UX convention — clicking the app brand/logo should always return the user to the homepage.

### 4.4 Name Overlays on Video Tiles
- **File:** `FRONTEND/src/pages/videoMeet.jsx`, `FRONTEND/src/styles/videoComponent.module.css`
- **What:** Added a `<div className={styles.nameOverlay}>` inside each `.videoWrapper` div. For the local video it shows `{username} (You)`, for remote videos it resolves the socket ID to a username using the `remoteUsers` state dictionary.
- **CSS:** Absolute positioning at the bottom-left of the tile with a semi-transparent black background.

### 4.5 Camera-Off Overlay
- **File:** `FRONTEND/src/pages/videoMeet.jsx`, `FRONTEND/src/styles/videoComponent.module.css`
- **What:** Conditionally renders a centered MUI `VideocamOffRoundedIcon` overlay on any tile where video is disabled. Tracks remote camera states via the `remoteCameraStates` dictionary updated through Socket.IO `update-camera-state` events.

### 4.6 Smart Unread Dot Badge
- **File:** `FRONTEND/src/pages/videoMeet.jsx`
- **What:** Replaced a hardcoded message counter with a `hasUnread` boolean state. The dot only appears when `addMessage` fires AND `showModalRef.current` is `false` (chat is closed). It clears when the chat panel is opened.
- **Key Detail:** Used a `useRef` (`showModalRef`) to track modal open/close state inside the Socket.IO listener closure accurately, since `useState` values are stale inside closures.

### 4.7 Data Collector Tool
- **File:** `ML_PIPELINE/data_collector.html`
- **What:** A standalone HTML page (served via `npx serve`) that:
  1. Imports MediaPipe `HandLandmarker` via ES Module CDN.
  2. Accesses the webcam with `getUserMedia`.
  3. Runs `detectForVideo` on each animation frame.
  4. On "Start Recording" click, captures normalized 63-element landmark vectors.
  5. On "Download Dataset" click, saves all frames as `gesture_dataset.json`.
  6. On "Train & Download Model" (purple button), loads TF.js via CDN, trains the model entirely in-browser, and downloads `model.json` + `model.weights.bin`.
- **8 Supported Gestures:** `hello`, `yes`, `no`, `thank_you`, `help`, `stop`, `okay`, `sorry`.
- **UX Fix Applied:** Changed "Hold to Record" to a toggle Start/Stop button so both hands are free for performing gestures.

### 4.8 Landmark Preprocessing Utility
- **File:** `FRONTEND/src/utils/landmarkPreprocess.js`
- **What:** Exports `preprocessLandmarks(landmarks)` which:
  1. Takes 21 MediaPipe `{x, y, z}` landmark objects.
  2. Translates all coordinates so wrist (landmark 0) is at the origin `(0, 0, 0)`.
  3. Finds the maximum absolute coordinate value and divides all values by it (scale normalization).
  4. Flattens into a `Float32Array`-compatible 63-element array.
- **Why:** This makes the model **position-invariant** (hand can be anywhere in frame) and **scale-invariant** (hand can be near or far from camera).

### 4.9 Model Training
- **File:** `ML_PIPELINE/train_model.js`
- **Dataset:** `ML_PIPELINE/gesture_dataset.json` (self-recorded, ~400–800 frames across 8 classes)
- **Architecture:**
  ```
  Input (63)  →  Dense(128, ReLU)  →  Dropout(0.2)  →  Dense(64, ReLU)  →  Dense(8, Softmax)
  ```
- **Optimizer:** Adam | **Loss:** Categorical Crossentropy | **Epochs:** 50
- **Final Accuracy:** 100% (1.0000) on training set
- **Output:** `FRONTEND/public/model/model.json` + `FRONTEND/public/model/model.weights.bin`
- **Note:** Used `@tensorflow/tfjs` (pure JS) instead of `@tensorflow/tfjs-node` to bypass C++ `node-gyp` compilation errors caused by a space in the project directory path (`WEB DEV`).

### 4.10 SignRecognizer AI Module
- **File:** `FRONTEND/src/utils/signRecognizer.js`
- **What:** An ES6 class with the following lifecycle:
  - `initialize()`: Async. Loads TF.js model from `/model/model.json` and initializes MediaPipe `HandLandmarker` in VIDEO mode.
  - `start(videoElement)`: Begins the `requestAnimationFrame` prediction loop using the passed `<video>` ref.
  - `predictLoop(videoElement)`: On each frame — detects hand, preprocesses landmarks, runs TF.js inference, applies temporal smoothing, and fires the `onGestureDetected` callback.
  - `stop()`: Cancels the loop and resets all state.
- **Temporal Smoothing:**
  - Maintains a rolling history of the last 5 frame predictions.
  - Only fires a gesture callback if all 5 frames agree AND confidence > 85%.
  - Resets history if no hand is detected or confidence is too low.
  - Prevents re-firing the same gesture until the hand changes (deduplication via `this.currentGesture`).

### 4.11 videoMeet.jsx AI Integration
- **File:** `FRONTEND/src/pages/videoMeet.jsx`
- **Additions:**
  - Imported `PanToolIcon` (MUI) and `SignRecognizer`.
  - Added state: `aiEnabled` (boolean), `detectedGesture` (string), `recognizerRef` (useRef).
  - Added `handleAiToggle()` async function: lazily initializes the recognizer on first use, toggles start/stop on subsequent calls.
  - Added Hand Icon `<IconButton>` in the control bar — turns green when AI is active.
  - Added `{detectedGesture && <div className={styles.aiOverlay}>...</div>}` overlay on the local video tile.
  - Gesture auto-clears after 3 seconds via `setTimeout`.
  - Detected gesture emitted to Socket.IO as `[AI Sign]: GESTURE` for all participants.

### 4.12 AI Overlay CSS
- **File:** `FRONTEND/src/styles/videoComponent.module.css`
- **What:** Added `.aiOverlay` class with:
  - Absolute positioning centered on the video tile.
  - Semi-transparent green background (`rgba(76, 175, 80, 0.85)`).
  - Bold white uppercase text at 28px.
  - `popIn` keyframe animation (scale 0.5→1 with cubic-bezier easing).
  - `pointer-events: none` so it doesn't block clicks.

---

## 5. File & Folder Structure

```
Meeting/
├── BACKEND/
│   ├── src/
│   │   ├── controllers/        # Auth logic
│   │   ├── models/             # Mongoose User schema
│   │   ├── routes/             # Express auth routes
│   │   └── SocketManager.js    # All Socket.IO + WebRTC signaling
│   └── app.js                  # Express + Socket.IO server entry
│
├── FRONTEND/
│   ├── public/
│   │   └── model/              # ← Trained TF.js model lives here
│   │       ├── model.json
│   │       └── model.weights.bin
│   └── src/
│       ├── pages/
│       │   ├── videoMeet.jsx   # ← Main meeting room (AI integrated here)
│       │   ├── authentication.jsx
│       │   ├── home.jsx
│       │   └── landing.jsx
│       ├── utils/
│       │   ├── signRecognizer.js       # ← AI inference class
│       │   ├── landmarkPreprocess.js   # ← Landmark normalization
│       │   └── withAuth.jsx            # ← Route protection HOC
│       └── styles/
│           └── videoComponent.module.css  # ← All meeting room CSS
│
├── ML_PIPELINE/                # ← Isolated training environment
│   ├── data_collector.html     # Data recording tool
│   ├── train_model.js          # Offline training script
│   ├── gesture_dataset.json    # Recorded training data
│   └── package.json
│
├── PROJECT_DOCS.md             # ← This file
├── changelog.txt               # Timestamped dev log
└── README.md                   # Public-facing project description
```

---

## 6. AI Pipeline — Technical Deep Dive

```
Live Camera Feed (localVideoRef)
        ↓
MediaPipe HandLandmarker.detectForVideo()
        ↓
21 3D Landmarks {x, y, z} per frame
        ↓
landmarkPreprocess.js
  - Origin shift to wrist (landmark 0)
  - Max-value scaling (scale invariance)
  - Flatten to Float32[63]
        ↓
TensorFlow.js model.predict(tensor2d([features]))
  - Input: [1, 63]
  - Hidden: Dense(128, ReLU) → Dropout(0.2) → Dense(64, ReLU)
  - Output: Dense(8, Softmax) — probabilities for 8 classes
        ↓
Temporal Smoothing (5-frame rolling history)
  - Confidence threshold: 85%
  - Requires 5 consecutive identical predictions
  - Deduplication: only fires once per new gesture
        ↓
onGestureDetected(gesture) callback
  ├── setDetectedGesture(gesture)  →  UI overlay with pop-in animation
  └── socket.emit("chat-message")  →  Broadcast "[AI Sign]: HELLO" to room
```

**Gesture Classes Supported:**
| Label | ASL Description |
|---|---|
| `hello` | Open palm facing camera |
| `yes` | Closed fist nodding motion |
| `no` | Index + middle finger tapping thumb |
| `thank_you` | Flat hand from chin forward |
| `help` | Fist on open palm |
| `stop` | Rigid flat palm facing forward |
| `okay` | Index + thumb circle, other fingers up |
| `sorry` | Closed fist circling on chest |

---

## 6.1. Architectural Upgrade: Geometric Feature Engineering & 26-Class Expansion (2026-11-27)

To eliminate false-positive triggers and reach high commercial accuracy, the AI pipeline underwent a major architecture upgrade:

### 1. Invariant 88-Dimensional Geometric Feature Vector
Instead of relying solely on raw $(x, y, z)$ coordinates (which fluctuate with user proximity and camera pitch), the preprocessing pipeline in `landmarkPreprocess.js` and `extract_dataset.py` extracts an **88-element hybrid vector**:
* **63 Normalized Coordinates:** Wrist-centered origin shift followed by maximum-coordinate scale normalization.
* **15 Joint Angles (3D Angles in radians):** 3 joint flexion angles per finger (MCP, PIP, DIP). Invariant to camera distance and hand scaling.
* **10 Inter-Fingertip Distances:** Pairwise Euclidean distances across all 5 fingertips, normalized by the user's middle-finger palm scale (wrist to middle MCP).

### 2. Negative Class Architecture (`idle` / `neutral`)
* In prior iterations, any natural hand movement (resting hand, adjusting glasses, taking notes) forced the Softmax distribution to fire one of the active gesture classes.
* We introduced an explicit **`idle` class** (Class 0) populated from non-gesture casual poses.
* The client inference engine (`signRecognizer.js`) suppresses all broadcasts and resets temporal consensus whenever `idle` is detected.

### 3. Class-Specific Adaptive Confidence Thresholds
* General unambiguous signs trigger at a default confidence floor of **82%**.
* Easily confused morphological pairs (e.g., `agree`/`disagree`, `see`/`hear`/`listen`, `what`/`why`) are gated by a strict **88%** threshold alongside the 5-frame consensus window.

### 4. Expanded 26-Class Vocabulary (WLASL Benchmark)
The model was retrained on **8,277 frames** from the WLASL dataset across 26 distinct categories:
1. `idle` (Negative Class)
2. **Greetings & Courtesy:** `hello`, `goodbye`, `thank_you`, `sorry`, `please`
3. **Reactions & Confirmation:** `yes`, `no`, `agree`, `disagree`, `like`, `good`, `bad`
4. **Call Coordination:** `help`, `stop`, `wait`, `fine`, `finish`, `again`, `see`, `hear`
5. **Questions & Clarity:** `what`, `who`, `why`, `listen`, `understand`

---

## 6.2. Architectural Upgrade: Spatiotemporal Action Recognition (30-Frame Conv1D + GRU Pipeline)

To resolve the limitation of static frame misclassifications (e.g., distinguishing signs with identical hand shapes that differ by trajectory and velocity), the AI pipeline was refactored into a full **spatiotemporal action recognition engine**:

### 1. Empirical Grounding & Temporal Window Sizing
* Linguistic research (ASL-LEX 2.0, *Behav. Res. Methods*) reveals that the core phonological execution of an isolated ASL sign averages **$851\text{ ms} \pm 301\text{ ms}$** ($\approx 25.5$ frames @ 30 FPS).
* Following live meeting benchmarks (Zuo et al., EMNLP 2024), we adopted a **30-frame temporal window ($\approx 1.0\text{ s}$ @ 30 FPS)**. This captures the complete onset-to-offset stroke of dynamic signs while keeping algorithmic latency strictly sub-second.

### 2. Spatiotemporal Sequence Extraction (`extract_dataset.py`)
* Rather than storing isolated frame snapshots, the extraction pipeline constructs training sequences of shape:
  $$\mathbf{X} \in \mathbb{R}^{30 \times 88}$$
  (30 consecutive time steps $\times$ 88 geometric features per frame).
* Long video clips are sampled using overlapping sliding windows with a stride of 6 frames.
* Clips shorter than 30 frames are padded via boundary frame repetition (standard benchmark practice in WLASL/MS-ASL).

### 3. Conv1D + GRU Hybrid Sequence Architecture (`train_model.js`)
* **Layer 1 (Conv1D):** 64 filters, kernel size 3 (`same` padding, ReLU) — extracts local inter-frame velocity and joint acceleration across adjacent triplets of frames.
* **Layer 2 (MaxPooling1D & Dropout):** Temporal pooling (pool size 2) + 20% dropout.
* **Layer 3 (Conv1D):** 64 filters, kernel size 3 — captures higher-level stroke primitives.
* **Layer 4 (GRU Recurrent Layer):** 64 hidden units — tracks global directionality, speed, and temporal progression across the full 1-second sign stroke.
* **Layer 5 (Dense Head):** 64 ReLU $\to$ 26 Softmax probabilities.

### 4. Client-Side Sliding Window Engine (`signRecognizer.js`)
* **30-Frame FIFO Buffer:** Continuously buffers incoming webcam frames; once filled, shifts out the oldest frame on every camera tick.
* **Inference Stride ($S = 3$):** Inference evaluates every 3rd frame ($\sim 10$ evaluations/second), slashing browser CPU usage by 66% while maintaining real-time reactivity.
* **Majority-Vote Consensus:** Predictions pass through a rolling queue of 5 windows, requiring $\ge 4$ window agreements before emitting an action, virtually eliminating transitional flickers.

### 5. Real-Time Smoothness & UX Optimization (2026-11-29)
* **WebGL Shader Pre-Warmup (`signRecognizer.js`):** Runs a dummy `tf.zeros([1, 30, 88])` inference during `initialize()` so WebGL shaders compile upfront instead of freezing the UI on the first sign.
* **Non-Overlapping Cadenced Inference:** Caps vision processing to ~22 FPS (`MIN_FRAME_INTERVAL_MS = 45`) with an `isInferring` lock and `tf.tidy()` memory disposal so WebRTC video playback remains fluid at 60 FPS.
* **Responsive Triggering:** Tuned 26-class thresholds (`0.65` default / `0.75` strict), fast 2-of-3 consensus, 1.8s per-gesture cooldown, and softer `idle` reset (requires 2 consecutive `idle` hits).
* **Live Visual Feedback (`videoMeet.jsx`):** Added immediate `Loading AI...` state, a top-left glassmorphic status pill (`Show Hand` → `Buffering (N/30)` → `AI Tracking`), and a real-time 21-point `<canvas>` hand-skeleton overlay on the local video tile.

---

## 6.3. Dual-Hand Bimanual Upgrade & Dataset Balancing (2026-11-29)

Auditing the WLASL dataset with `max_num_hands=2` revealed that many target signs (`agree` 82.8%, `what` 78.6%, `again` 75.0%, `wait` 71.9%, `disagree` 64.2%, `help` 50.9%, `finish` 50.0%) rely heavily on both hands, and that `idle` (3 sequences) and minority classes (`hello` 5 sequences) were severely under-represented.

### 1. 179-Dimensional Dual-Hand Feature Vector (`landmarkPreprocess.js` & `extract_dataset.py`)
* **Left Hand Slot (`0..87`):** 88 geometric features (zero-padded if absent).
* **Right Hand Slot (`88..175`):** 88 geometric features (zero-padded if absent).
* **Inter-Hand Wrist Vector (`176..178`):** Normalized `(dx, dy, dz)` vector from Left Wrist to Right Wrist scaled by average palm span, allowing the model to detect clapping, crossing, or hand-to-hand contact.

### 2. Adaptive Stride, `idle` Balancing & Mirror Augmentation
* Expanded `idle` sampling across 10 background glosses (up to 6 clips each).
* Applied **horizontal mirror augmentation** (`x -> 1 - x`, swapping `Left <-> Right` slots) to double sequence data across handedness.
* Applied **adaptive sliding stride** (`stride = 3` for clips `<= 45` frames, `stride = 6` for longer clips) to balance minority classes.

### 3. Bimanual Conv1D + GRU & Dual-Skeleton Rendering
* Upgraded `train_model.js` to accept `[30, 179]` sequences (`Conv1D(96)` $\to$ `MaxPool` $\to$ `Conv1D(64)` $\to$ `GRU(64)` $\to$ `Dense(64)` $\to$ `Softmax(26)`).
* Added **Best-Epoch Model Checkpointing** in `train_model.js` and `train_model.py` (Option A Python TensorFlow/Keras + `tensorflowjs` exporter for fast M2 training): after every epoch that achieves a new highest `val_accuracy`, the weights, `model.json`, `labels.json`, and `checkpoint_meta.json` are immediately saved to both `ML_PIPELINE/best_model_checkpoint/` (safety backup) and `FRONTEND/public/model/`.
* Updated `signRecognizer.js` (`numHands: 2`) and `videoMeet.jsx` (`drawHandSkeleton`) to track and render both hands simultaneously (blue `#4F7CFF` and purple `#7C5CFF` bone overlays with green `#35E878` joints).

---

## 6.4. Face / Ear / Mouth Spatial Anchors (`PoseLandmarker` Lite — 191 Features) (2026-11-30)

To disambiguate signs that share identical hand shapes but differ by **where** they are performed relative to the face (e.g., `thank_you` at the mouth vs. `hear` at the ear vs. `hello` near the forehead vs. `goodbye` in open space), we added **12 scale-invariant Hand-to-Face spatial features** (`179 → 191` features/frame):

* **MediaPipe Pose (Lite):** Extracts 7 upper-body/head landmarks (`nose`, `left_ear`, `right_ear`, `mouth_left`, `mouth_right`, `left_shoulder`, `right_shoulder`) in `extract_dataset.py` and `signRecognizer.js` (`PoseLandmarker` Lite).
* **12 Spatial Vectors (`179..190`):** Normalized `(dx, dy)` from Left Wrist and Right Wrist to **Mouth Center**, **Nearest Ear**, and **Nose**, scaled by shoulder/ear span.

---

## 6.5. 56-Class Sentence-Level Expansion & Live Sentence Builder (2026-11-30)

* **Vocabulary Expanded to 56 Classes (`idle` + 55 signs):** Added 30 core sentence-building words from WLASL:
  * **Pronouns & People:** `i`, `you`, `we`, `they`, `name`, `friend`
  * **Core Verbs:** `want`, `need`, `know`, `think`, `learn`, `work`, `talk`, `ask`, `tell`, `meet`, `go`, `come`, `give`
  * **Time & Connectors:** `today`, `tomorrow`, `later`, `before`, `after`, `more`
  * **Questions & Modifiers:** `where`, `when`, `how`, `can`, `not`
* **Live Sentence Builder UI (`videoMeet.jsx`):** Added a rolling `.sentenceBar` overlay that strings consecutive recognized signs into readable phrases (e.g., `I • NEED • HELP • PLEASE`) and auto-clears after a 6-second pause.
* **Deployed 56-Class Checkpoint (`FRONTEND/public/model/checkpoint_meta.json`):** Best Epoch `58` — **`98.14%` validation accuracy**, **`98.69%` training accuracy**, `0.1139` validation loss (`model.weights.bin`: 430 KB).
* **Presentation & Handoff Docs:** Created light-theme 4-slide `Mann_Ki_Baat_Presentation.pptx` (mute-people social inclusion + ASL focus), `PROJECT_REPORT.md`, and Codex handoff guide `PROJECT.md`.

---

## 7. Pending / Future Objectives

| # | Feature | Priority | Notes |
|---|---|---|---|
| 1 | Deploy to Render as single web service | High | Express serves Vite `dist/` |
| 2 | Expand gesture vocabulary (12–20 words) | Medium | Record more data |
| 3 | Add Sign Language Mode toggle (hide camera, show sign overlay full-screen) | Medium | UX feature for muted users |
| 4 | Live transcription for all speech (WebSpeech API) | Low | Non-AI, easy to add |
| 5 | End-to-end encryption for chat | Low | Stretch goal |
| 6 | AI meeting summary post-call | Low | OpenAI API integration |
| 7 | Text-to-Speech for received AI Signs | Low | Web Speech Synthesis API |
| 8 | Record more diverse gesture data for improved real-world accuracy | High | More angles + lighting conditions |

---

## 8. Deployment Plan

**Target Platform:** Render (single Web Service)

**Strategy:** Build Vite frontend (`npm run build`) → Express serves `FRONTEND/dist/` as static files → Single service handles both API and frontend.

**Environment Variables to set on Render:**
| Variable | Value |
|---|---|
| `MONGO_URL` | Your MongoDB Atlas connection string |
| `JWT_SECRET` | A long random secret string |
| `PORT` | 8000 (or let Render assign) |

**Files that must NEVER be pushed to GitHub:**
- `.env` (backend secrets)
- `FRONTEND/public/model/` (optional — large binary files)
- `ML_PIPELINE/node_modules/`
- `ML_PIPELINE/gesture_dataset.json` (personal biometric data)
