import unittest

from dataset_splits import SPLITS, assign_signer_splits, partition_sequences


def sample(video, signer, split, augmentation="original"):
    return {
        "video_id": video,
        "signer_id": signer,
        "split": split,
        "wlasl_split": "train",
        "label": "hello",
        "sequence": [],
        "augmentation": augmentation,
    }


class SignerSplitTests(unittest.TestCase):
    def setUp(self):
        self.records = [sample(str(index), index, split) for index, split in enumerate(SPLITS)]

    def test_assignment_is_deterministic_and_covers_each_partition(self):
        clips = [
            {"signer_id": signer, "label": label}
            for signer in range(10)
            for label in ("hello", "help")
        ]
        assignments = assign_signer_splits(clips)
        self.assertEqual(assignments, assign_signer_splits(clips))
        self.assertEqual(set(assignments.values()), set(SPLITS))
        self.assertEqual(len(assignments), 10)

    def test_original_and_mirrored_training_samples_stay_together(self):
        records = self.records + [sample("0", 0, "train", "mirror")]
        partitions = partition_sequences(records, ["hello"])
        self.assertEqual(len(partitions["train"]), 2)
        self.assertEqual(len(partitions["validation"]), 1)
        self.assertEqual(len(partitions["test"]), 1)

    def test_signer_leakage_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Signer"):
            partition_sequences(self.records + [sample("other", 0, "test")], ["hello"])

    def test_video_leakage_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "source metadata"):
            partition_sequences(self.records + [sample("0", 2, "test")], ["hello"])

    def test_augmentation_is_rejected_in_held_out_data(self):
        with self.assertRaisesRegex(ValueError, "Augmented"):
            partition_sequences(self.records + [sample("2", 2, "test", "mirror")], ["hello"])

    def test_legacy_dataset_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Missing source lineage"):
            partition_sequences([{"label": "hello", "sequence": []}], ["hello"])

    def test_missing_training_classes_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "Training partition lacks classes"):
            partition_sequences(self.records, ["hello", "help"])


if __name__ == "__main__":
    unittest.main()
