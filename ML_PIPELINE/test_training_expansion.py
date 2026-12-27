import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from expand_training_dataset import select_negative_clips, resample_indices, load_webcam_training_records
from model_contract import PREPROCESSING_VERSION
from serve_collector import resolve_asset


class ExpansionTests(unittest.TestCase):
    def test_collector_server_only_exposes_required_assets(self):
        self.assertIsNotNone(resolve_asset("/"))
        self.assertIsNotNone(resolve_asset("/labels.json"))
        self.assertIsNotNone(resolve_asset("/temporalSampler.js"))
        for path in ("/BACKEND/.env", "/../BACKEND/.env", "/dataset_cache/", "/.git/config"):
            self.assertIsNone(resolve_asset(path))

    def test_negative_selection_excludes_held_out_signers_and_existing_videos(self):
        manifest = {"sourceClips": [
            {"video_id": "old", "signer_id": 1, "split": "train"},
            {"video_id": "held", "signer_id": 2, "split": "test"},
        ]}
        instances = [
            {"video_id": "old", "signer_id": 1, "split": "train"},
            {"video_id": "leak", "signer_id": 2, "split": "train"},
            {"video_id": "new", "signer_id": 3, "split": "val"},
        ]
        with tempfile.TemporaryDirectory() as folder:
            for instance in instances:
                (Path(folder) / (instance["video_id"] + ".mp4")).touch()
            with patch("expand_training_dataset.VIDEOS_DIR", folder):
                clips = select_negative_clips([{"gloss": "chair", "instances": instances}], manifest, 3)
        self.assertEqual([clip["video_id"] for clip in clips], ["new"])
        self.assertEqual(clips[0]["split"], "train")
        self.assertEqual(clips[0]["wlasl_split"], "val")

    def test_resampling_preserves_25fps_and_normalizes_30fps(self):
        np.testing.assert_array_equal(resample_indices(30, 25), np.arange(30))
        indices = resample_indices(36, 30)
        self.assertEqual(len(indices), 30)
        self.assertTrue(np.all(np.diff(indices) > 0))

    def test_webcam_training_requires_consent_and_independent_lineage(self):
        record = {
            "source": "webcam", "consent": True, "split": "train", "augmentation": "original",
            "preprocessing_version": PREPROCESSING_VERSION, "sample_rate_hz": 25,
            "signer_id": "webcam:one", "video_id": "webcam-clip", "label": "idle",
            "sequence": np.zeros((30, 191)).tolist(),
        }
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "webcam.json"
            file.write_text(json.dumps([record]))
            self.assertEqual(len(load_webcam_training_records([file], [])), 1)
            with self.assertRaisesRegex(ValueError, "lineage"):
                load_webcam_training_records([file], [{"video_id": "other", "signer_id": "webcam:one", "split": "test"}])
            record["consent"] = False
            file.write_text(json.dumps([record]))
            with self.assertRaisesRegex(ValueError, "unconsented"):
                load_webcam_training_records([file], [])


if __name__ == "__main__":
    unittest.main()
