"""
Docker-free Meta AnimatedDrawings Bridge for Open House Demo
Takes any hand-drawn character PNG (iPad or Paper Scan), builds a clean filled silhouette mask,
estimates humanoid skeleton joints from the mask geometry, and renders a transparent animated GIF!
"""
import argparse
import json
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

    # find_contours splits a silhouette touching the frame into open arcs.
    # Reserve room for dilation, closing, component bridging and the final crop.
    guard = 40
    raw_mask = cv2.copyMakeBorder(raw_mask, guard, guard, guard, guard, cv2.BORDER_CONSTANT, value=0)
    texture_bgr = cv2.copyMakeBorder(texture_bgr, guard, guard, guard, guard,
                                     cv2.BORDER_CONSTANT, value=(255, 255, 255))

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
    x1 = int(xs.min()) - pad
    y1 = int(ys.min()) - pad
    x2 = int(xs.max()) + 1 + pad
    y2 = int(ys.max()) + 1 + pad

    crop_tex = texture_bgr[y1:y2, x1:x2]
    crop_mask = clean_mask[y1:y2, x1:x2]

    # Resize to nice working size (~440px max) for fast triangulation & crisp animation
    ch, cw = crop_mask.shape[:2]
    scale = min(1.0, 440.0 / max(ch, cw))
    if scale < 1.0:
        nw, nh = round(cw * scale), round(ch * scale)
        crop_tex = cv2.resize(crop_tex, (nw, nh), interpolation=cv2.INTER_AREA)
        crop_mask = cv2.resize(crop_mask, (nw, nh), interpolation=cv2.INTER_NEAREST)

    # Map input-space joints through the same padding, crop and resize as the pixels.
    crop_info = {"orig_w": w, "orig_h": h, "x1": x1 - guard, "y1": y1 - guard,
                 "scale_x": crop_mask.shape[1] / cw, "scale_y": crop_mask.shape[0] / ch}
    return crop_tex, crop_mask, crop_info


def _snap_to_mask(mask, x, y):
    """Snap a (x, y) joint coordinate to the nearest foreground pixel inside the character mask."""
    h, w = mask.shape[:2]
    x = max(0, min(w - 1, int(x)))
    y = max(0, min(h - 1, int(y)))
    if mask[y, x] > 0:
        return [x, y]
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return [x, y]
    d2 = (xs - x) ** 2 + (ys - y) ** 2
    idx = int(np.argmin(d2))
    return [int(xs[idx]), int(ys[idx])]


def estimate_skeleton(mask):
    """
    Estimate 16 humanoid skeleton joints by detecting actual arm/leg tips directly on the mask
    and snapping every joint inside the foreground silhouette (works for both thick characters AND thin stickmen!).
    Note: In AnimatedDrawings, 'right_*' is viewer's LEFT (smaller X), 'left_*' is viewer's RIGHT (larger X).
    """
    h, w = mask.shape[:2]
    ys, xs = np.where(mask > 0)
    cx = int(np.median(xs)) if len(xs) > 0 else w // 2
    cx = max(int(w * 0.35), min(int(w * 0.65), cx))

    # --- 1. Detect Left & Right Hand tips in upper-mid arm zone (28% .. 66% height) ---
    arm_y1, arm_y2 = int(h * 0.28), int(h * 0.66)
    in_arm_band = (ys >= arm_y1) & (ys <= arm_y2)

    left_arm_pts = in_arm_band & (xs < cx - max(8, int(w * 0.08)))
    if np.any(left_arm_pts):
        l_xs, l_ys = xs[left_arm_pts], ys[left_arm_pts]
        tip_idx = int(np.argmin(l_xs))
        r_hand = [int(l_xs[tip_idx]), int(l_ys[tip_idx])]
    else:
        r_hand = _snap_to_mask(mask, int(w * 0.14), int(h * 0.48))

    right_arm_pts = in_arm_band & (xs > cx + max(8, int(w * 0.08)))
    if np.any(right_arm_pts):
        r_xs, r_ys = xs[right_arm_pts], ys[right_arm_pts]
        tip_idx = int(np.argmax(r_xs))
        l_hand = [int(r_xs[tip_idx]), int(r_ys[tip_idx])]
    else:
        l_hand = _snap_to_mask(mask, int(w * 0.86), int(h * 0.48))

    # --- 2. Detect Left & Right Foot tips in lower leg zone (64% .. 100% height) ---
    leg_y1 = int(h * 0.64)
    in_leg_band = ys >= leg_y1

    left_leg_pts = in_leg_band & (xs <= cx)
    if np.any(left_leg_pts):
        ll_xs, ll_ys = xs[left_leg_pts], ys[left_leg_pts]
        # Prefer lowest-leftmost tip
        score = ll_ys * 1.4 - ll_xs * 0.5
        f_idx = int(np.argmax(score))
        r_foot = [int(ll_xs[f_idx]), int(ll_ys[f_idx])]
    else:
        r_foot = _snap_to_mask(mask, int(cx - w * 0.18), int(h * 0.92))

    right_leg_pts = in_leg_band & (xs >= cx)
    if np.any(right_leg_pts):
        rl_xs, rl_ys = xs[right_leg_pts], ys[right_leg_pts]
        score = rl_ys * 1.4 + rl_xs * 0.5
        f_idx = int(np.argmax(score))
        l_foot = [int(rl_xs[f_idx]), int(rl_ys[f_idx])]
    else:
        l_foot = _snap_to_mask(mask, int(cx + w * 0.18), int(h * 0.92))

    # --- 3. Spine joints (neck, torso, hip) snapped cleanly to the character ---
    torso_y = max(int(h * 0.34), min(int(h * 0.48), int((r_hand[1] + l_hand[1]) * 0.45)))
    neck_y = max(int(h * 0.22), torso_y - int(h * 0.10))
    hip_y = max(torso_y + int(h * 0.14), min(int(h * 0.72), int(h * 0.66)))

    hip = _snap_to_mask(mask, cx, hip_y)
    torso = _snap_to_mask(mask, cx, torso_y)
    neck = _snap_to_mask(mask, cx, neck_y)

    r_shoulder = _snap_to_mask(mask, int(torso[0] * 0.72 + r_hand[0] * 0.28), int(torso[1] * 0.8 + r_hand[1] * 0.2))
    r_elbow = _snap_to_mask(mask, (r_shoulder[0] + r_hand[0]) // 2, (r_shoulder[1] + r_hand[1]) // 2)

    l_shoulder = _snap_to_mask(mask, int(torso[0] * 0.72 + l_hand[0] * 0.28), int(torso[1] * 0.8 + l_hand[1] * 0.2))
    l_elbow = _snap_to_mask(mask, (l_shoulder[0] + l_hand[0]) // 2, (l_shoulder[1] + l_hand[1]) // 2)

    r_hip = _snap_to_mask(mask, int(hip[0] * 0.78 + r_foot[0] * 0.22), hip[1])
    r_knee = _snap_to_mask(mask, (r_hip[0] + r_foot[0]) // 2, (r_hip[1] + r_foot[1]) // 2)

    l_hip = _snap_to_mask(mask, int(hip[0] * 0.78 + l_foot[0] * 0.22), hip[1])
    l_knee = _snap_to_mask(mask, (l_hip[0] + l_foot[0]) // 2, (l_hip[1] + l_foot[1]) // 2)

    skeleton = [
        {"name": "root", "parent": None, "loc": hip},
        {"name": "hip", "parent": "root", "loc": hip},
        {"name": "torso", "parent": "hip", "loc": torso},
        {"name": "neck", "parent": "torso", "loc": neck},
        {"name": "right_shoulder", "parent": "torso", "loc": r_shoulder},
        {"name": "right_elbow", "parent": "right_shoulder", "loc": r_elbow},
        {"name": "right_hand", "parent": "right_elbow", "loc": r_hand},
        {"name": "left_shoulder", "parent": "torso", "loc": l_shoulder},
        {"name": "left_elbow", "parent": "left_shoulder", "loc": l_elbow},
        {"name": "left_hand", "parent": "left_elbow", "loc": l_hand},
        {"name": "right_hip", "parent": "root", "loc": r_hip},
        {"name": "right_knee", "parent": "right_hip", "loc": r_knee},
        {"name": "right_foot", "parent": "right_knee", "loc": r_foot},
        {"name": "left_hip", "parent": "root", "loc": l_hip},
        {"name": "left_knee", "parent": "left_hip", "loc": l_knee},
        {"name": "left_foot", "parent": "left_knee", "loc": l_foot},
    ]
    return {"width": int(w), "height": int(h), "skeleton": skeleton}


def build_skeleton_from_user_joints(mask, crop_info, user_joints):
    """
    Build exact 16-joint AnimatedDrawings skeleton from 7 user-placed normalized points:
    head, torso, hip, r_hand, l_hand, r_foot, l_foot (in 0..1 coordinates of original input image).
    """
    h, w = mask.shape[:2]

    def to_crop(key, fallback):
        pt = user_joints.get(key)
        if not pt or len(pt) < 2:
            return fallback
        ox = float(pt[0]) * crop_info["orig_w"]
        oy = float(pt[1]) * crop_info["orig_h"]
        cx = int(round((ox - crop_info["x1"]) * crop_info["scale_x"]))
        cy = int(round((oy - crop_info["y1"]) * crop_info["scale_y"]))
        return [max(2, min(w - 3, cx)), max(2, min(h - 3, cy))]

    def lerp(a, b, t):
        return [int(round(a[0] + (b[0] - a[0]) * t)), int(round(a[1] + (b[1] - a[1]) * t))]

    neck = to_crop("head", [w // 2, int(h * 0.28)])
    torso = to_crop("torso", [w // 2, int(h * 0.45)])
    hip = to_crop("hip", [w // 2, int(h * 0.65)])
    r_hand = to_crop("r_hand", [int(w * 0.15), int(h * 0.48)])
    l_hand = to_crop("l_hand", [int(w * 0.85), int(h * 0.48)])
    r_foot = to_crop("r_foot", [int(w * 0.34), int(h * 0.90)])
    l_foot = to_crop("l_foot", [int(w * 0.66), int(h * 0.90)])

    r_shoulder = lerp(torso, r_hand, 0.28)
    r_elbow = lerp(torso, r_hand, 0.64)
    l_shoulder = lerp(torso, l_hand, 0.28)
    l_elbow = lerp(torso, l_hand, 0.64)

    r_hip = lerp(hip, r_foot, 0.22)
    r_knee = lerp(hip, r_foot, 0.60)
    l_hip = lerp(hip, l_foot, 0.22)
    l_knee = lerp(hip, l_foot, 0.60)

    skeleton = [
        {"name": "root", "parent": None, "loc": hip},
        {"name": "hip", "parent": "root", "loc": hip},
        {"name": "torso", "parent": "hip", "loc": torso},
        {"name": "neck", "parent": "torso", "loc": neck},
        {"name": "right_shoulder", "parent": "torso", "loc": r_shoulder},
        {"name": "right_elbow", "parent": "right_shoulder", "loc": r_elbow},
        {"name": "right_hand", "parent": "right_elbow", "loc": r_hand},
        {"name": "left_shoulder", "parent": "torso", "loc": l_shoulder},
        {"name": "left_elbow", "parent": "left_shoulder", "loc": l_elbow},
        {"name": "left_hand", "parent": "left_elbow", "loc": l_hand},
        {"name": "right_hip", "parent": "root", "loc": r_hip},
        {"name": "right_knee", "parent": "right_hip", "loc": r_knee},
        {"name": "right_foot", "parent": "right_knee", "loc": r_foot},
        {"name": "left_hip", "parent": "root", "loc": l_hip},
        {"name": "left_knee", "parent": "left_hip", "loc": l_knee},
        {"name": "left_foot", "parent": "left_knee", "loc": l_foot},
    ]
    return {"width": int(w), "height": int(h), "skeleton": skeleton}


def animate_image(input_path, output_gif_path, motion_key="jesse_dance", user_joints=None):
    img = cv2.imread(input_path, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError(f"Could not read input image: {input_path}")

    tex, mask, crop_info = extract_character_and_mask(img)
    if user_joints:
        char_cfg = build_skeleton_from_user_joints(mask, crop_info, user_joints)
    else:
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

            # Keep character centered horizontally in frame (prevents zombie/dance from walking off-screen!)
            from animated_drawings.model.retargeter import Retargeter
            _orig_get_frame = Retargeter.get_retargeted_frame_data
            def _centered_get_frame(self, time):
                orientations, joint_depths, root_pos = _orig_get_frame(self, time)
                root_pos[0] = 0.0
                return orientations, joint_depths, root_pos
            Retargeter.get_retargeted_frame_data = _centered_get_frame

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
    parser.add_argument("--joints", default=None)
    args = parser.parse_args()
    parsed_joints = json.loads(args.joints) if args.joints else None
    animate_image(args.input, args.output, args.motion, parsed_joints)
