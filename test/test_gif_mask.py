"""Run in the AnimatedDrawings environment with python -m unittest discover -s test."""
import unittest

import numpy as np
from skimage.measure import find_contours

from animate_bridge import extract_character_and_mask, build_skeleton_from_user_joints


class GifMaskTest(unittest.TestCase):
    def test_tight_scans_have_one_closed_outline_and_aligned_joints(self):
        for height, width, margin in [(400, 194, 6), (520, 240, 0), (128, 520, 3)]:
            with self.subTest(height=height, width=width, margin=margin):
                scan = np.zeros((height, width, 4), dtype=np.uint8)
                scan[margin:height-margin, margin:width-margin] = (255, 255, 255, 255)
                x, y = width // 3, height // 2
                scan[y-3:y+4, x-3:x+4, :3] = 0
                texture, mask, crop = extract_character_and_mask(scan)
                self.assertEqual(texture.shape[:2], mask.shape)
                self.assertLessEqual(max(mask.shape), 440)
                self.assertFalse(mask[[0, -1], :].any() or mask[:, [0, -1]].any())
                contours = find_contours(mask, 128)
                self.assertEqual(len(contours), 1)
                np.testing.assert_array_equal(contours[0][0], contours[0][-1])
                cfg = build_skeleton_from_user_joints(mask, crop, {"torso": [x / width, y / height]})
                cx, cy = next(j["loc"] for j in cfg["skeleton"] if j["name"] == "torso")
                self.assertTrue(mask[cy, cx])
                self.assertTrue((texture[cy, cx] < 10).all())
