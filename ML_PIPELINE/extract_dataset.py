import os
import json
import math

from dataset_splits import (
    DATASET_PATH, PIPELINE_DIR, SPLITS, SPLIT_SEED, assign_signer_splits, summarize_partition,
)

# Base paths
DATASET_BASE = PIPELINE_DIR / "dataset_cache/datasets/risangbaskoro/wlasl-processed/versions/5"
JSON_PATH = os.path.join(DATASET_BASE, "WLASL_v0.3.json")
VIDEOS_DIR = os.path.join(DATASET_BASE, "videos")
OUTPUT_FILE = DATASET_PATH

# Sequence parameters (30 frames ~= 1.0-1.2s)
SEQUENCE_LENGTH = 30

# Target gestures (55 conversational & sentence-building sign classes)
TARGET_GESTURES = [
    "hello", "goodbye", "thank you", "sorry", "please",
    "yes", "no", "agree", "disagree", "like", "good", "bad",
    "help", "stop", "wait", "fine", "finish", "again", "see", "hear",
    "what", "who", "why", "listen", "understand",
    "i", "you", "we", "they", "name", "friend",
    "want", "need", "know", "think", "learn", "work", "talk", "ask", "tell",
    "meet", "go", "come", "give",
    "today", "tomorrow", "later", "before", "after", "more",
    "where", "when", "how", "can", "not"
]

# Non-gesture background words for balanced 'idle' negative class
IDLE_SOURCE_WORDS = [
    "chair", "table", "computer", "walk", "clothes", "now", "candy", "book", "drink"
]

def dist3d(p1, p2):
    return math.sqrt((p1['x'] - p2['x'])**2 + (p1['y'] - p2['y'])**2 + (p1['z'] - p2['z'])**2)

def angle3d(p1, p2, p3):
    v1 = {'x': p1['x'] - p2['x'], 'y': p1['y'] - p2['y'], 'z': p1['z'] - p2['z']}
    v2 = {'x': p3['x'] - p2['x'], 'y': p3['y'] - p2['y'], 'z': p3['z'] - p2['z']}
    dot = v1['x']*v2['x'] + v1['y']*v2['y'] + v1['z']*v2['z']
    mag1 = math.sqrt(v1['x']**2 + v1['y']**2 + v1['z']**2)
    mag2 = math.sqrt(v2['x']**2 + v2['y']**2 + v2['z']**2)
    if mag1 == 0 or mag2 == 0:
        return 0.0
    cos_angle = max(-1.0, min(1.0, dot / (mag1 * mag2)))
    return math.acos(cos_angle) / math.pi

def preprocess_single_hand(landmarks_dicts):
    """Extracts 88 geometric features from a list of 21 {x, y, z} dicts."""
    wrist = landmarks_dicts[0]
    normalized = [
        {'x': lm['x'] - wrist['x'], 'y': lm['y'] - wrist['y'], 'z': lm['z'] - wrist['z']}
        for lm in landmarks_dicts
    ]

    max_val = 0.0
    for lm in normalized:
        max_val = max(max_val, abs(lm['x']), abs(lm['y']), abs(lm['z']))
    if max_val == 0.0:
        max_val = 1.0

    features = []
    for lm in normalized:
        features.append(lm['x'] / max_val)
        features.append(lm['y'] / max_val)
        features.append(lm['z'] / max_val)

    # 15 Joint Angles
    features.append(angle3d(normalized[1], normalized[2], normalized[3]))
    features.append(angle3d(normalized[2], normalized[3], normalized[4]))
    features.append(angle3d(normalized[0], normalized[1], normalized[2]))

    features.append(angle3d(normalized[0], normalized[5], normalized[6]))
    features.append(angle3d(normalized[5], normalized[6], normalized[7]))
    features.append(angle3d(normalized[6], normalized[7], normalized[8]))

    features.append(angle3d(normalized[0], normalized[9], normalized[10]))
    features.append(angle3d(normalized[9], normalized[10], normalized[11]))
    features.append(angle3d(normalized[10], normalized[11], normalized[12]))

    features.append(angle3d(normalized[0], normalized[13], normalized[14]))
    features.append(angle3d(normalized[13], normalized[14], normalized[15]))
    features.append(angle3d(normalized[14], normalized[15], normalized[16]))

    features.append(angle3d(normalized[0], normalized[17], normalized[18]))
    features.append(angle3d(normalized[17], normalized[18], normalized[19]))
    features.append(angle3d(normalized[18], normalized[19], normalized[20]))

    # 10 Inter-Fingertip Distances
    fingertips = [4, 8, 12, 16, 20]
    palm_scale = dist3d(normalized[0], normalized[9]) or 1.0
    for i in range(len(fingertips)):
        for j in range(i + 1, len(fingertips)):
            d = dist3d(normalized[fingertips[i]], normalized[fingertips[j]]) / palm_scale
            features.append(min(d, 3.0) / 3.0)

    return features

def extract_two_hands_vector(hand_landmarks_list, handedness_list, pose_landmarks=None, mirror=False):
    """
    Produces a 191-element vector matching FRONTEND/src/utils/landmarkPreprocess.js:
    - [0..87]:    Left Hand (88 features)
    - [88..175]:  Right Hand (88 features)
    - [176..178]: Normalized (dx, dy, dz) from Left Wrist to Right Wrist
    - [179..190]: 12 Hand-to-Face/Ear/Mouth spatial vectors
    """
    left_hand = None
    right_hand = None

    for i, hand_lms in enumerate(hand_landmarks_list):
        lms = [
            {'x': (1.0 - lm.x) if mirror else lm.x, 'y': lm.y, 'z': lm.z}
            for lm in hand_lms.landmark
        ]
        label = "Right"
        if handedness_list and i < len(handedness_list):
            label = handedness_list[i].classification[0].label
        if mirror:
            label = "Right" if label == "Left" else "Left"

        if label == "Left" and left_hand is None:
            left_hand = lms
        elif label == "Right" and right_hand is None:
            right_hand = lms
        elif left_hand is None:
            left_hand = lms
        elif right_hand is None:
            right_hand = lms

    left_features = preprocess_single_hand(left_hand) if left_hand else [0.0] * 88
    right_features = preprocess_single_hand(right_hand) if right_hand else [0.0] * 88

    rel_vec = [0.0, 0.0, 0.0]
    if left_hand and right_hand:
        l_wrist = left_hand[0]
        r_wrist = right_hand[0]
        l_palm = dist3d(left_hand[0], left_hand[9])
        r_palm = dist3d(right_hand[0], right_hand[9])
        avg_palm = (l_palm + r_palm) / 2.0 or 1.0

        def clamp_norm(val):
            return max(-1.0, min(1.0, val / (avg_palm * 6.0)))

        rel_vec = [
            clamp_norm(r_wrist['x'] - l_wrist['x']),
            clamp_norm(r_wrist['y'] - l_wrist['y']),
            clamp_norm(r_wrist['z'] - l_wrist['z'])
        ]

    face_spatial = [0.0] * 12
    if pose_landmarks and len(pose_landmarks) >= 13:
        def px(idx):
            return (1.0 - pose_landmarks[idx].x) if mirror else pose_landmarks[idx].x

        nose_x, nose_y = px(0), pose_landmarks[0].y
        # Swap left/right ear & shoulder indices when mirrored
        l_ear_idx, r_ear_idx = (8, 7) if mirror else (7, 8)
        l_sh_idx, r_sh_idx = (12, 11) if mirror else (11, 12)

        l_ear_x, l_ear_y = px(l_ear_idx), pose_landmarks[l_ear_idx].y
        r_ear_x, r_ear_y = px(r_ear_idx), pose_landmarks[r_ear_idx].y
        mouth_x = (px(9) + px(10)) / 2.0
        mouth_y = (pose_landmarks[9].y + pose_landmarks[10].y) / 2.0

        sh_span = math.hypot(px(l_sh_idx) - px(r_sh_idx), pose_landmarks[l_sh_idx].y - pose_landmarks[r_sh_idx].y)
        ear_span = math.hypot(l_ear_x - r_ear_x, l_ear_y - r_ear_y)
        scale_ref = sh_span if sh_span > 0.05 else (ear_span * 2.2 or 1.0)

        def norm_anchor(val):
            return max(-1.0, min(1.0, val / scale_ref))

        if left_hand:
            lw = left_hand[0]
            face_spatial[0] = norm_anchor(lw['x'] - mouth_x)
            face_spatial[1] = norm_anchor(lw['y'] - mouth_y)
            face_spatial[2] = norm_anchor(lw['x'] - l_ear_x)
            face_spatial[3] = norm_anchor(lw['y'] - l_ear_y)
            face_spatial[4] = norm_anchor(lw['x'] - nose_x)
            face_spatial[5] = norm_anchor(lw['y'] - nose_y)
        if right_hand:
            rw = right_hand[0]
            face_spatial[6] = norm_anchor(rw['x'] - mouth_x)
            face_spatial[7] = norm_anchor(rw['y'] - mouth_y)
            face_spatial[8] = norm_anchor(rw['x'] - r_ear_x)
            face_spatial[9] = norm_anchor(rw['y'] - r_ear_y)
            face_spatial[10] = norm_anchor(rw['x'] - nose_x)
            face_spatial[11] = norm_anchor(rw['y'] - nose_y)

    return left_features + right_features + rel_vec + face_spatial

def sample_or_pad_sequence(frames, target_len=SEQUENCE_LENGTH):
    if len(frames) == 0:
        return None
    if len(frames) >= target_len:
        return frames[:target_len]
    padded = list(frames)
    while len(padded) < target_len:
        padded.append(frames[-1])
    return padded

def build_sequences_from_frames(frames, clip, augmentation):
    if len(frames) < 8:
        return []
    if len(frames) <= SEQUENCE_LENGTH:
        starts = [0]
    else:
        # Overlapping windows and mirrored samples are reserved for training.
        stride = (3 if len(frames) <= 45 else 6) if clip["split"] == "train" else SEQUENCE_LENGTH
        starts = range(0, len(frames) - SEQUENCE_LENGTH + 1, stride)

    return [
        {
            **clip,
            "augmentation": augmentation,
            "window_start": start,
            "sequence": sample_or_pad_sequence(frames[start:start + SEQUENCE_LENGTH]),
        }
        for start in starts
    ]


def collect_source_clips(wlasl_data):
    """Collect available clips and preserve their original benchmark metadata."""
    target_set = set(TARGET_GESTURES)
    idle_set = set(IDLE_SOURCE_WORDS)
    clips = {}

    for entry in wlasl_data:
        gloss = entry["gloss"].lower()
        if gloss not in target_set and gloss not in idle_set:
            continue
        is_idle = gloss in idle_set
        instances = entry["instances"][:6] if is_idle else entry["instances"]
        for instance in instances:
            video_id = instance["video_id"]
            if not os.path.isfile(os.path.join(VIDEOS_DIR, f"{video_id}.mp4")):
                continue
            if instance.get("signer_id") is None:
                continue
            clip = {
                "video_id": video_id,
                "signer_id": instance["signer_id"],
                "wlasl_split": instance["split"],
                "source_gloss": gloss,
                "label": "idle" if is_idle else gloss.replace(" ", "_"),
                "frame_start": instance.get("frame_start", 1),
                "frame_end": instance.get("frame_end", -1),
            }
            if video_id in clips and clips[video_id] != clip:
                raise ValueError(f"Conflicting WLASL metadata for video {video_id}.")
            clips[video_id] = clip

    assignments = assign_signer_splits(list(clips.values()))
    return [
        {**clip, "split": assignments[clip["signer_id"]]}
        for clip in clips.values()
    ]


def extract_clip_sequences(clip, hands, pose):
    import cv2

    video_path = os.path.join(VIDEOS_DIR, f"{clip['video_id']}.mp4")
    # Independent tracker state prevents information carrying across source clips.
    hands.reset()
    pose.reset()
    cap = cv2.VideoCapture(video_path)
    frame_idx = 0
    original_frames = []
    mirrored_frames = []
    augment = clip["split"] == "train"

    try:
        while cap.isOpened():
            ret, frame = cap.read()
            if not ret:
                break

            frame_idx += 1
            if frame_idx < clip["frame_start"]:
                continue
            if clip["frame_end"] > 0 and frame_idx > clip["frame_end"]:
                break

            frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            results = hands.process(frame_rgb)
            pose_res = pose.process(frame_rgb)
            pose_lms = pose_res.pose_landmarks.landmark if pose_res.pose_landmarks else None

            if results.multi_hand_landmarks:
                original_frames.append(extract_two_hands_vector(
                    results.multi_hand_landmarks, results.multi_handedness, pose_lms,
                ))
                if augment:
                    mirrored_frames.append(extract_two_hands_vector(
                        results.multi_hand_landmarks, results.multi_handedness, pose_lms, mirror=True,
                    ))
    finally:
        cap.release()

    return (
        build_sequences_from_frames(original_frames, clip, "original")
        + build_sequences_from_frames(mirrored_frames, clip, "mirror")
    )


def extract_wlasl_dual_hand_dataset():
    import mediapipe as mp

    with open(JSON_PATH, encoding="utf-8") as f:
        clips = collect_source_clips(json.load(f))

    print(f"Extracting 30 x 191 sequences from {len(clips)} signer-partitioned clips...", flush=True)
    dataset = []
    skipped_videos = []
    with mp.solutions.hands.Hands(
        static_image_mode=False, max_num_hands=2,
        min_detection_confidence=0.5, min_tracking_confidence=0.5,
    ) as hands, mp.solutions.pose.Pose(
        static_image_mode=False, model_complexity=0,
        min_detection_confidence=0.5, min_tracking_confidence=0.5,
    ) as pose:
        for index, clip in enumerate(clips, 1):
            sequences = extract_clip_sequences(clip, hands, pose)
            dataset.extend(sequences)
            if not sequences:
                skipped_videos.append(clip["video_id"])
            if index % 30 == 0 or index == len(clips):
                print(f"Progress: {index}/{len(clips)} clips, {len(dataset)} sequences", flush=True)

    labels = ["idle"] + [label.replace(" ", "_") for label in TARGET_GESTURES]
    manifest = {
        "seed": SPLIT_SEED,
        "method": "signer_disjoint",
        "sourceClips": clips,
        "skippedVideos": skipped_videos,
        "partitions": {
            split: summarize_partition([row for row in dataset if row["split"] == split], labels)
            for split in SPLITS
        },
    }
    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary_file = OUTPUT_FILE.with_suffix(".json.tmp")
    with temporary_file.open("w", encoding="utf-8") as f:
        json.dump(dataset, f, separators=(",", ":"))
    temporary_file.replace(OUTPUT_FILE)
    with (OUTPUT_FILE.parent / "split_manifest.json").open("w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    for split, summary in manifest["partitions"].items():
        print(f"{split}: {summary['sequences']} sequences, {summary['videos']} videos, "
              f"{summary['signers']} signers; missing classes: {summary['missingClasses']}")
    print(f"Signer-independent dataset saved to {OUTPUT_FILE}")


if __name__ == "__main__":
    extract_wlasl_dual_hand_dataset()
