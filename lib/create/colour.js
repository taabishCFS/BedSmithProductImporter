/** Suggest a fabric colour (hex) and colour group from a swatch photo. The team confirms on the Fabrics page. */
const sharp = require('sharp');

function hsl(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s, l };
}

/** Group names follow the ones already in the store (Greys, Neutrals, Blues, Greens, Browns, Reds & pinks) */
function groupFor(hex) {
  const { h, s, l } = hsl(hex);
  if (l < 0.16) return 'Blacks';
  if (s >= 0.2 && h >= 195 && h < 260) return 'Blues';
  if (s >= 0.08 && h >= 55 && h < 170) return 'Greens';
  if (s >= 0.15 && h >= 260 && h < 320) return 'Purples';
  if (s >= 0.1 && (h < 25 || h >= 320)) return 'Reds & pinks';
  if (s >= 0.05 && h >= 25 && h < 55) return l < 0.6 ? 'Browns' : 'Neutrals';   // warm greys count as browns, as in the store
  return l > 0.72 ? 'Neutrals' : 'Greys';
}

async function suggestColour(buffer) {
  const img = sharp(buffer);
  const { width, height } = await img.metadata();
  const w = Math.floor(width * 0.6), hgt = Math.floor(height * 0.6);
  const px = await sharp(buffer).extract({ left: Math.floor((width - w) / 2), top: Math.floor((height - hgt) / 2), width: w, height: hgt })
    .resize(1, 1, { kernel: 'cubic' }).removeAlpha().raw().toBuffer();
  const hex = `#${[...px.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
  return { hex, group: groupFor(hex) };
}

module.exports = { suggestColour, groupFor };
