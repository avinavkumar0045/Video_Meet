ASL training and meeting scaling plan — 2026-12-26

Implementation update: recommendations 6 and 7 have now been supplied and implemented in the working tree. See `../DEPLOYMENT.md` and `../FRONTEND/AI_PERFORMANCE.md` for single-service packaging and worker inference. The findings and proposals below describe the pre-change baseline; model training, SFU migration, facial-expression features and 25-member support remain proposals.

This is a proposed implementation and evaluation plan, grounded in the current source and saved evaluation report. No model was trained, exported or promoted while preparing it. No SFU, facial-expression recognizer or 25-person meeting support has been implemented by this document. A best-performing model must be selected through experiments; the recommended starting point is a small multi-stream temporal model running on the signer's own device.

**Verified starting point**

| Area | Current implementation and evidence | Implication |
| --- | --- | --- |
| Recognition | `train_model.py`: Conv1D → Conv1D → reset-before GRU → classifier; 55 signs plus idle | Isolated sign classification, not continuous ASL translation |
| Features | `../FRONTEND/src/utils/landmarkPreprocess.js`: 176 hand features, 3 inter-wrist features, 12 wrist-to-mouth/ear/nose features | Face-relative hand location exists; facial expression, elbow motion and torso motion are not explicit inputs |
| Timing | `../FRONTEND/src/utils/temporalSampler.js`: 30 samples at 25 Hz | Approximately 1.2 seconds of context; limited coverage of longer signs |
| Remaining extraction mismatch | `extract_dataset.py`, `extract_clip_sequences`: only detected-hand frames appended, without source-FPS resampling | Original positive sequences can compress time; newer negatives and live samples use a different timing treatment |
| Tracking implementation | `extract_dataset.py` uses Python MediaPipe Solutions; `../FRONTEND/src/utils/signRecognizer.js` uses Tasks Vision | Numerical classifier export parity does not establish end-to-end video/landmark parity |
| Evaluation | `best_model_checkpoint/signer_independent/diverse_training/evaluation_report.json` | Test video accuracy 51.5625%, macro F1 0.45250; validation video accuracy 63.0435%, macro F1 0.58206 |
| Negative evaluation | Same report: idle recall 0.5, precision 0.14286, only 2 test videos | Insufficient evidence for live false-emission reliability |
| Independent camera evaluation | Same report: webcam `not_provided` | User-reported HELLO/LISTEN and PLEASE/LIKE confusion is valuable feedback, not a quantified benchmark |
| Model payload | `../FRONTEND/public/model/model.weights.bin`: 440,160 bytes | Tracking and video workloads must be profiled; classifier file size alone is not evidence of runtime cost |
| Meeting topology | `../FRONTEND/src/utils/peerConnections.js`: one peer per remote member, Google STUN only | Media upload and connections grow with room size; no configured TURN fallback |
| Room capacity/state | `../BACKEND/src/controllers/roomRegistry.js`: maximum 16 members, in-process maps | 25-member rooms are currently rejected; restarting or distributing backend processes needs explicit state handling |
| Caption delivery | `../FRONTEND/src/pages/videoMeet.jsx`: local recognition emits `[AI Sign]` chat strings through `useMeetingSession.js` | Inference is already local, but captions lack structured segment IDs, model versions and correction semantics |

**Data preparation and independent evaluation**

The official [ASL Citizen description](https://www.microsoft.com/en-us/research/project/asl-citizen/dataset-description/) reports 83,399 videos, 2,731 signs and 52 signers, with signer-independent train/validation/test partitions. Treat actual downloaded manifests as authoritative. Preserve those partitions. Its [license](https://www.microsoft.com/en-us/research/project/asl-citizen/dataset-license/) restricts use to noncommercial, non-revenue-generating research; production commercialization needs appropriate rights. Download size is not evidence of usable coverage for our exact signs.

1. Finish the archive in `dataset_cache/ASL_Citizen/`, check curl completion and ZIP integrity, then inspect manifests before extraction. A partial ZIP is not ready for training. Keep the original archive, manifests, provenance and license; never silently overwrite the WLASL cache.
2. Build an explicit gloss mapping reviewed by an ASL-fluent reviewer. English spellings and synonyms are not reliable sign IDs. Preserve variants and ambiguous mappings; report unsupported classes instead of mapping them to idle. Namespace signer and clip IDs by dataset and audit duplicate videos and potentially shared signers across datasets. Namespacing alone does not prove identity independence.
3. Freeze the current model, thresholds and preprocessing; evaluate it on the mapped ASL Citizen test subset before adaptation. Use the official training and validation partitions for subsequent fitting and tuning, leaving the test subset held out. Report mapped-class coverage, sample and signer counts, exclusions and each dataset's metrics separately.
4. Build a new versioned feature cache directly from source clips using timestamps, consistent orientation, the same tracking models/settings, fixed-rate resampling, missing-observation masks and per-stream freshness. Retain original signer/clip split assignments; regenerate features for every split without tuning on test outcomes. Keep the existing benchmark cache intact and label the new representation separately.
5. Add consented webcam sessions with actual meeting framing, lighting, device quality, dominant hands, signing speeds, occlusion and natural non-signing movement. Recruit independent test signers/sessions, including ASL-fluent signers. Avoid promising generalization to demographic or device groups that are sparsely represented.
6. Store variable-length numeric feature sequences in chunked NumPy or TFRecord shards with a small JSON manifest. Stream batches rather than loading all overlapping windows as JSON. For illustration, 83,399 clips × 100 frames × 300 float32 features is about 10 GB before masks and metadata; actual frame counts/features must be measured. Cache extraction once and reuse it across experiments.

**Feature representation: hands, body and face**

Yes, include upper-body motion and facial cues in the candidate design. ASL uses nonmanual markers such as eyebrow movement, head movement, mouthing and body positioning to affect meaning and grammar; see [ASL University's explanation](https://www.lifeprint.com/asl101/pages-layout/nonmanualmarkers.htm). These are linguistic signals, not a request to infer a person's emotional state or identity.

| Stream | Proposed inputs | Safeguards |
| --- | --- | --- |
| Left and right hands | 21 landmarks per hand, local hand shape, palm orientation, body-relative wrist location and velocity | Keep both local shape and global movement; wrist centering alone removes useful trajectory information |
| Upper body | Shoulders, elbows, wrists, torso anchors where visible, head position/orientation, velocities | Normalize translation/scale to torso anchors while preserving meaningful head/body motion; mask unreliable anchors |
| Face | Selected brow/eye/mouth geometry, head pose; compare compact expression coefficients as an alternative | Do not assume generic blendshapes fully encode ASL mouth grammar; test occlusion, glasses and low light |
| Reliability | Detection/visibility flags, timestamps and time since last observation for each stream | Distinguish a genuine zero value from a missing measurement; explicitly bound stale observations |

[MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker?tab=Web) supplies face landmarks, expression coefficients and transformation matrices. The existing PoseLandmarker does not supply those expression features. Do not concatenate depth coordinates from independent trackers as though they share a calibrated 3D origin. Start with consistent normalized image coordinates and separately validated depth/pose features.

Preserve true eyebrow/head/torso motion during normalization. Compare hands-only, hands+body, and hands+body+face on the same splits and seeds. Keep an added stream only if measured recognition gains justify its tracking cost and do not worsen critical failure cases. For face missingness, train stream dropout and an explicitly supported reduced-input mode. Initial sampling experiments: hands/body at 25 Hz, face at 12.5–25 Hz with timestamps and freshness masks; lower rates are candidates, not validated settings.

**Recommended model experiments**

Start with a compact multi-stream temporal convolutional network (TCN). Project each stream separately to a small embedding, apply causal temporal convolution blocks, fuse the embeddings with reliability masks, then predict a sign and activity/boundary state. Compare 30-frame and 50-frame contexts at 25 Hz (approximately 1.2 and 2 seconds). A longer context affects latency and must be measured. Include hand/body velocity features and modest temporal dilation. Use only operators supported by the intended browser runtime, and prove a tiny export works before an expensive training run.

This is a feasibility-first hypothesis, not an assertion that a TCN will beat the GRU. Run the following controlled sequence:

| Experiment | Purpose |
| --- | --- |
| Existing GRU with corrected, consistent extraction | Isolate improvements from data and preprocessing |
| Small TCN with the same features/data | Compare temporal architecture, browser latency and memory |
| TCN with added body inputs | Measure benefit for movement and location |
| TCN with added face inputs | Measure incremental benefit and missing-face robustness |
| Larger offline teacher, then a distilled small student if needed | Investigate additional accuracy only when simpler models plateau |

Multi-stream keypoint modeling has a research basis, including [MSKA-SLR](https://arxiv.org/abs/2405.05672); its reported benchmarks do not establish results for this application or ASL Citizen. A heavier RGB/keypoint teacher is a later option. Distillation cannot convey visual distinctions that are absent from the student's inputs, so check hand crop/landmark failure cases before committing to it.

Use class-and-source-aware sampling/weights, training-only speed variation, realistic landmark noise and stream dropout. Audit horizontal mirroring for semantic validity; do not indiscriminately mirror directional signs. Start with Adam around 1e-3 and batch size 32–64 where memory permits; tune learning rate and regularization on validation only. Select checkpoints by video-level macro F1 with an accuracy constraint rather than window accuracy alone. Add early stopping and a learning-rate schedule, and repeat finalists across three seeds. These are proposed settings, not completed runs.

Use all selected training classes together when expanding, or replay representative old-class training examples during incremental fine-tuning to reduce forgetting. Evaluate old and new classes separately. Replace hardcoded label lists in `train_model.py`, `extract_dataset.py`, `expand_training_dataset.py` and collector code with a versioned vocabulary manifest. Bind label order, feature schema, tracker assets and model release together through `model_contract.py`, `export_weights.js` and `../FRONTEND/src/utils/modelLoader.js`.

Expand from the existing 55 signs to a validated 100–200-sign pilot, then to 500+ only when independent evaluation and device budgets pass. These are rollout stages, not promised accuracy levels. A larger output layer is only part of the cost: similar signs, fewer examples per class and unreliable segmentation are harder problems. Additional sign languages need separate language IDs, vocabulary mappings, data and linguistic review; an ASL vocabulary expansion does not automatically cover another language.

**Continuous signing and trustworthy captions**

ASL Citizen contains isolated signs; it does not by itself train continuous meeting interpretation. Separate three tasks: signing activity/boundary detection, isolated lexical recognition, and eventual continuous recognition/translation. Keep ordinary idle movement, out-of-vocabulary signing and low-quality capture distinct where annotations support it. Do not force every window into a known sign.

Calibrate probabilities and rejection thresholds using validation sessions; use temporal agreement, boundary-aware deduplication and a low-confidence state. Test HELLO/LISTEN and PLEASE/LIKE explicitly. Avoid hiding errors by raising thresholds without reporting reduced coverage/recall. Record false emitted captions per minute, duplicate emissions, missed signs and onset/end-to-caption latency. Test with face-only/head movements too; the current no-hands path suppresses them.

Collect annotated continuous sequences before training segmentation or a CTC-based continuous recognizer; isolated clips are insufficient supervision for natural transitions and sentence grammar. Add a boundary head only once boundary annotations exist. Later use continuous ASL data and ASL-fluent evaluation for translation. Do not silently rewrite uncertain glosses into fluent sentences and present them as faithful speech.

**25-participant meeting architecture**

Retain one recognizer per local consenting signer. A client should not infer all remote videos. Recognition cost then depends on the local device/model, while media traffic and decoding depend on room size. Broadcast compact caption events, not landmarks or extra inference video uploads. Treat device-generated text as untrusted input; attach participant identity server-side.

Move the meeting media transport to an SFU, with [LiveKit](https://docs.livekit.io/reference/internals/livekit-sfu/) as a concrete candidate to evaluate. Use simulcast/adaptive subscriptions, a prominent active or manually pinned signer, and lower-quality or paused offscreen thumbnails. Audio-only speaker detection is insufficient for identifying an active signer. Preserve clear hand/face detail in the pinned view. Use TURN for restrictive networks, authenticated short-lived room-scoped access, TLS and documented network ports. TURN improves connectivity; it does not remove mesh scaling costs.

At 25 participants, the existing mesh would require 24 remote peers per device and 25 × 24 / 2 = 300 peer pairs. Assuming 1 Mb/s per outgoing video, each sender would upload about 24 Mb/s before audio/protocol overhead. An SFU removes the 24 separate destination uploads, but simulcast adds layers and server egress still grows with subscriptions. If all 25 viewers receive all 24 videos at 1 Mb/s, SFU egress is about 600 Mb/s; at four subscribed videos per viewer it is about 100 Mb/s. These are illustrative calculations, not measured capacity or hosting quotes.

Plan modifications to `../FRONTEND/src/hooks/useMeetingSession.js`, `../FRONTEND/src/utils/peerConnections.js`, `../FRONTEND/src/pages/videoMeet.jsx`, backend admission routes and `../BACKEND/src/controllers/roomRegistry.js`. Keep the current camera/screen lifecycle and local AI source separate from the transport. Introduce a transport interface and migrate behind a configurable room mode, then test the SFU path before retiring mesh. Raising `MAX_PARTICIPANTS` alone is insufficient; the peer helper also bounds early signals to 16 remote IDs.

For multiple backend instances, address room admission, invitations, session revocation, retention and shared rate limits explicitly. A Socket.IO Redis adapter alone does not share `RoomRegistry` maps or the in-process session revocation emitter. Use one admission authority/shared atomic capacity checks and coordinate SFU membership, disconnects and cleanup. Distinguish scaling users in one room from scaling the number of concurrent rooms.

Structured caption events should include segment ID, sequence number, language, gloss ID, display text, model version and timing, with bounded size/rate, room membership enforcement and idempotent delivery. Keep captions readable if recognition is off or unsupported. The existing per-socket chat limit is 30 events/10 seconds; define separate validated caption policy before higher-rate output. Bound frontend transcript state as well as backend retention, and obtain consent before optional evaluation uploads.

Move tracking/inference off the UI thread using a worker only after testing available GPU/WASM and frame-transfer support on target browsers. Allow one inference in flight with bounded queues and a latest-frame policy; propagate timestamps and missingness instead of accumulating latency. Workers can protect UI scheduling but do not create extra GPU capacity. Pin compatible tracker/WASM versions and assets; benchmark local inference alongside video decoding and screen share. Supply an explicit unsupported/low-performance state rather than silent inaccurate output.

**Validation and rollout gates**

All thresholds below are initial engineering targets to agree on and measure, not achieved results:

| Gate | Required evidence |
| --- | --- |
| Generalization | Signer-disjoint validation; frozen independent test with per-class support, macro F1, accuracy and signer-bootstrap uncertainty; no test-driven model selection |
| Live reliability | Held-out continuous webcam sessions with false captions/minute, sign recall at the chosen rejection setting, confusion pairs and coverage; propose ≤0.2 false captions/minute as an initial target without sacrificing recall |
| Conversion | Python/browser feature fixtures and model output parity for every release; tests for orientation, missing hands/body/face, timestamps and variable vocabulary |
| Runtime | Profile supported laptop and midrange phone browsers during calls; initial target is p95 end-to-caption latency under 500 ms after the sign ends, with capture context reported separately; no unbounded queues or memory growth during a 30-minute run |
| Meeting capacity | Real or realistic 2/8/16/25-member tests, staged joins and simultaneous joins, pinning, screen share, reconnects and restrictive networks; collect join success/time, RTT, loss, jitter, upload/download, CPU/GPU/memory and SFU egress |
| Release | Compare old/new class metrics and stream ablations; reviewed model card, versioned assets and rollback; pass device and reliability gates before increasing vocabulary or advertised capacity |

Use [LiveKit's load-testing guidance](https://docs.livekit.io/transport/self-hosting/benchmark/) if that SFU is selected, supplemented by real browser/device tests. Synthetic signaling clients alone do not validate media decoding, camera capture or local AI contention. Test several concurrent 25-member rooms after one room is proven; budget regional bandwidth and TURN relay load using measurements.

**Implementation order and scope**

Short term: finish and validate the download; establish the frozen independent baseline; audit gloss mappings; collect camera failures; correct/version extraction; add a reproducible ablation and calibration workflow. Keep current model artifacts until a candidate passes the release gates.

Medium term: train and compare compact GRU/TCN candidates with body/face streams; implement bounded worker inference where supported; add structured captions; integrate and validate SFU/TURN in a development deployment, then validate 25 participants before raising advertised capacity.

Long term: expand vocabulary with old-class regression evaluation, add consented continuous signing data and boundary/CTC experiments, then investigate translation and additional sign languages. Scale shared room/session state and multiple rooms based on measured load. Resolve dataset/model distribution rights before commercial deployment.

The user subsequently supplied recommendation 6 (reproducible single-service production packaging) and recommendation 7 (browser AI performance). Their implementation is documented separately; neither recommendation authorizes claiming an improved trained model or completed SFU migration.

**Background download operation**

The resumed curl process writes `dataset_cache/ASL_Citizen/ASL_Citizen.zip`, with progress in `download.log` and its process ID in `download.pid` in the same ignored folder. It is detached from the terminal; completion is not guaranteed if the machine sleeps, disconnects, reboots or exhausts retries. No automatic extraction or training is attached. Inspect progress without starting a second writer. After the process exits, verify successful completion and ZIP integrity before use; an existing file or PID file alone does not prove success.
