"""Versioned input and GRU configuration shared by training and export."""

import hashlib
import json

import numpy as np

INPUT_SHAPE = (30, 191)
PREPROCESSING_VERSION = "dual-hand-pose-191-v1"
GRU_CONFIG = {
    "units": 64,
    "activation": "tanh",
    "recurrent_activation": "sigmoid",
    "reset_after": False,
    "return_sequences": False,
    "use_bias": True,
}


def sha256_file(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def write_parity_reference(model, checkpoint_dir, labels, arrays, dataset_digest):
    """Save float32 inputs and actual Keras probabilities for reproducible export checks."""
    rng = np.random.default_rng(42)
    synthetic = np.concatenate([
        np.zeros((1, *INPUT_SHAPE), dtype=np.float32),
        rng.uniform(-1, 1, size=(2, *INPUT_SHAPE)).astype(np.float32),
    ])
    inputs = np.concatenate([arrays["validation"][0], arrays["test"][0], synthetic])
    inputs = np.asarray(inputs, dtype="<f4")
    scores = model.predict(inputs, batch_size=32, verbose=0)

    gru = next(layer for layer in model.layers if layer.__class__.__name__ == "GRU")
    gru_config = {key: gru.get_config()[key] for key in GRU_CONFIG}
    if gru_config != GRU_CONFIG:
        raise ValueError(f"Incompatible Keras GRU configuration: {gru_config}")

    input_path = checkpoint_dir / "parity_inputs.bin"
    inputs.tofile(input_path)
    reference = {
        "preprocessingVersion": PREPROCESSING_VERSION,
        "inputShape": list(INPUT_SHAPE),
        "labels": labels,
        "gruConfig": gru_config,
        "datasetSha256": dataset_digest,
        "weightsSha256": sha256_file(checkpoint_dir / "best_weights.json"),
        "inputsSha256": sha256_file(input_path),
        "evaluationSha256": sha256_file(checkpoint_dir / "evaluation_report.json"),
        "sampleCounts": {
            "validation": len(arrays["validation"][0]),
            "test": len(arrays["test"][0]),
            "synthetic": len(synthetic),
        },
        "probabilities": scores.tolist(),
    }
    with (checkpoint_dir / "parity_reference.json").open("w", encoding="utf-8") as f:
        json.dump(reference, f, separators=(",", ":"), allow_nan=False)
    print(f"Saved {len(inputs)} Keras reference predictions for export validation.")
