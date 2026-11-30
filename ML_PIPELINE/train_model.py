import os
import json
from datetime import datetime, timezone
import numpy as np
import tensorflow as tf

DATASET_PATH = "gesture_dataset.json"
BACKUP_MODEL_DIR = "./best_model_checkpoint"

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

    def __init__(self, labels, backup_dir):
        super().__init__()
        self.labels = labels
        self.backup_dir = backup_dir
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
                "savedAt": datetime.now(timezone.utc).isoformat()
            }
            with open(os.path.join(self.backup_dir, "checkpoint_meta.json"), "w") as f:
                json.dump(meta, f, indent=2)
            with open(os.path.join(self.backup_dir, "labels.json"), "w") as f:
                json.dump(self.labels, f, indent=2)

            print(f"  ★ New best checkpoint saved at Epoch {self.best_epoch} (val_accuracy = {self.best_val_acc * 100:.2f}%)")


def train_dual_hand_model():
    if not os.path.exists(DATASET_PATH):
        print(f"Error: {DATASET_PATH} not found. Run extract_dataset.py first.")
        return

    print("Loading Dual-Hand Spatiotemporal 30-frame dataset...")
    with open(DATASET_PATH, "r") as f:
        raw_data = json.load(f)

    label_to_idx = {label: idx for idx, label in enumerate(LABELS)}
    valid_data = [
        item for item in raw_data
        if item.get("label") in label_to_idx
        and isinstance(item.get("sequence"), list)
        and len(item["sequence"]) == 30
        and len(item["sequence"][0]) == 191
    ]

    print(f"Loaded {len(valid_data)} valid (30, 191) sequences across {len(LABELS)} classes.")
    if not valid_data:
        print("No valid sequences found.")
        return

    rng = np.random.default_rng(42)
    indices = rng.permutation(len(valid_data))

    X = np.array([valid_data[i]["sequence"] for i in indices], dtype=np.float32)
    y = np.array([label_to_idx[valid_data[i]["label"]] for i in indices], dtype=np.int32)

    model = tf.keras.Sequential([
        tf.keras.layers.Input(shape=(30, 191)),
        tf.keras.layers.Conv1D(filters=96, kernel_size=3, padding="same", activation="relu"),
        tf.keras.layers.MaxPooling1D(pool_size=2),
        tf.keras.layers.Dropout(0.25),

        tf.keras.layers.Conv1D(filters=64, kernel_size=3, padding="same", activation="relu"),
        tf.keras.layers.Dropout(0.20),

        tf.keras.layers.GRU(units=64, return_sequences=False),
        tf.keras.layers.Dropout(0.25),

        tf.keras.layers.Dense(96, activation="relu"),
        tf.keras.layers.Dense(len(LABELS), activation="softmax")
    ])

    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.001),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"]
    )

    checkpoint_cb = BestWeightsCheckpoint(LABELS, BACKUP_MODEL_DIR)

    print("Training Dual-Hand Conv1D + GRU Sequence Model in Python...")
    model.fit(
        X, y,
        epochs=65,
        batch_size=32,
        validation_split=0.2,
        callbacks=[checkpoint_cb],
        verbose=1
    )

    print(f"\nTraining complete! Best weights from Epoch {checkpoint_cb.best_epoch} (val_accuracy = {checkpoint_cb.best_val_acc * 100:.2f}%) saved to ML_PIPELINE/best_model_checkpoint/.")
    print("Next step: run 'node export_weights.js' to deploy to FRONTEND/public/model/.")


if __name__ == "__main__":
    train_dual_hand_model()
