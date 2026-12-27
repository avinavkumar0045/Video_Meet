import argparse
import hashlib
import os
import json
from pathlib import Path
from datetime import datetime, timezone
import numpy as np
import tensorflow as tf

from model_contract import GRU_CONFIG, INPUT_SHAPE, PREPROCESSING_VERSION, write_parity_reference

from dataset_splits import (
    CHECKPOINT_DIR, DATASET_PATH, DIVERSE_CHECKPOINT_DIR, DIVERSE_DATASET_PATH, SPLIT_SEED, partition_sequences, summarize_partition,
)

from training_balance import sample_weights, augment_training

LABELS = [
    "idle",
    "hello", "goodbye", "thank_you", "sorry", "please",
    "yes", "no", "agree", "disagree", "like", "good", "bad",
    "help", "stop", "wait", "fine", "finish", "again", "see", "hear",
    "what", "who", "why", "listen", "understand",
    "i", "you", "we", "they", "name", "friend",
    "want", "need", "know", "think", "learn", "work", "talk", "ask", "tell",
    "meet", "go", "come", "give",
    "today", "tomorrow", "later", "before", "after", "more",
    "where", "when", "how", "can", "not"
]


class BestWeightsCheckpoint(tf.keras.callbacks.Callback):
    """Saves the best-performing epoch to Keras backup + JSON weights for TF.js export."""

    def __init__(self, labels, backup_dir, dataset_digest, training_strategy):
        super().__init__()
        self.labels = labels
        self.backup_dir = backup_dir
        self.dataset_digest = dataset_digest
        self.training_strategy = training_strategy
        self.best_val_acc = -1.0
        self.best_epoch = 0

    def on_epoch_end(self, epoch, logs=None):
        logs = logs or {}
        train_acc = float(logs.get("accuracy", 0.0))
        val_acc = float(logs.get("val_accuracy", train_acc))
        val_loss = float(logs.get("val_loss", logs.get("loss", 0.0)))

        if val_acc > self.best_val_acc:
            self.best_val_acc = val_acc
            self.best_epoch = epoch + 1
            os.makedirs(self.backup_dir, exist_ok=True)

            # 1. Save full Keras backup
            self.model.save(os.path.join(self.backup_dir, "best_model.keras"))

            # 2. Save raw weights as JSON for clean TF.js export
            weights_payload = [
                {"shape": list(w.shape), "data": w.flatten().tolist()}
                for w in self.model.get_weights()
            ]
            with open(os.path.join(self.backup_dir, "best_weights.json"), "w") as f:
                json.dump(weights_payload, f)

            meta = {
                "bestEpoch": self.best_epoch,
                "bestValAccuracy": round(self.best_val_acc * 100, 2),
                "trainAccuracy": round(train_acc * 100, 2),
                "valLoss": round(val_loss, 4),
                "savedAt": datetime.now(timezone.utc).isoformat(),
                "evaluationProtocol": "signer_disjoint",
                "datasetSha256": self.dataset_digest,
                "splitSeed": SPLIT_SEED,
                "preprocessingVersion": PREPROCESSING_VERSION,
                "gruConfig": GRU_CONFIG,
                "trainingStrategy": self.training_strategy
            }
            with open(os.path.join(self.backup_dir, "checkpoint_meta.json"), "w") as f:
                json.dump(meta, f, indent=2)
            with open(os.path.join(self.backup_dir, "labels.json"), "w") as f:
                json.dump(self.labels, f, indent=2)

            print(f"  ★ New best checkpoint saved at Epoch {self.best_epoch} (val_accuracy = {self.best_val_acc * 100:.2f}%)")


def prepare_arrays(records):
    label_to_idx = {label: idx for idx, label in enumerate(LABELS)}
    features = np.asarray([record["sequence"] for record in records], dtype=np.float32)
    if features.shape != (len(records), *INPUT_SHAPE) or not np.isfinite(features).all():
        raise ValueError("Dataset contains malformed or non-finite feature vectors.")
    targets = np.asarray([label_to_idx[record["label"]] for record in records], dtype=np.int32)
    return features, targets


def classification_metrics(targets, predictions):
    matrix = np.zeros((len(LABELS), len(LABELS)), dtype=np.int64)
    np.add.at(matrix, (targets, predictions), 1)
    true_positives = matrix.diagonal()
    support = matrix.sum(axis=1)
    predicted_counts = matrix.sum(axis=0)
    precision = np.divide(true_positives, predicted_counts, out=np.zeros(len(LABELS)), where=predicted_counts > 0)
    recall = np.divide(true_positives, support, out=np.zeros(len(LABELS)), where=support > 0)
    f1 = np.divide(2 * precision * recall, precision + recall, out=np.zeros(len(LABELS)), where=(precision + recall) > 0)
    supported = support > 0

    return {
        "accuracy": float(true_positives.sum() / matrix.sum()),
        "macroF1": float(f1[supported].mean()),
        "macroF1AllClasses": float(f1.mean()),
        "classesWithSupport": int(supported.sum()),
        "perClass": {
            label: {
                "precision": float(precision[index]),
                "recall": float(recall[index]),
                "f1": float(f1[index]),
                "support": int(support[index]),
            }
            for index, label in enumerate(LABELS)
        },
        "confusionMatrix": matrix.tolist(),
    }


def evaluate_partition(model, records, features, targets):
    probabilities = model.predict(features, batch_size=32, verbose=0)
    window_metrics = classification_metrics(targets, probabilities.argmax(axis=1))

    # Each source video contributes one vote regardless of its number of windows.
    video_predictions = {}
    for record, target, scores in zip(records, targets, probabilities):
        video_predictions.setdefault(record["video_id"], (target, []))[1].append(scores)

    video_targets = np.asarray([target for target, _ in video_predictions.values()])
    video_scores = np.asarray([np.mean(scores, axis=0) for _, scores in video_predictions.values()])
    return {
        "windows": window_metrics,
        "videos": classification_metrics(video_targets, video_scores.argmax(axis=1)),
    }


def load_webcam_dataset(path, partitions):
    """Load an optional, separately collected test set before starting training."""
    with open(path, encoding="utf-8") as f:
        records = json.load(f)
    if not records:
        raise ValueError("Webcam evaluation dataset is empty.")

    known_signers = {row["signer_id"] for rows in partitions.values() for row in rows}
    known_videos = {row["video_id"] for rows in partitions.values() for row in rows}
    clip_metadata = {}

    for record in records:
        if record.get("source") == "webcam" and (
            record.get("consent") is not True or record.get("preprocessing_version") != PREPROCESSING_VERSION
            or record.get("sample_rate_hz") != 25
        ):
            raise ValueError("Webcam data must use the consented 25 Hz feature collection format.")
        if record.get("split") != "test" or record.get("augmentation") != "original":
            raise ValueError("Webcam evaluation requires original test-only sequences.")
        signer = record.get("signer_id")
        video = record.get("video_id")
        if signer is None or not video or record.get("label") not in LABELS:
            raise ValueError("Webcam records must identify their source clip, signer, and valid label.")
        if signer in known_signers or video in known_videos:
            raise ValueError("Webcam evaluation overlaps with the WLASL dataset.")
        metadata = (signer, record["label"])
        if clip_metadata.setdefault(video, metadata) != metadata:
            raise ValueError(f"Inconsistent webcam metadata for video {video}.")

    return records, prepare_arrays(records)


def train_dual_hand_model(webcam_dataset=None, dataset_path=DATASET_PATH,
                          checkpoint_dir=CHECKPOINT_DIR, balanced_training=False):
    if not dataset_path.exists():
        raise FileNotFoundError(f"{dataset_path} not found. Run extract_dataset.py, then expand_training_dataset.py for balanced training.")

    print("Loading signer-independent dataset...", flush=True)
    with dataset_path.open("rb") as f:
        dataset_digest = hashlib.file_digest(f, "sha256").hexdigest()
        f.seek(0)
        raw_data = json.load(f)

    partitions = partition_sequences(raw_data, LABELS)
    summaries = {split: summarize_partition(records, LABELS) for split, records in partitions.items()}
    arrays = {split: prepare_arrays(records) for split, records in partitions.items()}
    del raw_data
    webcam = load_webcam_dataset(webcam_dataset, partitions) if webcam_dataset else None

    for split, summary in summaries.items():
        print(f"{split}: {summary['sequences']} sequences, {summary['videos']} videos, "
              f"{summary['signers']} signers; missing classes: {summary['missingClasses']}", flush=True)

    tf.keras.utils.set_random_seed(SPLIT_SEED)
    X, y = arrays["train"]
    weights = None
    training_strategy = {"balanced": False, "trainingWindows": len(X)}
    if balanced_training:
        weights = sample_weights(partitions["train"])
        X, y, weights = augment_training(X, y, weights, SPLIT_SEED)
        training_strategy = {
            "balanced": True,
            "originalTrainingWindows": len(partitions["train"]),
            "trainingWindows": len(X),
            "weighting": "class_and_source_clip",
            "temporalAugmentation": "tempo_0.85_to_1.15_and_1_to_2_missing_frames",
            "sampleWeightMin": float(weights.min()),
            "sampleWeightMax": float(weights.max()),
        }

    model = tf.keras.Sequential([
        tf.keras.layers.Input(shape=INPUT_SHAPE),
        tf.keras.layers.Conv1D(filters=96, kernel_size=3, padding="same", activation="relu"),
        tf.keras.layers.MaxPooling1D(pool_size=2),
        tf.keras.layers.Dropout(0.25),

        tf.keras.layers.Conv1D(filters=64, kernel_size=3, padding="same", activation="relu"),
        tf.keras.layers.Dropout(0.20),

        tf.keras.layers.GRU(**GRU_CONFIG),
        tf.keras.layers.Dropout(0.25),

        tf.keras.layers.Dense(96, activation="relu"),
        tf.keras.layers.Dense(len(LABELS), activation="softmax")
    ])

    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.001),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"]
    )

    checkpoint_cb = BestWeightsCheckpoint(LABELS, checkpoint_dir, dataset_digest, training_strategy)

    print("Training Dual-Hand Conv1D + GRU Sequence Model in Python...")
    model.fit(
        X, y,
        epochs=65,
        batch_size=32,
        sample_weight=weights,
        validation_data=arrays["validation"],
        callbacks=[checkpoint_cb],
        verbose=2
    )

    # Evaluate the selected checkpoint once on the untouched test partition.
    best_model = tf.keras.models.load_model(checkpoint_dir / "best_model.keras")
    report = {
        "protocol": "signer_disjoint",
        "trainingStrategy": training_strategy,
        "datasetSha256": dataset_digest,
        "seed": SPLIT_SEED,
        "bestEpoch": checkpoint_cb.best_epoch,
        "labels": LABELS,
        "partitions": summaries,
        "validation": evaluate_partition(best_model, partitions["validation"], *arrays["validation"]),
        "test": evaluate_partition(best_model, partitions["test"], *arrays["test"]),
        "webcam": {"status": "not_provided"},
    }

    if webcam:
        webcam_records, webcam_arrays = webcam
        report["webcam"] = {
            "status": "evaluated",
            "partition": summarize_partition(webcam_records, LABELS),
            **evaluate_partition(best_model, webcam_records, *webcam_arrays),
        }

    report_path = checkpoint_dir / "evaluation_report.json"
    with report_path.open("w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    write_parity_reference(best_model, checkpoint_dir, LABELS, arrays, dataset_digest)

    for split in ("validation", "test"):
        metrics = report[split]["videos"]
        print(f"{split} video-level accuracy: {metrics['accuracy']:.2%}, "
              f"macro F1: {metrics['macroF1']:.4f}")
    print(f"Best checkpoint and evaluation report saved to {checkpoint_dir}")
    print("Run node export_weights.js to verify prediction parity and publish this checkpoint.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Train and evaluate using signer-disjoint partitions.")
    parser.add_argument("--webcam-dataset", help="Optional independent, original test-only webcam sequences (JSON).")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--balanced-training", dest="balanced_training", action="store_true", help="Use expanded data and training-only balancing/augmentation (default).")
    mode.add_argument("--baseline", dest="balanced_training", action="store_false", help="Reproduce the previous compatible baseline.")
    parser.set_defaults(balanced_training=True)
    parser.add_argument("--dataset", type=Path, help="Override the input dataset path.")
    parser.add_argument("--checkpoint-dir", type=Path, help="Override the output checkpoint directory.")
    args = parser.parse_args()
    dataset_path = args.dataset or (DIVERSE_DATASET_PATH if args.balanced_training else DATASET_PATH)
    checkpoint_dir = args.checkpoint_dir or (DIVERSE_CHECKPOINT_DIR if args.balanced_training else CHECKPOINT_DIR)
    train_dual_hand_model(args.webcam_dataset, dataset_path, checkpoint_dir, args.balanced_training)
