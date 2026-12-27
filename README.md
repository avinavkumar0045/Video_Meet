# Mann Ki Baat

A full-stack, AI-powered premium video meeting application built with React, Node.js, WebRTC, and TensorFlow.js. Mann Ki Baat lets users communicate through live audio/video, share screens, exchange chat messages, and features a completely **in-browser AI Sign Language Recognition** engine to broadcast hand gestures as text for muted or non-verbal participants.

> Built as an accessibility-first real-time collaboration platform with a separate Vite frontend, Node.js backend, and isolated ML training pipeline.

## Preview

![Landing Page](./Landing_Page.png)

<div align="center">
  <img src="./MeetingCreationPage.png" width="49%" alt="Home Dashboard" />
  <img src="./InMeetPage.png" width="49%" alt="Video Meeting Room" />
</div>

## Features

- **ASL sign recognition:** Local hand/pose tracking and a TensorFlow.js temporal classifier recognize 55 signs plus idle, with confidence gating and text broadcasts. This is experimental isolated-sign recognition, not sentence translation; the selected model scored 51.56% video accuracy on unseen test signers.
- **Premium SaaS UI/UX (New!):** Completely overhauled design system featuring a deep navy palette, frosted glassmorphism cards, glowing gradients, smooth animations, and crisp Inter typography.
- **Dynamic Meeting Layout:** Auto-adjusting CSS Grid that flawlessly wraps video tiles and features a sleek right-side chat panel.
- **Instant Meeting Generation:** One-click automatic meeting code creation and joining.
- **Participant Overlays:** Floating name tags and smart "Camera-Off" fallback avatars on video tiles.
- **Real-Time Communication:** WebRTC-powered peer-to-peer audio and video calls, plus screen sharing and Socket.IO chat.
- **Secure Authentication & History:** User registration, hashed passwords, and meeting history tracking stored in MongoDB.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend UI** | React 19, Vite, React Router, Lucide React, Framer Motion |
| **AI / Machine Learning** | MediaPipe Hand Landmarker, TensorFlow.js (TF.js) |
| **Backend & Auth** | Node.js, Express 5, Mongoose, MongoDB, bcrypt |
| **Realtime / Comms** | WebRTC (Mesh topology), Socket.IO Client & Server |

## Project Structure

```text
Meeting/
├── FRONTEND/
│   ├── public/
│   │   └── model/              # Trained AI TF.js Model JSON/Weights
│   ├── src/
│   │   ├── components/
│   │   ├── pages/              # Landing, Home, Auth, VideoMeet
│   │   ├── styles/             # Global Tokens, CSS Modules
│   │   └── utils/
│   │       ├── signRecognizer.js     # AI Inference Engine
│   │       └── landmarkPreprocess.js # 3D vector normalization
│   └── package.json
├── BACKEND/
│   ├── src/
│   │   ├── controllers/
│   │   ├── models/
│   │   ├── routes/
│   │   └── SocketManager.js    # WebRTC Signaling & Chat
│   └── package.json
├── ML_PIPELINE/                # Offline Data Collection & Training
│   ├── data_collector.html     # Browser-based dataset recorder
│   └── train_model.js          # TF.js Model Builder & Trainer
├── PROJECT_DOCS.md             # Comprehensive Architecture Specs
└── README.md
```

## Getting Started

### Prerequisites
- Node.js 24.16.0 (`.nvmrc`)
- npm 11.13.0
- MongoDB Atlas account or a local MongoDB instance
- Modern browser with camera, microphone, and WebRTC support

### Installation

Clone the repository and install dependencies for both applications.

```bash
git clone <your-repository-url>
cd Meeting

nvm use
npm run setup
```

### Environment Variables

Create `BACKEND/.env`:

```env
PORT=8000
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster-url>/<database-name>
CLIENT_URL=http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000
NODE_ENV=development
```

## Running Locally

Start the backend server (Terminal 1):
```bash
cd BACKEND
npm run dev
# Runs on http://localhost:8000
```

Start the frontend development server (Terminal 2):
```bash
cd FRONTEND
npm run dev
# Runs on http://localhost:5173
```

## AI Pipeline Details
AI code loads when enabled and processes the local camera in a browser worker where supported, with a main-thread/CPU fallback. The model uses two-hand and pose-relative features over 30 samples at 25 Hz. Confident predictions use a two-of-three vote and duplicate cooldown before Socket.IO text delivery. Recognition does not add video uploads; ordinary meeting video still travels through WebRTC. Read [AI performance diagnostics](FRONTEND/AI_PERFORMANCE.md) and the [training/scaling plan](ML_PIPELINE/TRAINING_AND_SCALING_PLAN.md) for limitations and evaluation.

## Deployment Notes
Run `npm run build` then `npm start` from the repository root to serve the built frontend, API and Socket.IO through Express. Production uses one persistent HTTPS service and same-origin URLs. `render.yaml` defines the build/start/readiness configuration; [DEPLOYMENT.md](DEPLOYMENT.md) covers secrets, asset verification, proxy settings and rollout checks. No public deployment is implied by this configuration.

## Author
Developed by Avinav Kumar.
