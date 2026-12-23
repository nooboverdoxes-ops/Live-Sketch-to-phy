const { PNG } = require('pngjs');

// A transparent drawing with a flared hem, contrasting hands and a one-row
// crease. The hands span a wider row than the shoulders.
module.exports = function skirt(wideNeck = false) {
  const img = new PNG({ width: 240, height: 360 });
  const paint = (x, y, rgb) => img.data.set([...rgb, 255], (img.width * y + x) * 4);
  const blue = [34, 126, 198];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const dx = Math.abs(x - 120);
      if (Math.hypot(x - 106, y - 60) <= 50 || (dx <= 8 && y >= 90 && y <= 125)) paint(x, y, [248, 184, 75]);
      if (wideNeck && x >= 90 && x <= 138 && y >= 90 && y < 116) paint(x, y, [248, 184, 75]);
      if (y >= 116 && y <= 190 && dx <= 32) paint(x, y, blue);
      if (dx >= 25 && dx <= 45 && y >= 260 && y <= 350) paint(x, y, blue);
      if (y >= 187 && y <= 268 && (wideNeck || y !== 239) && dx <= 34 + (y - 187) * .56) paint(x, y, [146, 82, 174]);
      if (dx >= 27 && dx <= 99 && Math.abs(y - 96 - dx) <= 14) paint(x, y, blue);
      if (Math.hypot(dx - 99, y - 195) <= 15) paint(x, y, x < 120 ? [230, 32, 36] : [32, 197, 60]);
    }
  }
  return img;
};

// An off-centre neck and low shoulder put the collar outside the pivot disk.
// Coordinates are relative to the ink bounds, independent of scan padding.
module.exports.collar = { head: [112, 105], torso: [117, 120], r_shoulder: [99, 126], l_shoulder: [145, 114] };
