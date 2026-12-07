import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { get } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { chromium } from 'playwright-core';
import { rimRadius } from './light-field.mjs';

const origin = 'http://127.0.0.1:4317';
const serverFile = fileURLToPath(new URL('./server.mjs', import.meta.url));
const mcpFile = fileURLToPath(new URL('./mcp.mjs', import.meta.url));
const env = { ...process.env };
delete env.WIZ_HOST;
delete env.WIZ_ALLOW_WRITES;
delete env.WIZ_RGB;
const server = spawn(process.execPath, [serverFile], { env, stdio: ['ignore', 'pipe', 'inherit'] });
let output = '';
server.stdout.on('data', chunk => { output += chunk; });

const client = new Client({ name: 'practice-light-test', version: '1.0.0' });
let browser;

async function request(method = 'GET', body, requestOrigin = origin) {
  return fetch(origin + '/light', {
    method,
    headers: { 'Content-Type': 'application/json', Origin: requestOrigin },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
}

function expected(on, rgb = null, temperatureKelvin = null, brightness) {
  const state = { mode: 'simulated', supportsColor: true, on, rgb, temperatureKelvin };
  if (brightness !== undefined) state.brightness = brightness;
  return state;
}

const red = { r: 255, g: 0, b: 0 };
const green = { r: 0, g: 255, b: 0 };
const custom = { r: 36, g: 104, b: 172 };

async function observed(on, rgb, temperatureKelvin, brightness) {
  const response = await request();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), expected(on, rgb, temperatureKelvin, brightness));
}

async function tool(name, args, on, rgb, temperatureKelvin, brightness) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, JSON.stringify(result.content));
  assert.deepEqual(result.structuredContent, expected(on, rgb, temperatureKelvin, brightness));
}

try {
  for (let attempt = 0; attempt < 80 && !output.includes('Simulated light.'); attempt += 1) {
    if (server.exitCode !== null) throw new Error('The simulated server could not start. Check whether port 4317 is already in use.');
    await delay(50);
  }
  assert.match(output, /Simulated light\./);
  await observed(false);
  const write = await request('PUT', { on: true });
  assert.equal(write.status, 200);
  assert.deepEqual(await write.json(), expected(true));
  await observed(true);
  const badCommands = [
    { on: 'false' }, { on: false, extra: true }, {}, null,
    { rgb: { r: 0, g: 0, b: 0 } }, { rgb: { r: 256, g: 0, b: 0 } },
    { rgb: { r: 10, g: 0.5, b: 0 } }, { rgb: { r: 2, g: 2 } },
    { preset: 'constructor' }, { preset: 'rainbow' }, { on: false, rgb: green },
    { brightness: 9 }, { brightness: 101 }, { brightness: 54.1 }, { on: false, brightness: 55 },
    { temperatureKelvin: 2100 }, { temperatureKelvin: 6600 }, { temperatureKelvin: 3000, rgb: green },
    { brightness: 55, extra: true }, { preset: 'constructor', brightness: 50 },
  ];
  for (const invalid of badCommands) {
    assert.equal((await request('PUT', invalid)).status, 400);
  }
  assert.equal((await request('PUT', { on: false }, 'https://example.test')).status, 403);
  const wrongHostStatus = await new Promise((resolve, reject) => {
    get(origin + '/light', { headers: { Host: 'wrong.example' } }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(wrongHostStatus, 403);
  await observed(true);
  const preset = await request('PUT', { preset: 'red' });
  assert.equal(preset.status, 200);
  assert.deepEqual(await preset.json(), expected(true, red));
  await observed(true, red);
  console.log('HTTP passed: power, color preset, bad input, foreign origin and unexpected Host.');

  await client.connect(new StdioClientTransport({ command: process.execPath, args: [mcpFile] }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(entry => entry.name).sort(), ['get_light', 'set_color', 'set_light']);
  await tool('get_light', {}, true, red);
  const invalidMcp = await client.callTool({ name: 'set_light', arguments: { on: 'false' } });
  assert.equal(invalidMcp.isError, true);
  const mixedMcp = await client.callTool({ name: 'set_color', arguments: { rgb: green, preset: 'amber' } });
  assert.equal(mixedMcp.isError, true);

  if (process.env.TEST_CHROME) {
    browser = await chromium.launch({ executablePath: process.env.TEST_CHROME });
    const page = await browser.newPage({ viewport: { width: 1120, height: 760 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.locator('#status').filter({ hasText: /^On$/ }).waitFor();
    const previewMode = page.getByRole('radio', { name: 'Preview', exact: true });
    const liveMode = page.getByRole('radio', { name: 'Live', exact: true });
    assert.equal(await previewMode.isChecked(), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'power');
    await previewMode.press('ArrowRight');
    assert.equal(await liveMode.isChecked(), true);
    await liveMode.press('ArrowLeft');
    assert.equal(await previewMode.isChecked(), true);
    const power = page.getByRole('switch', { name: 'Power' });
    const powerError = 'The bulb did not respond.';
    await page.route(origin + '/light', route => {
      if (route.request().method() !== 'PUT') return route.continue();
      return route.fulfill({ status: 502, json: { error: powerError } });
    });
    await power.press('Space');
    await page.locator('#note').filter({ hasText: powerError }).waitFor();
    assert.equal(await power.isEnabled(), true);
    assert.equal(await power.getAttribute('aria-checked'), 'true');
    await page.unroute(origin + '/light');
    await power.press('Space');
    await page.locator('#status').filter({ hasText: /^Off$/ }).waitFor();
    await page.locator('#note').waitFor({ state: 'hidden' });

    const field = page.locator('#field');
    const swatch = page.locator('#preview-swatch');
    const previewStatus = page.locator('#preview-status');
    const set = page.getByRole('button', { name: 'Set light' });
    const readSwatch = () => swatch.evaluate(el => el.style.getPropertyValue('--swatch'));
    async function drag(fromX, fromY, toX, toY) {
      await field.scrollIntoViewIfNeeded();
      const fieldBox = await field.boundingBox();
      await page.mouse.move(fieldBox.x + fieldBox.width * fromX, fieldBox.y + fieldBox.height * fromY);
      await page.mouse.down();
      const first = await readSwatch();
      await page.mouse.move(fieldBox.x + fieldBox.width * toX, fieldBox.y + fieldBox.height * toY, { steps: 9 });
      assert.notEqual(await readSwatch(), first);
      assert.equal(await field.getAttribute('data-dragging'), 'true');
      await page.waitForFunction(([x, y]) => {
        const canvas = document.getElementById('glow');
        const { data } = canvas.getContext('2d').getImageData(Math.round(canvas.width * x), Math.round(canvas.height * y), 1, 1);
        return data[3] >= 150;
      }, [toX, toY]);
      await page.mouse.up();
      assert.equal(await field.getAttribute('data-dragging'), null);
    }

    await drag(.18, .72, .69, .82);
    await previewStatus.filter({ hasText: /^Preview · #[0-9A-F]{6}$/ }).waitFor();
    const divider = page.getByRole('separator', { name: 'Sky and pool divider' });
    const beforeResize = await readSwatch();
    const originalDivider = await divider.boundingBox();
    const dividerX = originalDivider.x + originalDivider.width / 2;
    const dividerY = originalDivider.y + originalDivider.height / 2;
    const glacier = page.getByRole('button', { name: 'Glacier', exact: true });
    const initialWellY = (await glacier.boundingBox()).y;
    await page.mouse.move(dividerX, dividerY);
    await page.mouse.down();
    await page.mouse.move(dividerX, dividerY + 58, { steps: 5 });
    await page.mouse.up();
    assert.ok(Number(await divider.getAttribute('aria-valuenow')) > 47);
    assert.ok((await glacier.boundingBox()).y > initialWellY);
    assert.equal(await readSwatch(), beforeResize);
    await page.mouse.move(dividerX, dividerY + 58);
    await page.mouse.down();
    await page.mouse.move(dividerX, dividerY, { steps: 5 });
    await page.mouse.up();
    assert.equal(await divider.getAttribute('aria-valuenow'), '47');
    await tool('get_light', {}, false, red);
    const codeValue = Number.parseInt((await readSwatch()).slice(1), 16);
    const mixed = { r: codeValue >> 16, g: (codeValue >> 8) & 255, b: codeValue & 255 };
    await set.click();
    await previewStatus.filter({ hasText: /^Current light$/ }).waitFor();
    await tool('get_light', {}, true, mixed);

    await page.getByRole('button', { name: 'Ember', exact: true }).click();
    assert.equal(await readSwatch(), '#ff4d1a');
    await tool('get_light', {}, true, mixed);

    await drag(.23, .30, .55, .23);
    await previewStatus.filter({ hasText: /^Preview · [0-9]+ K$/ }).waitFor();
    const temperature = Number((await previewStatus.textContent()).match(/[0-9]+/)[0]);
    const level = Number(await page.getByLabel('Brightness').inputValue());
    await tool('get_light', {}, true, mixed);
    await set.click();
    await previewStatus.filter({ hasText: /^Current light$/ }).waitFor();
    await tool('get_light', {}, true, null, temperature, level);

    const brightness = page.getByLabel('Brightness');
    await field.scrollIntoViewIfNeeded();
    const skyBox = await field.boundingBox();
    const ring = rimRadius(skyBox.width, skyBox.height);
    const centerX = skyBox.x + skyBox.width * .55;
    const centerY = skyBox.y + skyBox.height * .23;
    await page.mouse.move(centerX + ring, centerY);
    await page.mouse.down();
    assert.equal(await field.getAttribute('data-rim'), 'true');
    await page.mouse.move(centerX, centerY + ring, { steps: 6 });
    await page.mouse.up();
    const turned = Number(await brightness.inputValue());
    assert.ok(turned > level);
    await tool('get_light', {}, true, null, temperature, level);

    await brightness.press('ArrowLeft');
    const dimmed = Number(await brightness.inputValue());
    assert.equal(dimmed, turned - 1);
    await tool('get_light', {}, true, null, temperature, level);
    await set.click();
    await previewStatus.filter({ hasText: /^Current light$/ }).waitFor();
    await tool('get_light', {}, true, null, temperature, dimmed);

    await page.getByRole('button', { name: 'Warm white', exact: true }).click();
    await previewStatus.filter({ hasText: /Preview · Warm white/ }).waitFor();
    await tool('get_light', {}, true, null, temperature, dimmed);
    await set.click();
    await previewStatus.filter({ hasText: /^Current light$/ }).waitFor();
    await tool('get_light', {}, true, null, 2700, dimmed);

    await page.getByRole('button', { name: 'Ocean', exact: true }).click();
    await previewStatus.filter({ hasText: /Preview · Ocean/ }).waitFor();
    await tool('get_light', {}, true, null, 2700, dimmed);
    await page.getByRole('button', { name: 'Reset', exact: true }).click();
    await previewStatus.filter({ hasText: /^Current light$/ }).waitFor();
    assert.equal(Number(await brightness.inputValue()), dimmed);
    await field.press('ArrowRight');
    await previewStatus.filter({ hasText: /^Preview · [0-9]+ K$/ }).waitFor();
    await tool('get_light', {}, true, null, 2700, dimmed);

    await page.getByText('Presets and exact color', { exact: true }).click();
    const code = page.getByLabel('Color code');
    await code.fill('#2468ac');
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await tool('get_light', {}, true, null, 2700, dimmed);
    await set.click();
    await previewStatus.filter({ hasText: /^Current light$/ }).waitFor();
    await tool('get_light', {}, true, custom, null, dimmed);

    await tool('set_color', { rgb: { r: 255, g: 70, b: 215 } }, true, { r: 255, g: 70, b: 215 }, null, dimmed);
    await page.getByRole('button', { name: 'Refresh status' }).click();
    await page.waitForFunction(() => document.querySelector('#preview-swatch').style.getPropertyValue('--swatch') === '#ff46d7');
    await page.getByText('Presets and exact color', { exact: true }).click();
    await drag(.38, .60, .74, .79);
    if (process.env.TEST_SCREENSHOT_DIR) {
      await page.screenshot({ path: process.env.TEST_SCREENSHOT_DIR + '/desktop.png', fullPage: true });
    }

    const phone = await browser.newPage({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
    phone.on('pageerror', error => errors.push(error.message));
    await phone.goto(origin);
    await phone.getByRole('group', { name: 'Sky and pool' }).waitFor();
    await phone.getByRole('button', { name: 'Glacier', exact: true }).tap();
    assert.equal(await phone.locator('#preview-swatch').evaluate(el => el.style.getPropertyValue('--swatch')), '#00c2ff');
    const phoneField = await phone.locator('#field').boundingBox();
    const touch = await phone.context().newCDPSession(phone);
    const point = (x, y) => ({ x: phoneField.x + phoneField.width * x, y: phoneField.y + phoneField.height * y });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(.26, .62)] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.56, .72)] });
    await phone.locator('#preview-status').filter({ hasText: /^Preview · #[0-9A-F]{6}$/ }).waitFor();
    assert.equal(await phone.locator('#field').getAttribute('data-dragging'), 'true');
    await phone.waitForFunction(() => {
      const canvas = document.getElementById('glow');
      return canvas.getContext('2d').getImageData(Math.round(canvas.width * .56), Math.round(canvas.height * .72), 1, 1).data[3] >= 150;
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const phoneDivider = phone.getByRole('separator', { name: 'Sky and pool divider' });
    const phoneColor = await phone.locator('#preview-swatch').evaluate(el => el.style.getPropertyValue('--swatch'));
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(.5, .47)] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(.5, .54)] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await phoneDivider.getAttribute('aria-valuenow'), '54');
    assert.equal(await phone.locator('#preview-swatch').evaluate(el => el.style.getPropertyValue('--swatch')), phoneColor);
    await tool('get_light', {}, true, { r: 255, g: 70, b: 215 }, null, dimmed);
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 360);
    assert.equal(await phone.locator('#scenes').evaluate(el => el.scrollWidth > el.clientWidth), true);
    assert.deepEqual(errors, []);
    if (process.env.TEST_SCREENSHOT_DIR) {
      await phone.screenshot({ path: process.env.TEST_SCREENSHOT_DIR + '/mobile.png', fullPage: true });
    }
    const phoneModes = phone.getByRole('group', { name: 'Color mode' });
    await phoneModes.getByText('Live', { exact: true }).tap();
    assert.equal(await phoneModes.getByRole('radio', { name: 'Live' }).isChecked(), true);
    await phoneModes.getByText('Preview', { exact: true }).tap();
    assert.equal(await phoneModes.getByRole('radio', { name: 'Preview' }).isChecked(), true);

    const modePicker = page.getByRole('group', { name: 'Color mode' });
    await modePicker.getByText('Live', { exact: true }).click();
    assert.equal(await liveMode.isChecked(), true);
    await previewStatus.filter({ hasText: /^Live · Adjust to send$/ }).waitFor();
    assert.equal(await page.locator('#mode-hint').textContent(), 'Drag to change the bulb as you go.');
    await set.waitFor({ state: 'hidden' });
    await divider.press('ArrowUp');
    assert.ok(Number(await divider.getAttribute('aria-valuenow')) < 47);
    await divider.press('ArrowDown');
    assert.equal(await divider.getAttribute('aria-valuenow'), '47');
    await tool('get_light', {}, true, { r: 255, g: 70, b: 215 }, null, dimmed);

    await page.route(origin + '/light', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      await route.fulfill({ status: 502, json: { error: 'The bulb reported a different setting after the change.' } });
    });
    await page.getByRole('button', { name: 'Ember', exact: true }).click();
    await previewStatus.filter({ hasText: /^Live · Change unconfirmed$/ }).waitFor();
    assert.equal(await liveMode.isChecked(), true);
    await page.unroute(origin + '/light');
    await tool('get_light', {}, true, { r: 255, g: 70, b: 215 }, null, dimmed);
    await field.scrollIntoViewIfNeeded();
    const fieldBox = await field.boundingBox();
    const previousLive = page.waitForResponse(response => response.url() === origin + '/light'
      && response.request().method() === 'PUT' && response.ok());
    await page.mouse.move(fieldBox.x + fieldBox.width * .28, fieldBox.y + fieldBox.height * .79);
    await page.mouse.down();
    const firstLive = await (await previousLive).json();
    assert.equal(await field.getAttribute('data-dragging'), 'true');
    assert.notDeepEqual(firstLive.rgb, { r: 255, g: 70, b: 215 });
    await tool('get_light', {}, true, firstLive.rgb, null, dimmed);

    await page.mouse.move(fieldBox.x + fieldBox.width * .77, fieldBox.y + fieldBox.height * .71, { steps: 4 });
    const finalLiveHex = await readSwatch();
    await page.mouse.up();
    const confirmedHex = state => !state.rgb ? '' : '#' + ['r', 'g', 'b']
      .map(channel => state.rgb[channel].toString(16).padStart(2, '0')).join('');
    let finalLive;
    for (let attempt = 0; attempt < 35; attempt++) {
      finalLive = await (await request()).json();
      if (confirmedHex(finalLive) === finalLiveHex) break;
      await delay(25);
    }
    assert.equal(confirmedHex(finalLive), finalLiveHex);
    await page.waitForFunction(hex => document.querySelector('#preview-status').textContent === 'Live · ' + hex.toUpperCase()
      && !document.querySelector('#refresh').disabled, finalLiveHex);
    await tool('get_light', {}, true, finalLive.rgb, null, dimmed);

    await modePicker.getByText('Preview', { exact: true }).click();
    assert.equal(await previewMode.isChecked(), true);
    await set.waitFor({ state: 'visible' });
    await drag(.72, .76, .20, .68);
    await tool('get_light', {}, true, finalLive.rgb, null, dimmed);
    console.log('Browser and MCP passed: power retry, live and manual modes, sky, pool, brightness, touch, presets, and keyboard.');
  } else {
    await request('PUT', { on: false });
    await tool('get_light', {}, false, red);
    await tool('set_light', { on: true }, true, red);
    await tool('set_color', { rgb: custom }, true, custom);
    await observed(true, custom);
    await tool('set_color', { preset: 'warm-white' }, true, null, 2700);
    await observed(true, null, 2700);
    console.log('MCP passed against HTTP in both directions. Set TEST_CHROME to run the browser checks.');
  }
} finally {
  await browser?.close();
  await client.close();
  if (server.exitCode === null && server.signalCode === null) {
    const exit = once(server, 'exit');
    server.kill();
    await exit;
  }
}
