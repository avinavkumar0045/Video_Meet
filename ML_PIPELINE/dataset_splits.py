"""Deterministic, class-aware partitioning of source clips by signer."""

from pathlib import Path

import numpy as np

PIPELINE_DIR = Path(__file__).resolve().parent
DATASET_PATH = PIPELINE_DIR / "dataset_cache" / "signer_independent" / "gesture_dataset.json"
CHECKPOINT_DIR = PIPELINE_DIR / "best_model_checkpoint" / "signer_independent" / "tfjs_compatible"
DIVERSE_DATASET_PATH = PIPELINE_DIR / "dataset_cache" / "signer_independent" / "diverse_training" / "gesture_dataset.json"
DIVERSE_CHECKPOINT_DIR = CHECKPOINT_DIR.parent / "diverse_training"
SPLITS = ("train", "validation", "test")
SPLIT_SEED = 42
SPLIT_FRACTIONS = (0.6, 0.2, 0.2)


def assign_signer_splits(clips):
    """Choose signer groups before windowing, favoring class coverage and balance."""
    signers = sorted({clip["signer_id"] for clip in clips})
    labels = sorted({clip["label"] for clip in clips})
    if len(signers) < 3:
        raise ValueError("At least three distinct signers are required.")

    signer_indices = {signer: index for index, signer in enumerate(signers)}
    label_indices = {label: index for index, label in enumerate(labels)}
    counts = np.zeros((len(signers), len(labels)), dtype=np.int32)
    for clip in clips:
        counts[signer_indices[clip["signer_id"]], label_indices[clip["label"]]] += 1

    held_out_size = max(1, round(len(signers) * SPLIT_FRACTIONS[1]))
    train_size = len(signers) - 2 * held_out_size
    target = np.asarray(SPLIT_FRACTIONS)[:, None]
    totals = counts.sum(axis=0)
    rng = np.random.default_rng(SPLIT_SEED)
    best_score = None
    best_groups = None

    for _ in range(10000):
        order = rng.permutation(len(signers))
        groups = np.split(order, [train_size, train_size + held_out_size])
        split_counts = np.array([counts[group].sum(axis=0) for group in groups])

        # Every class should be learnable; held-out coverage comes next.
        score = (
            int(np.count_nonzero(split_counts[0] == 0)),
            int(np.count_nonzero(split_counts[1:] == 0)),
            float(np.mean((split_counts / totals - target) ** 2)),
        )
        if best_score is None or score < best_score:
            best_score = score
            best_groups = groups

    return {
        signers[index]: split
        for split, group in zip(SPLITS, best_groups)
        for index in group
    }


def partition_sequences(records, labels):
    """Reject missing lineage, cross-partition signers/videos, and invalid augmentation."""
    partitions = {split: [] for split in SPLITS}
    signer_splits = {}
    video_metadata = {}

    for record in records:
        required = ("label", "sequence", "video_id", "signer_id", "split", "wlasl_split", "augmentation")
        if any(key not in record for key in required):
            raise ValueError("Missing source lineage. Re-run extract_dataset.py to create the signer-independent dataset.")

        split = record["split"]
        signer = record["signer_id"]
        video = record["video_id"]
        if split not in partitions or record["label"] not in labels or signer is None or not video:
            raise ValueError(f"Invalid partition or source metadata for video {video}.")
        if record["augmentation"] not in ("original", "mirror"):
            raise ValueError(f"Invalid augmentation for video {video}.")
        if split != "train" and record["augmentation"] != "original":
            raise ValueError(f"Augmented sequence in held-out partition: {video}.")
        if signer_splits.setdefault(signer, split) != split:
            raise ValueError(f"Signer {signer} occurs in multiple partitions.")

        metadata = (signer, split, record["label"], record["wlasl_split"])
        if video_metadata.setdefault(video, metadata) != metadata:
            raise ValueError(f"Inconsistent source metadata for video {video}.")
        partitions[split].append(record)

    for split, rows in partitions.items():
        if not rows:
            raise ValueError(f"Empty {split} partition.")
    missing_train = set(labels) - {row["label"] for row in partitions["train"]}
    if missing_train:
        raise ValueError(f"Training partition lacks classes: {', '.join(sorted(missing_train))}")
    return partitions


def summarize_partition(records, labels):
    class_counts = {label: 0 for label in labels}
    for record in records:
        class_counts[record["label"]] += 1
    return {
        "sequences": len(records),
        "videos": len({record["video_id"] for record in records}),
        "signers": len({record["signer_id"] for record in records}),
        "signerIds": sorted({record["signer_id"] for record in records}, key=str),
        "classCounts": class_counts,
        "missingClasses": [label for label, count in class_counts.items() if count == 0],
    }
