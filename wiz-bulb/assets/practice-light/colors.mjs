const vividColors = {
  red: { label: 'Red', rgb: { r: 255, g: 0, b: 0 } },
  amber: { label: 'Amber', rgb: { r: 255, g: 135, b: 0 } },
  green: { label: 'Green', rgb: { r: 0, g: 255, b: 0 } },
  blue: { label: 'Blue', rgb: { r: 0, g: 0, b: 255 } },
  purple: { label: 'Purple', rgb: { r: 155, g: 0, b: 255 } },
};

export const colorFamilies = Object.freeze(Object.keys(vividColors));
export const whiteRange = Object.freeze({ min: 2200, max: 6500 });
export const brightnessRange = Object.freeze({ min: 10, max: 100 });
const soften = channel => Math.round(channel + (255 - channel) * .48);
const softColors = Object.fromEntries(Object.entries(vividColors).map(([name, { label, rgb: { r, g, b } }]) => [
  'soft-' + name,
  { label: 'Soft ' + label.toLowerCase(), rgb: { r: soften(r), g: soften(g), b: soften(b) } },
]));

export const colorPresets = Object.freeze({
  ...vividColors,
  ...softColors,
  'warm-white': { label: 'Warm white', temperatureKelvin: 2700, swatch: '#ffdab5' },
});

export function isRgb(rgb) {
  if (!rgb || Object.keys(rgb).length !== 3) return false;
  const channels = [rgb.r, rgb.g, rgb.b];
  return channels.every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255)
    && channels.some(channel => channel > 0);
}

export function sameRgb(first, second) {
  return Boolean(first && second && first.r === second.r && first.g === second.g && first.b === second.b);
}

export function rgbHex({ r, g, b }) {
  return '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('');
}
