// Smart Sketch-to-Physics Recognizer
// Turns raw touch / Apple Pencil strokes into clean physics primitives
// (Circle -> Ball, Closed Box -> Box, Closed Freeform -> Polygon, Open Line -> Ramp/Bar)

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

function pointLineDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return dist(p, a);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function rdpSimplify(points, epsilon) {
  if (points.length <= 2) return points.slice();
  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = pointLineDistance(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(points.slice(0, index + 1), epsilon);
    const right = rdpSimplify(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[end]];
}

function computeBoundingBox(points) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const width = maxX - minX;
  const height = maxY - minY;
  return {
    minX, minY, maxX, maxY, width, height,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    diag: Math.hypot(width, height)
  };
}

function pathLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += dist(points[i - 1], points[i]);
  }
  return total;
}

function polygonArea(points) {
  let area = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += points[i].x * points[j].y - points[j].x * points[i].y;
  }
  return Math.abs(area) * 0.5;
}

function convexHull(points) {
  if (points.length <= 3) return points.slice();
  const pts = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function removeDuplicatePoints(points, minStep = 4) {
  if (!points || points.length === 0) return [];
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (dist(points[i], out[out.length - 1]) >= minStep) {
      out.push(points[i]);
    }
  }
  return out;
}

/**
 * Analyze a raw stroke and return a physics shape descriptor.
 * @param {Array<{x:number, y:number}>} rawPoints
 * @param {'smart'|'ramp'|'dynamic'} tool
 */
function recognizeStroke(rawPoints, tool = 'smart') {
  const points = removeDuplicatePoints(rawPoints, 5);
  if (points.length === 0) return null;

  const len = pathLength(points);
  const bbox = computeBoundingBox(points);

  // Quick tap -> small ball (except in ramp mode)
  if (points.length < 3 || (len < 24 && bbox.diag < 20)) {
    if (tool === 'ramp') {
      return {
        type: 'circle',
        isStatic: true,
        cx: points[0].x,
        cy: points[0].y,
        radius: 16,
        label: 'Peg!',
        labelTh: 'หมุดกั้น'
      };
    }
    return {
      type: 'circle',
      isStatic: false,
      cx: points[0].x,
      cy: points[0].y,
      radius: 22,
      label: 'Ball!',
      labelTh: 'ลูกบอล'
    };
  }

  // Ramp tool always creates a static polyline ramp/wall
  if (tool === 'ramp') {
    const simplified = rdpSimplify(points, 7);
    return {
      type: 'polyline',
      isStatic: true,
      points: simplified,
      thickness: 16,
      label: 'Ramp!',
      labelTh: 'ทางลาด'
    };
  }

  // Check if stroke is closed
  const startEndDist = dist(points[0], points[points.length - 1]);
  const closeThreshold = Math.max(52, bbox.diag * 0.30);
  const isClosed =
    points.length >= 4 &&
    bbox.diag >= 28 &&
    len >= bbox.diag * 1.8 &&
    startEndDist <= closeThreshold;

  if (isClosed) {
    // Simplify closed polygon first so we can check corner count & area accurately
    const closedPts = points.slice(0, -1);
    let simplified = rdpSimplify(closedPts, Math.max(8, bbox.diag * 0.035));
    if (simplified.length > 18) {
      simplified = rdpSimplify(closedPts, Math.max(14, bbox.diag * 0.06));
    }

    const area = polygonArea(simplified);
    const bboxArea = bbox.width * bbox.height;
    const fillRatio = bboxArea > 0 ? area / bboxArea : 0;

    // 1. Test for Circle (smooth curve: >= 6 simplified vertices, low radial variance, non-boxy)
    let sumX = 0, sumY = 0;
    for (const p of points) {
      sumX += p.x;
      sumY += p.y;
    }
    const cx = sumX / points.length;
    const cy = sumY / points.length;
    const radii = points.map((p) => Math.hypot(p.x - cx, p.y - cy));
    const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
    const variance = radii.reduce((acc, r) => acc + (r - meanR) ** 2, 0) / radii.length;
    const stdDev = Math.sqrt(variance);
    const circularity = meanR > 0 ? stdDev / meanR : 1;
    const aspectRatio = bbox.height > 0 ? bbox.width / bbox.height : 1;

    if (
      points.length >= 8 &&
      simplified.length >= 6 &&
      circularity < 0.21 &&
      aspectRatio >= 0.72 &&
      aspectRatio <= 1.38 &&
      fillRatio < 0.87 &&
      meanR >= 14
    ) {
      const clampedR = Math.max(16, Math.min(130, meanR));
      return {
        type: 'circle',
        isStatic: false,
        cx,
        cy,
        radius: clampedR,
        label: 'Ball!',
        labelTh: 'ลูกบอล'
      };
    }

    // 2. Test for Box / Rectangle
    if (
      simplified.length >= 4 &&
      simplified.length <= 6 &&
      fillRatio >= 0.74 &&
      bbox.width >= 24 &&
      bbox.height >= 24
    ) {
      return {
        type: 'box',
        isStatic: false,
        cx: bbox.cx,
        cy: bbox.cy,
        width: Math.min(500, bbox.width),
        height: Math.min(500, bbox.height),
        label: 'Box!',
        labelTh: 'กล่อง'
      };
    }

    // 3. Freeform Polygon (use convex hull if area is too thin or vertices < 3)
    const hull = convexHull(simplified);
    if (hull.length >= 3 && polygonArea(hull) >= 220) {
      return {
        type: 'polygon',
        isStatic: false,
        vertices: hull,
        label: 'Shape!',
        labelTh: 'รูปทรงอิสระ'
      };
    }
  }

  // Open stroke:
  const simplified = rdpSimplify(points, 8);
  if (tool === 'dynamic') {
    return {
      type: 'polyline',
      isStatic: false,
      points: simplified,
      thickness: 16,
      label: 'Beam!',
      labelTh: 'แท่งวัตถุ'
    };
  }

  // Default Smart mode open stroke -> Static Ramp / Bridge!
  return {
    type: 'polyline',
    isStatic: true,
    points: simplified,
    thickness: 16,
    label: 'Ramp!',
    labelTh: 'ทางลาด'
  };
}

module.exports = {
  recognizeStroke,
  rdpSimplify,
  dist
};
