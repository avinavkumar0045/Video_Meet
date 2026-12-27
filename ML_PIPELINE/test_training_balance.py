import unittest

import numpy as np

from training_balance import augment_training, sample_weights


class TrainingBalanceTests(unittest.TestCase):
    def test_long_clips_and_common_classes_are_downweighted(self):
        records = [
            {"video_id": "frequent", "label": "go"}
            for _ in range(20)
        ] + [
            {"video_id": "other", "label": "go"},
            {"video_id": "rare", "label": "hello"},
        ]
        weights = sample_weights(records)
        self.assertAlmostEqual(float(weights.mean()), 1.0, places=6)
        self.assertLess(weights[0], weights[-1])
        self.assertTrue(np.all(np.isfinite(weights)))

    def test_augmentation_is_deterministic_and_preserves_originals(self):
        features = np.ones((3, 30, 191), dtype=np.float32)
        targets = np.array([0, 1, 2], dtype=np.int32)
        weights = np.ones(3, dtype=np.float32)
        first = augment_training(features, targets, weights, 42)
        second = augment_training(features, targets, weights, 42)
        self.assertEqual(first[0].shape, (6, 30, 191))
        np.testing.assert_array_equal(first[0][:3], features)
        np.testing.assert_array_equal(first[1], [0, 1, 2, 0, 1, 2])
        np.testing.assert_array_equal(first[0], second[0])
        self.assertTrue(np.all(np.any(np.all(first[0][3:] == 0, axis=2), axis=1)))


if __name__ == "__main__":
    unittest.main()
