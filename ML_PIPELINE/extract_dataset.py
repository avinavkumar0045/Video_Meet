import os
import json
import math
import cv2
import mediapipe as mp

# Base paths
DATASET_BASE = "ML_PIPELINE/dataset_cache/datasets/risangbaskoro/wlasl-processed/versions/5"
JSON_PATH = os.path.join(DATASET_BASE, "WLASL_v0.3.json")
VIDEOS_DIR = os.path.join(DATASET_BASE, "videos")
OUTPUT_FILE = "ML_PIPELINE/gesture_dataset.json"

# Sequence parameters (30 frames ~= 1.0-1.2s)
SEQUENCE_LENGTH = 30

# Target gestures (25 sign classes)
TARGET_GESTURES = [
    "hello", "goodbye", "thank you", "sorry", "please",
    "yes", "no", "agree", "disagree", "like", "good", "bad",
    "help", "stop", "wait", "fine", "finish", "again", "see", "hear",
    "what", "who", "why", "listen", "understand"
]

# Non-gesture background words for balanced 'idle' negative class
IDLE_SOURCE_WORDS = [
    "chair", "table", "computer", "walk", "clothes", "now", "candy", "book", "drink", "before"
]

# Initialize MediaPipe Hands with DUAL-HAND tracking
mp_hands = mp.solutions.hands
hands = mp_hands.Hands(
    static_image_mode=False,
    max_num_hands=2,
    min_detection_confidence=0.5,
    min_tracking_confidence=0.5
)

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

def extract_two_hands_vector(hand_landmarks_list, handedness_list, mirror=False):
    """
    Produces a 179-element vector matching FRONTEND/src/utils/landmarkPreprocess.js:
    - [0..87]:   Left Hand (88 features)
    - [88..175]: Right Hand (88 features)
    - [176..178]: Normalized (dx, dy, dz) from Left Wrist to Right Wrist
    If mirror=True, flips x -> 1.0 - x and swaps Left <-> Right handedness for augmentation.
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

    return left_features + right_features + rel_vec

def sample_or_pad_sequence(frames, target_len=SEQUENCE_LENGTH):
    if len(frames) == 0:
        return None
    if len(frames) >= target_len:
        return frames[:target_len]
    padded = list(frames)
    while len(padded) < target_len:
        padded.append(frames[-1])
    return padded

def build_sequences_from_frames(frames, label):
    seqs = []
    n = len(frames)
    if n < 8:
        return seqs
    if n <= SEQUENCE_LENGTH:
        seqs.append({"label": label, "sequence": sample_or_pad_sequence(frames, SEQUENCE_LENGTH)})
    else:
        # Adaptive stride: shorter clips use tighter stride so minority classes stay balanced
        stride = 3 if n <= 45 else 6
        for start_idx in range(0, n - SEQUENCE_LENGTH + 1, stride):
            seqs.append({
                "label": label,
                "sequence": frames[start_idx : start_idx + SEQUENCE_LENGTH]
            })
    return seqs

def extract_wlasl_dual_hand_dataset():
    if not os.path.exists(JSON_PATH):
        print(f"Error: Could not find WLASL json metadata at {JSON_PATH}")
        return

    print("Loading WLASL metadata...")
    with open(JSON_PATH, "r") as f:
        wlasl_data = json.load(f)

    target_set = set(TARGET_GESTURES)
    idle_set = set(IDLE_SOURCE_WORDS)

    video_map = {}
    for entry in wlasl_data:
        gloss = entry["gloss"].lower()
        if gloss in target_set:
            for instance in entry["instances"]:
                video_map[instance["video_id"]] = (gloss, instance.get("frame_start", 1), instance.get("frame_end", -1))
        elif gloss in idle_set:
            # Sample up to 6 clips per idle word so idle class is well-represented (~35-45 sequences)
            for instance in entry["instances"][:6]:
                video_map[instance["video_id"]] = ("idle", instance.get("frame_start", 1), instance.get("frame_end", -1))

    print(f"Extracting DUAL-HAND 30-frame sequences (179 features/frame + mirror aug) across {len(video_map)} clips...")

    dataset = []
    processed_count = 0

    for video_id, (label, f_start, f_end) in video_map.items():
        video_path = os.path.join(VIDEOS_DIR, f"{video_id}.mp4")
        if not os.path.exists(video_path):
            continue

        cap = cv2.VideoCapture(video_path)
        frame_idx = 0
        orig_frames = []
        mirrored_frames = []

        while cap.isOpened():
            ret, frame = cap.read()
            if not ret:
                break

            frame_idx += 1
            if f_start > 1 and frame_idx < f_start:
                continue
            if f_end > 0 and frame_idx > f_end:
                break

            frame_rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            results = hands.process(frame_rgb)

            if results.multi_hand_landmarks:
                vec_orig = extract_two_hands_vector(results.multi_hand_landmarks, results.multi_handedness, mirror=False)
                vec_mirr = extract_two_hands_vector(results.multi_hand_landmarks, results.multi_handedness, mirror=True)
                orig_frames.append(vec_orig)
                mirrored_frames.append(vec_mirr)

        cap.release()
        processed_count += 1
        std_label = label.replace(" ", "_")

        dataset.extend(build_sequences_from_frames(orig_frames, std_label))
        dataset.extend(build_sequences_from_frames(mirrored_frames, std_label))

        if processed_count % 30 == 0 or processed_count == len(video_map):
            print(f"Progress: [{processed_count}/{len(video_map)} videos] -> Extracted {len(dataset)} dual-hand (30, 179) sequences...")

    print(f"\nExtraction Finished! Total dual-hand (30, 179) sequences extracted: {len(dataset)}")

    with open(OUTPUT_FILE, "w") as f:
        json.dump(dataset, f)

    print(f"Dual-hand spatiotemporal dataset saved to: {OUTPUT_FILE}")

if __name__ == "__main__":
    extract_wlasl_dual_hand_dataset()
