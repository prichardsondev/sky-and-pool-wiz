import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { colorPresets } from './colors.mjs';

const origin = 'http://127.0.0.1:4317';

async function callLight(command) {
  try {
    const options = command === undefined ? {} : {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(command),
    };
    const response = await fetch(origin + '/light', { ...options, signal: AbortSignal.timeout(12000) });
    const result = await response.json();
    if (!response.ok) return { isError: true, content: [{ type: 'text', text: result.error }] };
    return {
      structuredContent: result,
      content: [{ type: 'text', text: JSON.stringify(result) }],
    };
  } catch {
    return { isError: true, content: [{ type: 'text', text: 'Could not read a response from the local light server. Check that it is running.' }] };
  }
}

serveStdio(() => {
  const server = new McpServer({ name: 'practice-light', version: '1.0.0' });
  server.registerTool('get_light', {
    description: 'Read the confirmed power and color settings of Practice Light, and whether color controls are available.',
    annotations: { readOnlyHint: true },
  }, () => callLight());
  server.registerTool('set_light', {
    description: 'Set Practice Light on or off after an explicit request. Returns the confirmed result.',
    inputSchema: z.object({ on: z.boolean() }),
    annotations: { destructiveHint: false, idempotentHint: true },
  }, ({ on }) => callLight({ on }));
  const channel = z.number().int().min(0).max(255);
  server.registerTool('set_color', {
    description: 'Set an explicitly requested RGB color or named preset for Practice Light. Applying color turns the light on.',
    inputSchema: z.strictObject({
      rgb: z.strictObject({ r: channel, g: channel, b: channel }).optional(),
      preset: z.enum(Object.keys(colorPresets)).optional(),
    }).refine(({ rgb, preset }) => Boolean(rgb) !== Boolean(preset), 'Choose one RGB color or preset.'),
    annotations: { destructiveHint: false, idempotentHint: true },
  }, command => callLight(command));
  return server;
});
