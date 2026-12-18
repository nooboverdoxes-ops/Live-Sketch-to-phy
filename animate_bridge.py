"""
Docker-free Meta AnimatedDrawings Bridge for Open House Demo
Takes any hand-drawn character PNG (iPad or Paper Scan), builds a clean filled silhouette mask,
estimates humanoid skeleton joints from the mask geometry, and renders a transparent animated GIF!
"""
import argparse
import os
import shutil
import sys
import tempfile
import cv2
import numpy as np
import yaml

REPO_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "AnimatedDrawings")
if REPO_DIR not in sys.path:
    sys.path.insert(0, REPO_DIR)

VALID_MOTIONS = {
    "jesse_dance": (
        "examples/config/motion/jesse_dance.yaml",
        "examples/config/retarget/mixamo_fff.yaml",
    ),
    "wave_hello": (
        "examples/config/motion/wave_hello.yaml",
        "examples/config/retarget/fair1_ppf.yaml",
    ),
    "jumping": (
        "examples/config/motion/jumping.yaml",
        "examples/config/retarget/fair1_ppf.yaml",
    ),
    "jumping_jacks": (
        "examples/config/motion/jumping_jacks.yaml",
        "examples/config/retarget/cmu1_pfp.yaml",
    ),
    "dab": (
        "examples/config/motion/dab.yaml",
        "examples/config/retarget/fair1_ppf.yaml",
    ),
    "zombie": (
        "examples/config/motion/zombie.yaml",
        "examples/config/retarget/fair1_spf.yaml",
    ),
}


def extract_character_and_mask(img_bgra):
    """
    Create a clean solid character silhouette mask from either:
    - Transparent PNG (from iPad canvas or PaperScanner)
    - White-background drawing
    Fills enclosed regions (head, belly, limbs) so AnimatedDrawings' mesh covers the whole character!
    """
    h, w = img_bgra.shape[:2]

    if img_bgra.shape[2] == 4 and np.min(img_bgra[:, :, 3]) < 240:
        alpha = img_bgra[:, :, 3]
        raw_mask = (alpha > 25).astype(np.uint8) * 255
        # Composite onto white background for clean texture.png
        rgb = img_bgra[:, :, :3].astype(np.float32)
        a = (alpha.astype(np.float32) / 255.0)[:, :, None]
        white = np.full_like(rgb, 255.0)
        texture_bgr = (rgb * a + white * (1.0 - a)).astype(np.uint8)
    else:
        texture_bgr = img_bgra[:, :, :3].copy()
        gray = cv2.cvtColor(texture_bgr, cv2.COLOR_BGR2GRAY)
        hsv = cv2.cvtColor(texture_bgr, cv2.COLOR_BGR2HSV)
        raw_mask = (((gray < 232) | (hsv[:, :, 1] > 35))).astype(np.uint8) * 255

    # Dilate slightly so thin pen strokes form a sturdy connected silhouette
    kernel_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    thick = cv2.dilate(raw_mask, kernel_close, iterations=1)
    thick = cv2.morphologyEx(thick, cv2.MORPH_CLOSE, kernel_close, iterations=2)

    # Flood-fill from outer border to fill enclosed hollow areas (head, torso, ears, feet!)
    padded = cv2.copyMakeBorder(thick, 2, 2, 2, 2, cv2.BORDER_CONSTANT, value=0)
    ff_mask = np.zeros((padded.shape[0] + 2, padded.shape[1] + 2), np.uint8)
    flood = padded.copy()
    cv2.floodFill(flood, ff_mask, (0, 0), 255)
    holes = cv2.bitwise_not(flood)[2:-2, 2:-2]
    filled = cv2.bitwise_or(thick, holes)

    # Keep largest connected component (or merge components if slightly detached)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(filled, connectivity=8)
    if num_labels > 1:
        # Keep components that are at least 8% of the largest component's area
        areas = stats[1:, cv2.CC_STAT_AREA]
        max_area = np.max(areas)
        clean_mask = np.zeros_like(filled)
        for idx in range(1, num_labels):
            if stats[idx, cv2.CC_STAT_AREA] >= max(80, max_area * 0.08):
                clean_mask[labels == idx] = 255
        # Ensure single connected component for AnimatedDrawings triangulation
        num2, labels2, stats2, _ = cv2.connectedComponentsWithStats(clean_mask, connectivity=8)
        if num2 > 2:
            # Dilate slightly until main pieces connect, then keep largest
            bridged = cv2.dilate(clean_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)), iterations=1)
            n3, l3, s3, _ = cv2.connectedComponentsWithStats(bridged, connectivity=8)
            largest = 1 + int(np.argmax(s3[1:, cv2.CC_STAT_AREA]))
            clean_mask = (l3 == largest).astype(np.uint8) * 255
    else:
        clean_mask = filled

    # Crop tightly around mask with comfortable padding
    ys, xs = np.where(clean_mask > 0)
    if len(xs) < 20:
        raise ValueError("Drawing is empty or too small to animate.")

    pad = 16
    x1 = max(0, int(xs.min()) - pad)
    y1 = max(0, int(ys.min()) - pad)
    x2 = min(w, int(xs.max()) + pad)
    y2 = min(h, int(ys.max()) + pad)

    crop_tex = texture_bgr[y1:y2, x1:x2]
    crop_mask = clean_mask[y1:y2, x1:x2]

    # Resize to nice working size (~420px max) for fast triangulation & crisp animation
    ch, cw = crop_mask.shape[:2]
    scale = min(1.0, 440.0 / max(ch, cw))
    if scale < 1.0:
        nw, nh = max(64, int(cw * scale)), max(64, int(ch * scale))
        crop_tex = cv2.resize(crop_tex, (nw, nh), interpolation=cv2.INTER_AREA)
        crop_mask = cv2.resize(crop_mask, (nw, nh), interpolation=cv2.INTER_NEAREST)

    return crop_tex, crop_mask


def _row_span(mask, y_frac, default_left, default_right):
    h, w = mask.shape[:2]
    y = max(0, min(h - 1, int(h * y_frac)))
    band = mask[max(0, y - 6):min(h, y + 7), :]
    xs = np.where(band > 0)[1]
    if len(xs) < 4:
        return int(w * default_left), int(w * default_right), y
    return int(np.percentile(xs, 5)), int(np.percentile(xs, 95)), y


def estimate_skeleton(mask):
    """
    Estimate 16 humanoid skeleton joints directly from the character mask geometry.
    Note: In AnimatedDrawings, 'right_*' is viewer's LEFT (smaller X), 'left_*' is viewer's RIGHT (larger X).
    """
    h, w = mask.shape[:2]
    ys, xs = np.where(mask > 0)
    cx = int(np.median(xs)) if len(xs) > 0 else w // 2
    cx = max(int(w * 0.35), min(int(w * 0.65), cx))

    # Measure horizontal extents at arm height (~46%) and leg height (~84%)
    arm_l, arm_r, arm_y = _row_span(mask, 0.46, 0.12, 0.88)
    leg_l, leg_r, foot_y = _row_span(mask, 0.88, 0.28, 0.72)

    torso_y = int(h * 0.44)
    neck_y = int(h * 0.27)
    hip_y = int(h * 0.65)
    knee_y = int(h * 0.78)
    foot_y = int(h * 0.91)

    r_sh_x = max(arm_l + 6, int(cx - w * 0.14))
    l_sh_x = min(arm_r - 6, int(cx + w * 0.14))

    r_hand_x = min(r_sh_x - 10, max(int(w * 0.06), arm_l + 6))
    l_hand_x = max(l_sh_x + 10, min(int(w * 0.94), arm_r - 6))

    r_elbow_x = (r_sh_x + r_hand_x) // 2
    l_elbow_x = (l_sh_x + l_hand_x) // 2
    elbow_y = int(h * 0.48)
    hand_y = int(h * 0.50)

    r_hip_x = int(cx - w * 0.11)
    l_hip_x = int(cx + w * 0.11)
    r_foot_x = min(r_hip_x - 4, max(int(w * 0.18), leg_l + 10))
    l_foot_x = max(l_hip_x + 4, min(int(w * 0.82), leg_r - 10))
    r_knee_x = (r_hip_x + r_foot_x) // 2
    l_knee_x = (l_hip_x + l_foot_x) // 2

    skeleton = [
        {"name": "root", "parent": None, "loc": [cx, hip_y]},
        {"name": "hip", "parent": "root", "loc": [cx, hip_y]},
        {"name": "torso", "parent": "hip", "loc": [cx, torso_y]},
        {"name": "neck", "parent": "torso", "loc": [cx, neck_y]},
        {"name": "right_shoulder", "parent": "torso", "loc": [r_sh_x, torso_y]},
        {"name": "right_elbow", "parent": "right_shoulder", "loc": [r_elbow_x, elbow_y]},
        {"name": "right_hand", "parent": "right_elbow", "loc": [r_hand_x, hand_y]},
        {"name": "left_shoulder", "parent": "torso", "loc": [l_sh_x, torso_y]},
        {"name": "left_elbow", "parent": "left_shoulder", "loc": [l_elbow_x, elbow_y]},
        {"name": "left_hand", "parent": "left_elbow", "loc": [l_hand_x, hand_y]},
        {"name": "right_hip", "parent": "root", "loc": [r_hip_x, hip_y]},
        {"name": "right_knee", "parent": "right_hip", "loc": [r_knee_x, knee_y]},
        {"name": "right_foot", "parent": "right_knee", "loc": [r_foot_x, foot_y]},
        {"name": "left_hip", "parent": "root", "loc": [l_hip_x, hip_y]},
        {"name": "left_knee", "parent": "left_hip", "loc": [l_knee_x, knee_y]},
        {"name": "left_foot", "parent": "left_knee", "loc": [l_foot_x, foot_y]},
    ]
    return {"width": int(w), "height": int(h), "skeleton": skeleton}


def animate_image(input_path, output_gif_path, motion_key="jesse_dance"):
    img = cv2.imread(input_path, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError(f"Could not read input image: {input_path}")

    tex, mask = extract_character_and_mask(img)
    char_cfg = estimate_skeleton(mask)

    motion_rel, retarget_rel = VALID_MOTIONS.get(motion_key, VALID_MOTIONS["jesse_dance"])
    motion_abs = os.path.join(REPO_DIR, motion_rel)
    retarget_abs = os.path.join(REPO_DIR, retarget_rel)

    tmp_dir = tempfile.mkdtemp(prefix="ad_char_")
    try:
        cv2.imwrite(os.path.join(tmp_dir, "texture.png"), tex)
        cv2.imwrite(os.path.join(tmp_dir, "mask.png"), mask)

        char_cfg_path = os.path.join(tmp_dir, "char_cfg.yaml")
        with open(char_cfg_path, "w", encoding="utf-8") as f:
            yaml.dump(char_cfg, f)

        os.makedirs(os.path.dirname(os.path.abspath(output_gif_path)), exist_ok=True)

        mvc_cfg = {
            "scene": {
                "ADD_FLOOR": False,
                "ADD_AD_RETARGET_BVH": False,
                "ANIMATED_CHARACTERS": [
                    {
                        "character_cfg": char_cfg_path,
                        "motion_cfg": motion_abs,
                        "retarget_cfg": retarget_abs,
                    }
                ],
            },
            "view": {
                "CLEAR_COLOR": [0.0, 0.0, 0.0, 0.0],
                "WINDOW_DIMENSIONS": [340, 340],
            },
            "controller": {
                "MODE": "video_render",
                "OUTPUT_VIDEO_PATH": os.path.abspath(output_gif_path),
            },
        }

        mvc_path = os.path.join(tmp_dir, "mvc.yaml")
        with open(mvc_path, "w", encoding="utf-8") as f:
            yaml.dump(mvc_cfg, f)

        # AnimatedDrawings resolves relative BVH paths inside repo dir
        orig_cwd = os.getcwd()
        os.chdir(REPO_DIR)
        try:
            # Hide the OpenGL GLFW 'Viewer' window so nothing pops up on the projector!
            import glfw
            _orig_create_window = glfw.create_window
            def _hidden_create_window(*args, **kwargs):
                glfw.window_hint(glfw.VISIBLE, glfw.FALSE)
                return _orig_create_window(*args, **kwargs)
            glfw.create_window = _hidden_create_window

            from animated_drawings import render
            render.start(mvc_path)
        finally:
            os.chdir(orig_cwd)

        if not os.path.exists(output_gif_path):
            raise RuntimeError("AnimatedDrawings finished without creating output GIF.")
        print(f"OK:{os.path.abspath(output_gif_path)}")
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--motion", default="jesse_dance")
    args = parser.parse_args()
    animate_image(args.input, args.output, args.motion)
