import { brightnessRange, colorPresets, rgbHex, sameRgb } from './colors.mjs';
import { clamp, defaultPool, horizon, mountField, poolAt, reframeY, rimRadius, skyAt, skyPosition, wells, whiteColor } from './light-field.mjs';
import { requestLight } from './light-api.mjs';

const scenes = [
  { label: 'Warm white', command: { preset: 'warm-white' }, swatch: '#ffdab5' },
  { label: 'Cozy', command: { temperatureKelvin: 2500, brightness: 60 }, swatch: '#ffc18d' },
  { label: 'Focus', command: { temperatureKelvin: 5200, brightness: 95 }, swatch: '#bae5fa' },
  { label: 'Sunset', command: { rgb: { r: 255, g: 94, b: 58 }, brightness: 65 }, swatch: '#ff865f', point: { x: .24, y: .73 } },
  { label: 'Fireplace', command: { rgb: { r: 255, g: 77, b: 26 }, brightness: 55 }, swatch: '#ff805b', point: { x: .16, y: .67 } },
  { label: 'Ocean', command: { rgb: { r: 0, g: 194, b: 255 }, brightness: 70 }, swatch: '#56caff', point: { x: .67, y: .82 } },
  { label: 'Forest', command: { rgb: { r: 16, g: 232, b: 138 }, brightness: 68 }, swatch: '#53dba1', point: { x: .50, y: .70 } },
  { label: 'Deep Dive', command: { rgb: { r: 108, g: 92, b: 246 }, brightness: 50 }, swatch: '#a392fb', point: { x: .80, y: .72 } },
  { label: 'Night Light', command: { temperatureKelvin: 2200, brightness: 15 }, swatch: '#d4b5ff' },
];

const writable = document.body.dataset.writable === 'true';
const get = id => document.getElementById(id);
const status = get('status');
const device = status.closest('.device');
const note = get('note');
const power = get('power');
const previewMode = get('preview-mode');
const liveMode = get('live-mode');
const modeHint = get('mode-hint');
const modePicker = previewMode.closest('.mode-picker');
const refresh = get('refresh');
const mix = get('mix');
const field = get('field');
const dividerControl = get('divider');
const apply = get('apply-color');
const reset = get('reset');
const brightness = get('brightness');
const brightnessValue = get('brightness-value');
const preview = get('preview-status');
const swatch = get('preview-swatch');
const error = get('color-error');

let confirmed;
let confirmedPoint;
let draft;
let busy = false;
let pointer;
let divider = horizon;
let dividerDrag;
let live = false;
let pendingLive;
let liveTimer;
let liveRequest = false;
let lastLiveSend = -Infinity;

const liveInterval = 150;
const dividerMin = Number(dividerControl.getAttribute('aria-valuemin')) / 100;
const dividerMax = Number(dividerControl.getAttribute('aria-valuemax')) / 100;

get('read-only').hidden = writable;
power.hidden = !writable;

function addPreset(list, label, color, command, point) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.style.setProperty('--scene-color', color);
  button.textContent = label;
  button.addEventListener('click', () => stage(command, point, label, button));
  list.append(button);
  return button;
}

const presetButtons = [
  ...scenes.map(({ label, command, swatch, point }) => addPreset(get('scenes'), label, swatch, command, point)),
  ...Object.entries(colorPresets).filter(([, setting]) => setting.rgb).map(([preset, { label, rgb }]) =>
    addPreset(get('presets'), label, rgbHex(rgb), { preset })),
];

const wellButtons = wells.map((well, index) => {
  const button = document.createElement('button');
  const mark = document.createElement('span');
  mark.setAttribute('aria-hidden', 'true');
  button.type = 'button';
  button.className = 'well';
  button.dataset.well = index;
  button.style.setProperty('--x', well.x * 100 + '%');
  button.style.setProperty('--y', well.y * 100 + '%');
  button.style.setProperty('--well-color', rgbHex(well.rgb));
  button.append(mark, well.name);
  button.addEventListener('click', event => {
    if (event.detail === 0) selectWell(well);
  });
  get('wells').append(button);
  return button;
});

function look() {
  const command = draft?.command;
  const requestedColor = command?.preset ? colorPresets[command.preset] : command;
  const choosingColor = requestedColor?.temperatureKelvin || requestedColor?.rgb;
  const setting = choosingColor ? requestedColor : confirmed;
  const temperature = setting?.temperatureKelvin ?? colorPresets['warm-white'].temperatureKelvin;
  const level = command?.brightness ?? confirmed?.brightness ?? 75;
  const sky = !setting?.rgb;
  const skyPoint = skyPosition(temperature, level);
  const point = draft?.point ?? (!choosingColor ? confirmedPoint : undefined)
    ?? (sky ? skyPoint : defaultPool);
  return {
    ...(setting?.rgb ?? whiteColor(temperature)),
    divider,
    brightness: level,
    temperature,
    sky: Number(sky),
    skyX: skyPoint.x,
    skyY: skyPoint.y,
    poolX: defaultPool.x,
    poolY: defaultPool.y,
    x: point.x,
    y: point.y,
    power: draft || confirmed?.on ? 1 : .20,
  };
}

const redraw = mountField(get('glow'), look, () => pointer !== undefined);

function positionDivider(value) {
  divider = clamp(value, dividerMin, dividerMax);
  field.style.setProperty('--horizon', divider * 100 + '%');
  const percent = Math.round(divider * 100);
  dividerControl.setAttribute('aria-valuenow', String(percent));
  dividerControl.setAttribute('aria-valuetext', 'Sky takes ' + percent + ' percent');
  wells.forEach((well, index) => {
    wellButtons[index].style.setProperty('--y', reframeY(well.y, horizon, divider) * 100 + '%');
  });
  redraw();
}

dividerControl.addEventListener('pointerdown', event => {
  if (pointer !== undefined || dividerDrag || !event.isPrimary || event.button !== 0) return;
  const rect = field.getBoundingClientRect();
  dividerDrag = { id: event.pointerId, offset: event.clientY - rect.top - divider * rect.height };
  dividerControl.setPointerCapture(event.pointerId);
  dividerControl.dataset.dragging = 'true';
});

function moveDivider(event) {
  if (dividerDrag?.id !== event.pointerId) return;
  const { top, height } = field.getBoundingClientRect();
  positionDivider((event.clientY - top - dividerDrag.offset) / height);
}

function releaseDivider(event) {
  if (dividerDrag?.id !== event.pointerId) return;
  dividerDrag = undefined;
  delete dividerControl.dataset.dragging;
}

dividerControl.addEventListener('pointermove', moveDivider);
dividerControl.addEventListener('pointerup', event => {
  moveDivider(event);
  releaseDivider(event);
});
dividerControl.addEventListener('pointercancel', releaseDivider);
dividerControl.addEventListener('lostpointercapture', releaseDivider);
dividerControl.addEventListener('keydown', event => {
  const next = { ArrowUp: divider - .025, ArrowDown: divider + .025, Home: dividerMin, End: dividerMax }[event.key];
  if (next === undefined || pointer !== undefined || dividerDrag) return;
  event.preventDefault();
  positionDivider(next);
});

function paint() {
  const setting = look();
  const hex = rgbHex(setting);
  const knownColor = confirmed?.rgb || confirmed?.temperatureKelvin;
  swatch.style.setProperty('--swatch', hex);
  device.style.setProperty('--tone', confirmed?.rgb
    ? rgbHex(confirmed.rgb) : rgbHex(whiteColor(confirmed?.temperatureKelvin ?? 2700)));
  apply.style.setProperty('--transfer-color', hex);
  modePicker.style.setProperty('--mode-color', hex);
  modePicker.toggleAttribute('data-transmitting', live && liveRequest);
  swatch.dataset.empty = String(!draft && (!confirmed?.on || !knownColor));
  const waiting = busy || liveRequest;
  previewMode.checked = !live;
  liveMode.checked = live;
  previewMode.disabled = liveMode.disabled = busy;
  const hint = live ? 'Drag to change the bulb as you go.' : 'Adjust the preview, then choose Set light.';
  if (modeHint.textContent !== hint) modeHint.textContent = hint;
  power.disabled = !writable || !confirmed || waiting;
  refresh.disabled = waiting;
  get('exact-preview').disabled = busy;
  apply.hidden = live;
  apply.setAttribute('aria-disabled', String(!draft || waiting));
  reset.hidden = live || !draft;
  reset.disabled = busy;
  brightness.value = clamp(setting.brightness, brightnessRange.min, brightnessRange.max);
  brightness.style.setProperty('--fill', (brightness.value - brightnessRange.min) / (brightnessRange.max - brightnessRange.min) * 100 + '%');
  brightnessValue.value = draft?.command.brightness !== undefined || confirmed?.brightness !== undefined
    ? setting.brightness + '%' : '—';
  brightness.disabled = busy;
  for (const button of wellButtons) button.disabled = busy;
  for (const button of presetButtons) {
    const selected = button === draft?.button;
    if (button.getAttribute('aria-pressed') !== String(selected)) button.setAttribute('aria-pressed', String(selected));
    button.disabled = busy;
  }
  const draftLabel = draft?.label ?? (setting.sky ? setting.temperature + ' K' : hex.toUpperCase());
  const message = apply.dataset.sending ? 'Setting light…'
    : live ? liveStatus(draftLabel)
    : draft ? 'Preview · ' + draftLabel
    : !confirmed?.on ? 'Light is off'
    : knownColor ? 'Current light' : 'Color unavailable';
  if (preview.textContent !== message) preview.textContent = message;
  redraw();
}

function liveStatus(label) {
  if (draft && !pendingLive && !liveRequest) return note.hidden ? 'Live · Adjust to send' : 'Live · Change unconfirmed';
  return draft || confirmed?.on ? 'Live · ' + label : 'Live · Light is off';
}

function stage(command, point, label, button) {
  if (busy) return;
  draft = { command, point, label, button };
  if (live) {
    pendingLive = draft;
    queueLive();
  }
  paint();
}

function showLight(result, applied) {
  const sameColor = sameRgb(confirmed?.rgb, result.rgb)
    || (!confirmed?.rgb && !result.rgb && confirmed?.temperatureKelvin === result.temperatureKelvin);
  if (applied?.point) confirmedPoint = applied.point;
  else if (!sameColor) confirmedPoint = undefined;
  confirmed = result;
  if (applied && applied === draft) draft = undefined;

  if (result.name) device.querySelector('h1').textContent = result.name;
  get('mode').textContent = result.connectionLabel ?? (result.mode === 'real' ? 'WiZ bulb' : 'On-screen');
  status.textContent = result.on ? 'On' : 'Off';
  status.parentElement.dataset.on = String(result.on);
  power.setAttribute('aria-checked', String(result.on));
  mix.hidden = !writable || !result.supportsColor;
}

function showError(error) {
  status.textContent = 'Status unavailable';
  status.parentElement.dataset.on = 'false';
  note.textContent = error.message;
  note.hidden = false;
}

function clearPendingLive() {
  pendingLive = undefined;
  clearTimeout(liveTimer);
  liveTimer = undefined;
}

function stopLive() {
  live = false;
  clearPendingLive();
}

function queueLive() {
  if (!live || busy || !pendingLive || liveRequest || liveTimer !== undefined) return;
  const delay = Math.max(0, liveInterval - (performance.now() - lastLiveSend));
  liveTimer = setTimeout(sendLive, delay);
}

async function sendLive() {
  liveTimer = undefined;
  if (!live || busy) return;
  const selected = pendingLive;
  pendingLive = undefined;
  if (!selected) return;
  liveRequest = true;
  lastLiveSend = performance.now();
  note.hidden = true;
  paint();
  try {
    showLight(await requestLight(selected.command), selected);
  } catch (error) {
    clearPendingLive();
    note.textContent = error.message;
    note.hidden = false;
  } finally {
    liveRequest = false;
    paint();
    queueLive();
  }
}

async function sync(command) {
  if (busy || liveRequest) return;
  busy = true;
  const applied = command && command === draft?.command ? draft : undefined;
  if (applied) apply.dataset.sending = 'true';
  if (typeof command?.on === 'boolean') status.textContent = command.on ? 'Turning on…' : 'Turning off…';
  note.hidden = true;
  paint();

  try {
    showLight(await requestLight(command), applied);
  } catch (err) {
    showError(err);
  } finally {
    delete apply.dataset.sending;
    busy = false;
    paint();
    queueLive();
  }
}

function stageAt(x, y, { width, height } = field.getBoundingClientRect()) {
  if (y < horizon) {
    stage(skyAt(x, y), { x: clamp(x, .06, .94), y: clamp(y, .085, horizon - .01) });
    return;
  }
  const point = { x: clamp(x, .06, .94), y: clamp(y, horizon + .055, .93) };
  const level = draft?.command.brightness;
  const command = { rgb: poolAt(point.x, point.y, width, height) };
  if (level !== undefined) command.brightness = level;
  stage(command, point);
}

function selectWell(well) {
  const command = { rgb: well.rgb };
  if (draft?.command.brightness !== undefined) command.brightness = draft.command.brightness;
  stage(command, { x: well.x, y: well.y });
}

function dragTo(event) {
  if (pointer?.id !== event.pointerId || busy) return;
  const rect = field.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (pointer.well && !pointer.moved && Math.hypot(x - pointer.start.x, y - pointer.start.y) < 4) return;
  pointer.moved = true;
  if (pointer.rim) {
    const angle = Math.atan2(y - pointer.center.y, x - pointer.center.x);
    const delta = angle - pointer.angle;
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
    pointer.angle = angle;
    pointer.level = clamp(pointer.level + turn * (brightnessRange.max - brightnessRange.min) / (2 * Math.PI),
      brightnessRange.min, brightnessRange.max);
    const level = Math.round(pointer.level);
    if (Number(brightness.value) !== level) setBrightness(level);
    return;
  }
  stageAt(x / rect.width, reframeY(y / rect.height, divider, horizon), rect);
}

field.addEventListener('pointerdown', event => {
  if (busy || pointer !== undefined || dividerDrag || event.button !== 0 || !event.isPrimary
    || event.target.closest('.brightness, .divider')) return;
  const well = wells[event.target.closest('.well')?.dataset.well];
  const rect = field.getBoundingClientRect();
  const setting = look();
  const center = { x: setting.x * rect.width, y: reframeY(setting.y, horizon, divider) * rect.height };
  const dx = event.clientX - rect.left - center.x;
  const dy = event.clientY - rect.top - center.y;
  const tolerance = event.pointerType === 'touch' ? 12 : 8;
  const rim = !well && Math.abs(Math.hypot(dx, dy) - rimRadius(rect.width, rect.height)) <= tolerance;
  const start = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  pointer = { id: event.pointerId, rim, well, start, center, angle: Math.atan2(dy, dx), level: setting.brightness };
  field.setPointerCapture(pointer.id);
  field.dataset.dragging = 'true';
  if (well) selectWell(well);
  else if (rim) field.dataset.rim = 'true';
  else dragTo(event);
});

function endDrag(event) {
  if (pointer?.id !== event.pointerId) return;
  pointer = undefined;
  delete field.dataset.dragging;
  delete field.dataset.rim;
  redraw();
}

field.addEventListener('pointermove', dragTo);
field.addEventListener('pointerup', event => {
  dragTo(event);
  endDrag(event);
});
field.addEventListener('pointercancel', endDrag);
field.addEventListener('lostpointercapture', endDrag);

field.addEventListener('keydown', event => {
  if (event.target !== field || busy) return;
  const setting = look();
  if (event.key === '+' || event.key === '=' || event.key === '-') {
    event.preventDefault();
    const step = event.key === '-' ? -5 : 5;
    setBrightness(clamp(setting.brightness + step, brightnessRange.min, brightnessRange.max));
    return;
  }
  const delta = { ArrowLeft: [-.035, 0], ArrowRight: [.035, 0], ArrowUp: [0, -.065], ArrowDown: [0, .065] }[event.key];
  if (!delta) return;
  event.preventDefault();
  stageAt(setting.x + delta[0], setting.y + delta[1]);
});

function setBrightness(level) {
  const { x, y } = look();
  stage({ ...draft?.command, brightness: level }, { x, y }, draft?.label, draft?.button);
}

brightness.addEventListener('input', () => setBrightness(Number(brightness.value)));
field.addEventListener('wheel', event => {
  if (busy || dividerDrag || event.ctrlKey || event.target.closest('.brightness, .divider') || !event.deltaY) return;
  event.preventDefault();
  const level = clamp(look().brightness - Math.sign(event.deltaY) * 5, brightnessRange.min, brightnessRange.max);
  setBrightness(level);
}, { passive: false });

apply.addEventListener('click', () => {
  if (!live && draft) void sync(draft.command);
});
previewMode.addEventListener('change', () => {
  if (!previewMode.checked) return;
  stopLive();
  paint();
});
liveMode.addEventListener('change', () => {
  if (!liveMode.checked) return;
  live = true;
  paint();
});
reset.addEventListener('click', () => {
  if (busy) return;
  draft = undefined;
  paint();
  field.focus();
});
power.addEventListener('click', () => {
  if (!confirmed) return;
  if (draft === pendingLive && pendingLive) draft = undefined;
  clearPendingLive();
  void sync({ on: !confirmed.on });
});
refresh.addEventListener('click', () => void sync());

get('custom-color').addEventListener('submit', event => {
  event.preventDefault();
  if (busy) return;
  const input = get('color-code').value.trim();
  const value = /^#?[0-9a-f]{6}$/i.test(input) ? Number.parseInt(input.replace(/^#/, ''), 16) : NaN;
  if (!value) {
    error.textContent = value === 0 ? 'Use Power to turn the light off.' : 'Enter a six-digit color code.';
    error.hidden = false;
    return;
  }
  error.hidden = true;
  stage({ rgb: { r: value >> 16, g: (value >> 8) & 255, b: value & 255 } });
  if (!live) apply.focus();
});

void sync();
