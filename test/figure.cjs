const { PNG } = require('pngjs');

// A simple figure facing the viewer. Vary position to verify the rig follows the pixels.
module.exports = function figure(offset = 0, paper = false) {
  const png = new PNG({ width: 280, height: 320 });
  png.data.fill(paper ? 255 : 0);
  function disk(cx, cy, r, color) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (Math.hypot(x - cx, y - cy) > r) continue;
        png.data.set([...color, 255], (y * png.width + x + offset) * 4);
      }
    }
  }
  function line(x, y, dx, dy, r) {
    for (let i = 0; i <= 100; i++) disk(Math.round(x + dx * i / 100), Math.round(y + dy * i / 100), r, [35, 156, 236]);
  }
  line(140, 85, 0, 115, 21);
  line(45, 134, 190, 0, 11);
  line(140, 200, -45, 85, 12);
  line(140, 200, 45, 85, 12);
  disk(140, 60, 36, [255, 198, 36]);
  disk(128, 57, 5, [35, 40, 60]);
  disk(152, 57, 5, [35, 40, 60]);
  return png;
};
