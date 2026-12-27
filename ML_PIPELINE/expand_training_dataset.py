"""Extend only the training partition with independent negative and webcam clips."""

import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np

from dataset_splits import DATASET_PATH, DIVERSE_DATASET_PATH, partition_sequences, summarize_partition
from extract_dataset import (JSON_PATH, VIDEOS_DIR, TARGET_GESTURES,
                             extract_two_hands_vector, SEQUENCE_LENGTH)
from model_contract import INPUT_SHAPE, PREPROCESSING_VERSION

SAMPLE_RATE_HZ = 25
NEGATIVE_GLOSSES = (
    "chair", "table", "computer", "walk", "clothes", "now", "candy", "book", "drink",
    "water", "food", "eat", "read", "write", "phone", "money", "school", "house",
    "family", "mother", "father", "music", "blue", "red", "coffee", "sleep", "play", "run",
)
LABELS = ["idle"] + [label.replace(" ", "_") for label in TARGET_GESTURES]


def select_negative_clips(metadata, manifest, limit):
    """Keep all existing assignments fixed; assign new negative signers only to training."""
    existing = {clip["video_id"] for clip in manifest["sourceClips"]}
    held_out = {clip["signer_id"] for clip in manifest["sourceClips"] if clip["split"] != "train"}
    base_signers = {clip["signer_id"] for clip in manifest["sourceClips"]}
    candidates = {}

    for entry in metadata:
        gloss = entry["gloss"].lower()
        if gloss not in NEGATIVE_GLOSSES or gloss.replace(" ", "_") in LABELS:
            continue
        candidates[gloss] = [
            instance for instance in entry["instances"]
            if instance["video_id"] not in existing
            and instance.get("signer_id") is not None
            and instance["signer_id"] not in held_out
            and (Path(VIDEOS_DIR) / f"{instance['video_id']}.mp4").is_file()
        ]

    selected = []
    selected_ids = set()
    signer_counts = Counter()
    # Round robin across glosses, giving underrepresented and new signers priority.
    while len(selected) < limit:
        added = False
        for gloss in NEGATIVE_GLOSSES:
            options = [
                instance for instance in candidates.get(gloss, [])
                if instance["video_id"] not in selected_ids
                and signer_counts[instance["signer_id"]] < 4
            ]
            if not options:
                continue
            instance = min(options, key=lambda item: (
                signer_counts[item["signer_id"]],
                item["signer_id"] in base_signers,
                item["video_id"],
            ))
            signer = instance["signer_id"]
            selected_ids.add(instance["video_id"])
            signer_counts[signer] += 1
            selected.append({
                "video_id": instance["video_id"],
                "signer_id": signer,
                "wlasl_split": instance["split"],
                "split": "train",
                "source_gloss": gloss,
                "label": "idle",
                "negative_kind": "out_of_vocabulary",
                "frame_start": instance.get("frame_start", 1),
                "frame_end": instance.get("frame_end", -1),
                "source_fps": instance.get("fps", SAMPLE_RATE_HZ),
                "source": "wlasl",
            })
            added = True
            if len(selected) == limit:
                break
        if not added:
            break
    return selected


def resample_indices(frame_count, source_fps, target_fps=SAMPLE_RATE_HZ):
    """Choose nearest source frames on a fixed-rate timeline; never invent landmarks."""
    if frame_count <= 0 or not np.isfinite(source_fps) or source_fps <= 0:
        return np.array([], dtype=np.int32)
    duration = (frame_count - 1) / source_fps
    times = np.arange(int(np.floor(duration * target_fps + 1e-8)) + 1) / target_fps
    return np.minimum(np.rint(times * source_fps).astype(np.int32), frame_count - 1)


def negative_sequences(frames, clip, augmentation):
    if len(frames) < 8:
        return []
    if len(frames) <= SEQUENCE_LENGTH:
        starts = [0]
    else:
        starts = range(0, len(frames) - SEQUENCE_LENGTH + 1, 15)
    output = []
    for start in starts:
        window = frames[start:start + SEQUENCE_LENGTH]
        window = window + [window[-1]] * (SEQUENCE_LENGTH - len(window))
        output.append({
            **clip,
            "sample_rate_hz": SAMPLE_RATE_HZ,
            "window_start": start,
            "augmentation": augmentation,
            "detected_frames": sum(any(frame) for frame in window),
            "sequence": window,
        })
    return output


def extract_negative_clip(clip, hands, pose):
    import cv2

    """Retain undetected frames as zero vectors in out-of-vocabulary clips."""
    hands.reset()
    pose.reset()
    cap = cv2.VideoCapture(str(Path(VIDEOS_DIR) / f"{clip['video_id']}.mp4"))
    fps = cap.get(cv2.CAP_PROP_FPS) or clip["source_fps"]
    frame_count = 0
    originals, mirrors = [], []
    try:
        while cap.isOpened():
            ok, frame = cap.read()
            if not ok:
                break
            frame_count += 1
            if frame_count < clip["frame_start"]:
                continue
            if clip["frame_end"] > 0 and frame_count > clip["frame_end"]:
                break
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            hand_result = hands.process(rgb)
            if hand_result.multi_hand_landmarks:
                pose_result = pose.process(rgb)
                landmarks = pose_result.pose_landmarks.landmark if pose_result.pose_landmarks else None
                originals.append(extract_two_hands_vector(
                    hand_result.multi_hand_landmarks, hand_result.multi_handedness, landmarks,
                ))
                mirrors.append(extract_two_hands_vector(
                    hand_result.multi_hand_landmarks, hand_result.multi_handedness, landmarks, mirror=True,
                ))
            else:
                originals.append([0.0] * INPUT_SHAPE[1])
                mirrors.append([0.0] * INPUT_SHAPE[1])
    finally:
        cap.release()

    indices = resample_indices(len(originals), fps)
    original_frames = [originals[index] for index in indices]
    mirror_frames = [mirrors[index] for index in indices]
    # Do not duplicate all-zero recordings or clips with no useful detected hand signal.
    if sum(any(frame) for frame in original_frames) < 8:
        return []
    return negative_sequences(original_frames, clip, "original") + negative_sequences(mirror_frames, clip, "mirror")


def load_webcam_training_records(paths, existing_records):
    existing_ids = {record["video_id"] for record in existing_records}
    held_out = {record["signer_id"] for record in existing_records if record["split"] != "train"}
    records = []
    for path in paths:
        with path.open(encoding="utf-8") as f:
            incoming = json.load(f)
        for record in incoming:
            if (record.get("source") != "webcam" or record.get("consent") is not True
                    or record.get("split") != "train" or record.get("augmentation") != "original"
                    or record.get("preprocessing_version") != PREPROCESSING_VERSION
                    or record.get("sample_rate_hz") != SAMPLE_RATE_HZ):
                raise ValueError(f"Invalid or unconsented webcam training record in {path.name}.")
            signer = record.get("signer_id")
            video = record.get("video_id")
            if (not isinstance(signer, str) or not signer.startswith("webcam:")
                    or signer in held_out or not video or video in existing_ids):
                raise ValueError(f"Duplicate or invalid webcam lineage in {path.name}.")
            features = np.asarray(record["sequence"], dtype=np.float32)
            if record.get("label") not in LABELS or features.shape != INPUT_SHAPE or not np.isfinite(features).all():
                raise ValueError(f"Invalid webcam feature sequence in {path.name}.")
            records.append(record)
            existing_ids.add(video)
    return records


def expand_dataset(limit, webcam_paths):
    import mediapipe as mp

    with DATASET_PATH.open("rb") as f:
        baseline_digest = hashlib.file_digest(f, "sha256").hexdigest()
        f.seek(0)
        baseline = json.load(f)
    baseline_partitions = partition_sequences(baseline, LABELS)
    with (DATASET_PATH.parent / "split_manifest.json").open(encoding="utf-8") as f:
        manifest = json.load(f)
    with open(JSON_PATH, encoding="utf-8") as f:
        clips = select_negative_clips(json.load(f), manifest, limit)

    added = []
    skipped = []
    if clips:
        print(f"Extracting {len(clips)} additional training-only negative clips...", flush=True)
        with mp.solutions.hands.Hands(
            static_image_mode=False, max_num_hands=2,
            min_detection_confidence=0.5, min_tracking_confidence=0.5,
        ) as hands, mp.solutions.pose.Pose(
            static_image_mode=False, model_complexity=0,
            min_detection_confidence=0.5, min_tracking_confidence=0.5,
        ) as pose:
            for index, clip in enumerate(clips, 1):
                sequences = extract_negative_clip(clip, hands, pose)
                added.extend(sequences)
                if not sequences:
                    skipped.append(clip["video_id"])
                if index % 5 == 0 or index == len(clips):
                    print(f"{index}/{len(clips)} negative clips, {len(added)} sequences", flush=True)

    webcam_records = load_webcam_training_records(webcam_paths, baseline + added)
    combined = baseline + added + webcam_records
    partitions = partition_sequences(combined, LABELS)
    for split in ("validation", "test"):
        if partitions[split] != baseline_partitions[split]:
            raise ValueError(f"Baseline {split} partition changed unexpectedly.")

    DIVERSE_DATASET_PATH.parent.mkdir(parents=True, exist_ok=True)
    temporary = DIVERSE_DATASET_PATH.with_suffix(".json.tmp")
    with temporary.open("w", encoding="utf-8") as f:
        json.dump(combined, f, separators=(",", ":"), allow_nan=False)
    temporary.replace(DIVERSE_DATASET_PATH)
    expansion = {
        "baselineDatasetSha256": baseline_digest,
        "preprocessingVersion": PREPROCESSING_VERSION,
        "sampleRateHz": SAMPLE_RATE_HZ,
        "additionalNegativeClips": clips,
        "skippedVideos": skipped,
        "addedNegativeSequences": len(added),
        "addedWebcamSequences": len(webcam_records),
        "partitions": {split: summarize_partition(rows, LABELS) for split, rows in partitions.items()},
    }
    with (DIVERSE_DATASET_PATH.parent / "expansion_manifest.json").open("w", encoding="utf-8") as f:
        json.dump(expansion, f, indent=2)
    print(f"Expanded dataset: {len(combined)} sequences; held-out partitions preserved.")
    print(DIVERSE_DATASET_PATH)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Expand only the existing signer-disjoint training data.")
    parser.add_argument("--negative-clips", type=int, default=36)
    parser.add_argument("--webcam-training", type=Path, action="append", default=[])
    arguments = parser.parse_args()
    if arguments.negative_clips < 0:
        parser.error("--negative-clips must be non-negative")
    expand_dataset(arguments.negative_clips, arguments.webcam_training)
