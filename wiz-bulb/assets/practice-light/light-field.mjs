import { brightnessRange, rgbHex, whiteRange } from './colors.mjs';

export const wells = [
  { name: 'Ember', rgb: { r: 255, g: 77, b: 26 }, x: .18, y: .65 },
  { name: 'Coral', rgb: { r: 255, g: 61, b: 127 }, x: .34, y: .80 },
  { name: 'Botanical', rgb: { r: 16, g: 232, b: 138 }, x: .50, y: .68 },
  { name: 'Glacier', rgb: { r: 0, g: 194, b: 255 }, x: .66, y: .80 },
  { name: 'Ultraviolet', rgb: { r: 139, g: 92, b: 246 }, x: .82, y: .65 },
];

export const horizon = .47;
export const defaultPool = { x: .5, y: .77 };
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lerp = (from, to, amount) => from + (to - from) * amount;

// Keep the color coordinates and the space alongside the top and bottom controls.
export function reframeY(y, from, to) {
  const skyTop = .085;
  const poolBottom = .84;
  if (y <= skyTop || y >= poolBottom) return y;
  return y <= from ? lerp(skyTop, to, (y - skyTop) / (from - skyTop))
    : lerp(to, poolBottom, (y - from) / (poolBottom - from));
}

export function skyPosition(temperature, brightness) {
  return {
    x: lerp(.07, .93, clamp((temperature - whiteRange.min) / (whiteRange.max - whiteRange.min), 0, 1)),
    y: lerp(horizon - .045, .10, clamp((brightness - brightnessRange.min) / (brightnessRange.max - brightnessRange.min), 0, 1)),
  };
}

export function skyAt(x, y) {
  const heat = clamp((x - .07) / .86, 0, 1);
  const altitude = clamp((horizon - .045 - y) / (horizon - .145), 0, 1);
  return {
    temperatureKelvin: Math.round(lerp(whiteRange.min, whiteRange.max, heat) / 100) * 100,
    brightness: Math.round(lerp(brightnessRange.min, brightnessRange.max, altitude)),
  };
}

export function whiteColor(temperature) {
  const temp = clamp(temperature, whiteRange.min, whiteRange.max) / 100;
  return {
    r: 255,
    g: Math.round(clamp(99.4708 * Math.log(temp) - 161.1196, 0, 255)),
    b: Math.round(clamp(138.5177 * Math.log(temp - 10) - 305.0449, 0, 255)),
  };
}

function wellWeights(x, y, width, height) {
  const distance = Math.min(width, height) * .055;
  const weights = wells.map(well => 1 / (Math.hypot((x - well.x) * width, (y - well.y) * height) + distance) ** 2.35);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map(weight => weight / total);
}

export function poolAt(x, y, width, height) {
  const weights = wellWeights(x, y, width, height);
  return Object.fromEntries(['r', 'g', 'b'].map(channel => [
    channel, Math.round(wells.reduce((sum, well, i) => sum + well.rgb[channel] * weights[i], 0)),
  ]));
}

function tint({ r, g, b }, alpha) {
  return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
}

function glow(ctx, x, y, radius, color, opacity, highlight) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, tint(highlight ?? color, opacity));
  gradient.addColorStop(.26, tint(color, opacity * .58));
  gradient.addColorStop(.67, tint(color, opacity * .11));
  gradient.addColorStop(1, tint(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

const pearl = { r: 249, g: 247, b: 255 };

export function rimRadius(width, height) {
  return clamp(Math.min(width, height) * .064, 26, 40);
}

function drawScene(ctx, width, height, look, dragging) {
  const size = Math.min(width, height);
  const waterline = look.divider * height;
  const skyX = lerp(look.skyX, look.x, look.sky) * width;
  const skyY = reframeY(lerp(look.skyY, look.y, look.sky), horizon, look.divider) * height;
  const poolX = lerp(look.x, look.poolX, look.sky) * width;
  const poolMixY = lerp(look.y, look.poolY, look.sky);
  const poolY = reframeY(poolMixY, horizon, look.divider) * height;
  const color = { r: Math.round(look.r), g: Math.round(look.g), b: Math.round(look.b) };
  const skyColor = whiteColor(look.temperature);
  const intensity = look.power * (.37 + .63 * look.brightness / 100);
  const light = Math.max(intensity, dragging ? .76 : 0);
  const skyEmphasis = look.power * (.35 + .65 * look.sky);
  const poolEmphasis = look.power * (1 - .56 * look.sky);
  const rim = rimRadius(width, height);
  const level = clamp((look.brightness - brightnessRange.min) / (brightnessRange.max - brightnessRange.min), 0, 1);
  ctx.clearRect(0, 0, width, height);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, width, waterline);
  ctx.clip();
  glow(ctx, skyX, skyY, Math.max(width * .68, height * .64), skyColor, .56 * light * skyEmphasis);
  for (let i = 0; i < 56; i++) {
    const x = ((i * 127.39 + 41) % 173) / 173 * width;
    const y = ((i * 37.41 + 13) % 127) / 127 * waterline;
    ctx.fillStyle = tint(pearl, (.07 + (i % 7) * .037) * skyEmphasis);
    ctx.fillRect(x, y, i % 7 ? 1.1 : 1.9, i % 7 ? 1.1 : 1.9);
  }
  ctx.beginPath();
  ctx.setLineDash([3, 7]);
  ctx.ellipse(width * .5, waterline, width * .43, waterline * .79, 0, Math.PI, 2 * Math.PI);
  ctx.strokeStyle = tint(pearl, .13 * skyEmphasis);
  ctx.lineWidth = 1;
  ctx.stroke();
  glow(ctx, skyX, skyY, size * .14, skyColor, .88 * light * skyEmphasis, pearl);
  glow(ctx, skyX, skyY, size * .06, skyColor, .89 * light * skyEmphasis, pearl);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, waterline, width, height - waterline);
  ctx.clip();
  const surface = ctx.createLinearGradient(0, waterline, 0, height);
  surface.addColorStop(0, tint(color, .27 * light));
  surface.addColorStop(.23, '#0a0d15d9');
  surface.addColorStop(1, '#08090fe8');
  ctx.fillStyle = surface;
  ctx.fillRect(0, waterline, width, height - waterline);
  glow(ctx, poolX, poolY, size * .48, color, .36 * light * poolEmphasis);

  const weights = wellWeights(poolX / width, poolMixY, width, height);
  wells.forEach(({ rgb, x, y }, i) => {
    const px = x * width;
    const py = reframeY(y, horizon, look.divider) * height;
    const weight = weights[i];
    const trace = ctx.createLinearGradient(px, py, poolX, poolY);
    trace.addColorStop(0, tint(rgb, weight * .81 * poolEmphasis));
    trace.addColorStop(1, tint(color, weight * .55 * poolEmphasis));
    ctx.strokeStyle = trace;
    ctx.lineWidth = .8 + weight * 3.1;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.quadraticCurveTo((px + poolX) * .5, (py + poolY) * .5 + 14 * weight, poolX, poolY);
    ctx.stroke();
    glow(ctx, px, py, size * (.095 + weight * .03), rgb, .79 * poolEmphasis);
  });

  glow(ctx, poolX, poolY, rim * 1.44, color, .58 * light * poolEmphasis);
  glow(ctx, poolX, poolY, 9, color, .95 * light * poolEmphasis, pearl);
  if (look.sky > .5) drawRim(ctx, poolX, poolY, rim, poolEmphasis * .55);
  ctx.restore();

  const edge = ctx.createLinearGradient(0, waterline, width, waterline);
  edge.addColorStop(0, tint(color, .05));
  edge.addColorStop(.5, tint(color, .30 + intensity * .32));
  edge.addColorStop(1, tint(color, .05));
  ctx.fillStyle = edge;
  ctx.fillRect(0, Math.round(waterline), width, 1);

  const x = look.x * width;
  const y = reframeY(look.y, horizon, look.divider) * height;
  drawRim(ctx, x, y, rim, .29 + light * .35);
  if (level > 0) {
    ctx.beginPath();
    ctx.arc(x, y, rim, -Math.PI / 2, -Math.PI / 2 + level * Math.PI * 2);
    ctx.strokeStyle = tint(pearl, .38 + .43 * intensity);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.canvas.style.setProperty('--tone', rgbHex(color));
}

function drawRim(ctx, x, y, radius, strength) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = tint(pearl, strength);
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function mountField(canvas, readLook, isDragging) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let size;
  let current;
  let frame = 0;
  let lastTime;

  function render(time) {
    frame = 0;
    if (!size?.width || !size.height) return;
    const target = readLook();
    const dragging = isDragging();
    const settled = !current || Object.keys(target).every(key => Math.abs(target[key] - current[key]) < .001);
    if (settled || motion.matches) {
      current = target;
      lastTime = undefined;
    } else {
      const elapsed = lastTime === undefined ? 16 : Math.min(64, time - lastTime);
      const step = 1 - Math.exp(-elapsed / (dragging ? 30 : 77));
      current = Object.fromEntries(Object.entries(target).map(([key, value]) => [key, lerp(current[key], value, step)]));
      current.divider = target.divider;
      if (dragging) {
        current.x = target.x;
        current.y = target.y;
      }
      lastTime = time;
      frame = requestAnimationFrame(render);
    }
    drawScene(ctx, size.width, size.height, current, dragging);
  }

  function update() {
    if (!frame) frame = requestAnimationFrame(render);
  }

  new ResizeObserver(([entry]) => {
    size = entry.contentRect;
    if (!size.width || !size.height) return;
    const scale = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(size.width * scale);
    canvas.height = Math.round(size.height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    update();
  }).observe(canvas);
  motion.addEventListener('change', update);
  return update;
}
