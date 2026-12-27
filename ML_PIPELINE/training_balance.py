"""Training-only class/clip weighting and temporal augmentation."""

from collections import Counter, defaultdict

import numpy as np


def sample_weights(records):
    """Limit domination by long clips and common classes without oversampling tiny classes."""
    windows = Counter(record["video_id"] for record in records)
    clips_by_class = defaultdict(set)
    for record in records:
        clips_by_class[record["label"]].add(record["video_id"])

    weights = np.asarray([
        1.0 / (windows[record["video_id"]] * np.sqrt(len(clips_by_class[record["label"]])))
        for record in records
    ], dtype=np.float32)
    weights /= weights.mean()
    weights = np.clip(weights, 0.25, 4.0)
    return weights / weights.mean()


def augment_training(features, targets, weights, seed):
    """Create one tempo-varied, detection-dropout version of every training window."""
    rng = np.random.default_rng(seed)
    num_samples, sequence_length, _ = features.shape
    midpoint = (sequence_length - 1) / 2
    speed = rng.uniform(0.85, 1.15, size=(num_samples, 1))
    indices = np.rint(midpoint + (np.arange(sequence_length) - midpoint) * speed)
    indices = np.clip(indices, 0, sequence_length - 1).astype(np.int32)
    augmented = features[np.arange(num_samples)[:, None], indices].copy()

    # Simulate brief detector misses; a missing landmark frame has the existing zero representation.
    missing = rng.integers(1, sequence_length - 2, size=num_samples)
    augmented[np.arange(num_samples), missing] = 0
    second = rng.random(num_samples) < 0.35
    augmented[np.flatnonzero(second), missing[second] + 1] = 0

    return (
        np.concatenate([features, augmented]),
        np.concatenate([targets, targets]),
        np.concatenate([weights, weights]),
    )
