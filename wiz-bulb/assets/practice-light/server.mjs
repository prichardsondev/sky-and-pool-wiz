import { createSocket } from 'node:dgram';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { isIPv4 } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { brightnessRange, colorPresets, isRgb, sameRgb, whiteRange } from './colors.mjs';

const host = '127.0.0.1';
const port = 4317;
const origin = 'http://127.0.0.1:4317';
const bulb = process.env.WIZ_HOST?.trim();
const mode = bulb ? 'real' : 'simulated';
const writable = !bulb || process.env.WIZ_ALLOW_WRITES === '1';
const supportsColor = !bulb || process.env.WIZ_RGB === '1';
let simulated = { on: false, rgb: null, temperatureKelvin: null };
let pending = Promise.resolve();

if (process.env.WIZ_HOST !== undefined && !isPrivateAddress(bulb)) {
  throw new Error('WIZ_HOST must be the private IPv4 address of the selected WiZ bulb.');
}

function isPrivateAddress(address) {
  if (!isIPv4(address)) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

class BulbTimeout extends Error {}

function askBulb(method, params = {}) {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4');
    let settled = false;
    const timeout = setTimeout(() => {
      finish(new BulbTimeout('The bulb did not answer. Check that the lamp switch is on, then try Refresh status.'));
    }, 1500);

    function finish(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      socket.close();
      if (error) reject(error);
      else resolve(result);
    }

    socket.once('error', finish);
    socket.on('message', message => {
      try {
        const reply = JSON.parse(message);
        if (reply.method !== method) return;
        if (reply.error || !reply.result) throw new Error('The WiZ bulb rejected the request.');
        finish(null, reply.result);
      } catch (error) {
        finish(error);
      }
    });

    // A connected UDP socket receives replies only from this bulb's address and port.
    socket.connect(38899, bulb, () => {
      socket.send(JSON.stringify({ method, params }), error => {
        if (error) finish(error);
      });
    });
  });
}

async function readBulb() {
  const result = await askBulb('getPilot').catch(error => {
    if (!(error instanceof BulbTimeout)) throw error;
    return askBulb('getPilot');
  });
  if (typeof result.state !== 'boolean') throw new Error('The bulb did not report an on/off state.');

  const { state, sceneId, r, g, b, temp, w, c, dimming } = result;
  const staticColor = sceneId === undefined || sceneId === 0;
  const temperatureKelvin = staticColor && Number.isInteger(temp) && temp > 0 ? temp : null;
  const rgb = staticColor && !temperatureKelvin && !w && !c && isRgb({ r, g, b })
    ? { r, g, b }
    : null;
  const brightness = Number.isInteger(dimming) && dimming >= 1 && dimming <= 100 ? { brightness: dimming } : {};
  return { on: state, rgb, temperatureKelvin, ...brightness };
}

function requestedState(command) {
  if (typeof command.on === 'boolean') return { on: command.on };
  const target = { on: true };
  const color = command.preset ? colorPresets[command.preset] : command;
  if (color.rgb || color.temperatureKelvin) {
    target.rgb = color.rgb ?? null;
    target.temperatureKelvin = color.temperatureKelvin ?? null;
  }
  if (command.brightness !== undefined) target.brightness = command.brightness;
  return target;
}

function matches(observed, target) {
  if (observed.on !== target.on) return false;
  if (target.brightness !== undefined && observed.brightness !== target.brightness) return false;
  if (target.rgb) return sameRgb(observed.rgb, target.rgb);
  return !target.temperatureKelvin || observed.temperatureKelvin === target.temperatureKelvin;
}

async function setBulb(target) {
  const params = { state: target.on };
  if (target.rgb) Object.assign(params, target.rgb, { c: 0, w: 0 });
  if (target.temperatureKelvin) params.temp = target.temperatureKelvin;
  if (target.brightness !== undefined) params.dimming = target.brightness;

  try {
    const result = await askBulb('setPilot', params);
    if (result.success !== true) throw new Error('The bulb did not accept the change.');
  } catch (error) {
    if (!(error instanceof BulbTimeout)) throw error;
    // The command may have reached the bulb even when its reply did not.
  }
}

async function updateLight(command) {
  const target = command ? requestedState(command) : undefined;
  if (!bulb) {
    if (target) simulated = { ...simulated, ...target };
    return { mode, supportsColor, ...simulated };
  }

  let observed = await readBulb();
  if (target && !matches(observed, target)) {
    await setBulb(target);
    observed = await readBulb();
    if (!matches(observed, target)) {
      await delay(250);
      observed = await readBulb();
    }
    if (!matches(observed, target)) throw new Error('The bulb reported a different setting after the change.');
  }
  return { mode, supportsColor, ...observed };
}

function queueUpdate(command) {
  const result = pending.then(() => updateLight(command));
  pending = result.catch(() => {});
  return result;
}

function send(response, status, body, type = 'application/json; charset=utf-8') {
  response.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readCommand(request) {
  if (request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return null;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 256) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const keys = Object.keys(body);
    if (keys.length === 1 && typeof body.on === 'boolean') return body;
    if ('brightness' in body && !withinRange(body.brightness, brightnessRange)) return null;
    const color = keys.filter(key => key !== 'brightness');
    if (!color.length && keys.length === 1) return body;
    if (color.length !== 1) return null;
    if (isRgb(body.rgb) || withinRange(body.temperatureKelvin, whiteRange)) return body;
    if (typeof body.preset === 'string' && Object.hasOwn(colorPresets, body.preset)) return body;
  } catch {
    // The caller receives the same validation message for malformed JSON.
  }
  return null;
}

function withinRange(value, { min, max }) {
  return Number.isInteger(value) && value >= min && value <= max;
}

const page = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
  .replace('{{WRITABLE}}', String(writable));
const assets = new Map([
  ['/', { content: page, type: 'text/html; charset=utf-8' }],
  ['/page.css', { content: readFileSync(new URL('./page.css', import.meta.url)), type: 'text/css; charset=utf-8' }],
  ['/page.mjs', { content: readFileSync(new URL('./page.mjs', import.meta.url)), type: 'text/javascript; charset=utf-8' }],
  ['/light-api.mjs', { content: readFileSync(new URL('./light-api.mjs', import.meta.url)), type: 'text/javascript; charset=utf-8' }],
  ['/colors.mjs', { content: readFileSync(new URL('./colors.mjs', import.meta.url)), type: 'text/javascript; charset=utf-8' }],
  ['/light-field.mjs', { content: readFileSync(new URL('./light-field.mjs', import.meta.url)), type: 'text/javascript; charset=utf-8' }],
]);

const server = createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (request, response) => {
  try {
    if (request.headers.host !== host + ':' + port) {
      return send(response, 403, { error: 'Open this lab at ' + origin + '.' });
    }

    const asset = assets.get(request.url);
    if (asset && request.method === 'GET') return send(response, 200, asset.content, asset.type);
    if (request.url !== '/light') return send(response, 404, { error: 'Page not found.' });
    if (request.method === 'GET') return send(response, 200, await queueUpdate());
    if (request.method !== 'PUT') {
      response.setHeader('Allow', 'GET, PUT');
      return send(response, 405, { error: 'Use GET to read or PUT to change the light.' });
    }

    if (request.headers.origin !== origin) {
      return send(response, 403, { error: 'Open the lab page to change the light.' });
    }
    if (!writable) return send(response, 403, { error: 'Real-bulb controls are off. Status reads are available.' });
    const command = await readCommand(request);
    if (!command) return send(response, 400, { error: 'Use a valid power, color, white temperature, or brightness setting.' });
    if ((command.rgb || command.preset || command.temperatureKelvin) && !supportsColor) {
      return send(response, 409, { error: 'Color controls are unavailable for this bulb.' });
    }
    return send(response, 200, await queueUpdate(command));
  } catch (error) {
    if (!response.destroyed) send(response, 502, { error: error.message });
  }
});

server.listen(port, host, () => {
  console.log('Open ' + origin + ' in your browser. Press Ctrl+C here to stop the lab.');
  console.log(bulb ? (writable ? 'Real bulb controls enabled.' : 'Real bulb status only.') : 'Simulated light.');
});
