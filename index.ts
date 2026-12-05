import type { ExtensionAPI, ExtensionContext } from '@mariozechner/pi-coding-agent';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { networkInterfaces, homedir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';

export function suspendMachine(): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('systemctl', ['suspend'], { timeout: 15000, maxBuffer: 8192 }, error => error ? reject(error) : resolve());
  });
}

export function readPreferences(file = join(homedir(), '.pi/mini-mirror/settings.json')): Record<string, unknown> {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid mirror settings');
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}
export function validFontSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 6 && value <= 28;
}
function saveFontSize(fontSize: number) {
  const dir = join(homedir(), '.pi/mini-mirror'), file = join(dir, 'settings.json');
  const preferences = { ...readPreferences(file), fontSize };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `settings.${process.pid}.tmp`);
  writeFileSync(temp, JSON.stringify(preferences, null, 2) + '\n', { mode: 0o600 });
  renameSync(temp, file);
}

type ImageAttachment = { type: 'image'; mimeType: string; data: string };
export type MirrorMessage = { id: string; role: string; text: string; name?: string; state?: string; streaming?: boolean; attachments?: ImageAttachment[] };
function isImage(block: any): block is ImageAttachment {
  return block?.type === 'image' && ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(block.mimeType)
    && typeof block.data === 'string' && block.data.length > 0;
}
function browserMessage({ attachments, ...message }: MirrorMessage, session: string | undefined) {
  if (!attachments?.length || !session) return message;
  return { ...message, images: attachments.map((_, i) => '/image?' + new URLSearchParams({ session, id: message.id, index: String(i) })) };
}
type Message = { role: string; customType?: string; display?: boolean; timestamp?: number; content?: unknown; toolCallId?: string; toolName?: string; isError?: boolean; errorMessage?: string };
export function textContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(b => b.type === 'text' ? b.text : b.type === 'image' ? '[Image]' : '').filter(Boolean).join('\n');
}
export function normalize(message: Message, streaming = false): MirrorMessage[] {
  const id = `${message.role}:${message.timestamp}`;
  if (message.role === 'toolResult') return [{ id: `tool:${message.toolCallId}`, role: 'tool', name: message.toolName, text: textContent(message.content), state: message.isError ? 'error' : 'completed' }];
  if (message.role === 'custom' && message.customType === 'echo-context' && message.display === true) {
    return [{ id, role: 'echo-context', text: textContent(message.content) }];
  }
  if (message.role !== 'user' && message.role !== 'assistant') return [];
  const blocks = Array.isArray(message.content) ? message.content : undefined;
  const attachments = message.role === 'user' ? blocks?.filter(isImage) : undefined;
  const text = textContent(attachments?.length ? blocks?.filter(block => !isImage(block)) : message.content);
  const result: MirrorMessage[] = [{ id, role: message.role, text: text || message.errorMessage || '', streaming, ...(attachments?.length ? { attachments } : {}) }];
  if (Array.isArray(message.content)) for (const block of message.content) {
    if (block.type === 'toolCall') result.push({ id: `tool:${block.id}`, role: 'tool', name: block.name, text: JSON.stringify(block.arguments, null, 2), state: 'pending' });
  }
  return result;
}
export function accessURL(port = 8000): string {
  const ips = Object.values(networkInterfaces()).flat().filter(x => x && x.family === 'IPv4' && !x.internal).map(x => x!.address);
  const privateIP = ips.find(ip => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip));
  return `http://${privateIP || 'localhost'}:${port}`;
}
type Runtime = { transition?: Promise<void>; server?: Server; clients: Set<ServerResponse>; binding?: { pi: ExtensionAPI; ctx: ExtensionContext }; temporary: Map<string, MirrorMessage>; heartbeat?: ReturnType<typeof setInterval>; echoPoll?: ReturnType<typeof setInterval> };
// Session replacement recreates extensions. Only the transport survives; no session history is cached.
const key = Symbol.for('pi-mini-mirror.transport.v1');
const globals = globalThis as typeof globalThis & { [key]?: Runtime };

export default function mirror(pi: ExtensionAPI) {
  pi.registerFlag('mirror', { description: 'Start the trusted-LAN mirror automatically', type: 'boolean', default: false });
  const runtime: Runtime = globals[key] ??= { clients: new Set(), temporary: new Map() };
  const send = (client: ServerResponse, event: string, data: unknown) => {
    if (client.destroyed || client.writableLength > 1024 * 1024) { client.destroy(); runtime.clients.delete(client); return; }
    client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const broadcast = (event: string, data: unknown) => { for (const client of runtime.clients) send(client, event, data); };
  const snapshot = () => {
    const binding = runtime.binding;
    const messages = new Map<string, MirrorMessage>();
    if (binding) for (const entry of binding.ctx.sessionManager.getBranch()) {
      if (entry.type === 'message') {
        for (const m of normalize(entry.message)) messages.set(m.id, m);
      } else if (entry.type === 'custom_message') {
        for (const m of normalize({ ...entry, role: 'custom' })) {
          const id = `custom:${entry.id}`;
          messages.set(id, { ...m, id });
        }
      }
    }
    for (const [id, m] of runtime.temporary) messages.set(id, m);
    return { session: binding?.ctx.sessionManager.getSessionId(), messages: [...messages.values()], busy: binding ? !binding.ctx.isIdle() : false };
  };
  const browserSnapshot = () => {
    const state = snapshot();
    return { ...state, messages: state.messages.map(message => browserMessage(message, state.session)) };
  };
  // Context-only appends are saved by Pi without an extension message event.
  const echoRows = () => {
    const ctx = runtime.binding?.ctx;
    const rows = new Map<string, MirrorMessage>();
    for (const entry of ctx?.sessionManager.getBranch() ?? []) {
      if (entry.type !== 'custom_message') continue;
      for (const m of normalize({ ...entry, role: 'custom' })) {
        const id = `custom:${entry.id}`;
        rows.set(`${ctx!.sessionManager.getSessionId()}:${id}`, { ...m, id });
      }
    }
    return rows;
  };
  let sentEcho = new Map<string, MirrorMessage>();
  const modelsFor = (ctx: ExtensionContext) => ctx.scopedModels?.length ? ctx.scopedModels.map(entry => entry.model) : ctx.modelRegistry.getAvailable();
  const settings = () => {
    const ctx = runtime.binding?.ctx;
    const fontSize = readPreferences().fontSize;
    return { fontSize: validFontSize(fontSize) ? fontSize : 16,
      models: ctx ? modelsFor(ctx).map(model => ({ id: `${model.provider}/${model.id}`, name: model.name })) : [],
      model: ctx?.model ? `${ctx.model.provider}/${ctx.model.id}` : '', busy: ctx ? !ctx.isIdle() : true };
  };
  pi.on('model_select', (_event, ctx) => { runtime.binding = { pi, ctx }; broadcast('settings', settings()); });
  // Serialize transport changes across commands and extension instances. A failed
  // transition must not prevent subsequent starts or stops from running.
  const transition = (action: () => Promise<void>) => {
    const pending = (runtime.transition ?? Promise.resolve()).then(action);
    runtime.transition = pending.catch(() => {});
    return pending;
  };
  const stopNow = async () => {
    broadcast('stopped', {});
    for (const c of runtime.clients) c.end();
    runtime.clients.clear();
    clearInterval(runtime.heartbeat);
    clearInterval(runtime.echoPoll);
    const server = runtime.server;
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); });
    runtime.server = undefined;
  };
  const stop = () => transition(stopNow);
  pi.on('session_start', async (event, ctx) => {
    runtime.binding = { pi, ctx }; runtime.temporary.clear();
    broadcast('snapshot', browserSnapshot());
    if (pi.getFlag('mirror') && ['startup', 'reload'].includes(event.reason)) await runMirror('', ctx);
  });
  pi.on('session_shutdown', async (event) => {
    runtime.binding = undefined; runtime.temporary.clear();
    if (['new', 'resume', 'fork'].includes(event.reason)) broadcast('snapshot', browserSnapshot());
    else await stop();
  });
  pi.on('session_tree', (_e, ctx) => { runtime.binding = { pi, ctx }; runtime.temporary.clear(); broadcast('snapshot', browserSnapshot()); });
  const messageEvent = (e: { message: Message }, ctx: ExtensionContext, complete: boolean) => {
    runtime.binding = { pi, ctx };
    if (e.message.role === 'custom') return;
    const streaming = !complete && e.message.role === 'assistant';
    for (const m of normalize(e.message, streaming)) {
      // Tool lifecycle owns running/result updates; assistant updates only introduce calls.
      if (m.role === 'tool' && runtime.temporary.has(m.id) && m.state === 'pending') continue;
      const previous = runtime.temporary.get(m.id);
      if (previous && previous.text === m.text && previous.streaming === m.streaming && previous.state === m.state
        && previous.attachments?.length === m.attachments?.length
        && (!m.attachments || m.attachments.every((image, i) => image.data === previous.attachments?.[i]?.data && image.mimeType === previous.attachments?.[i]?.mimeType))) continue;
      runtime.temporary.set(m.id, m);
      broadcast('update', browserMessage(m, ctx.sessionManager.getSessionId()));
    }
  };
  pi.on('message_start', (e, ctx) => messageEvent(e, ctx, false));
  pi.on('message_update', (e, ctx) => messageEvent(e, ctx, false));
  pi.on('message_end', (e, ctx) => messageEvent(e, ctx, true));
  pi.on('tool_execution_start', (e) => {
    const m: MirrorMessage = { id: `tool:${e.toolCallId}`, role: 'tool', name: e.toolName, text: JSON.stringify(e.args, null, 2), state: 'running' };
    runtime.temporary.set(m.id, m); broadcast('update', m);
  });
  pi.on('tool_execution_end', e => {
    const m: MirrorMessage = { id: `tool:${e.toolCallId}`, role: 'tool', name: e.toolName, text: textContent(e.result.content), state: e.isError ? 'error' : 'completed' };
    runtime.temporary.set(m.id, m); broadcast('update', m);
  });
  pi.on('turn_end', () => { runtime.temporary.clear(); });
  pi.on('agent_start', (_e, ctx) => { runtime.binding = { pi, ctx }; broadcast('status', { busy: true }); });
  pi.on('agent_settled', (_e, ctx) => { runtime.binding = { pi, ctx }; runtime.temporary.clear(); broadcast('snapshot', browserSnapshot()); });

  const runMirror = (args: string, ctx: ExtensionContext) => transition(async () => {
      if (args.trim() === 'stop') { await stopNow(); ctx.ui.notify('Mirror stopped', 'info'); return; }
      if (args.trim()) { ctx.ui.notify('Usage: /mirror [stop]', 'warning'); return; }
      runtime.binding = { pi, ctx };
      if (!runtime.server) {
        try {
          const assets = new Map([
            ['/', ['text/html; charset=utf-8', readFileSync(new URL('./index.html', import.meta.url))]],
            ...['markdown-it.js', 'highlight.js', 'highlight.css'].map(name => [`/assets/${name}`, [name.endsWith('.css') ? 'text/css' : 'text/javascript', readFileSync(new URL(`./assets/${name}`, import.meta.url))]]),
          ] as [string, [string, Buffer]][]);
          const server = createServer(async (req, res) => {
            const json = (status: number, data: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); };
            res.setHeader('X-Content-Type-Options', 'nosniff');
            const path = req.url;
            if (path?.startsWith('/image?')) {
              if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
              const params = new URLSearchParams(path.slice('/image?'.length));
              const state = snapshot();
              const index = params.get('index') ?? '';
              const image = state.session === params.get('session') && /^\d+$/.test(index)
                ? state.messages.find(m => m.id === params.get('id'))?.attachments?.[Number(index)] : undefined;
              if (!image) { res.writeHead(404); res.end(); return; }
              res.writeHead(200, { 'Content-Type': image.mimeType, 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
              res.end(Buffer.from(image.data, 'base64'));
              return;
            }
            if (path === '/settings' && req.method === 'GET') {
              try { json(200, settings()); } catch { json(500, { error: 'Unable to read mirror settings' }); }
              return;
            }
            if (path === '/message' || path === '/settings' || path === '/model' || path === '/suspend') {
              if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); json(405, { ok: false, error: 'Use POST' }); return; }
              if (!req.headers['content-type']?.startsWith('application/json')) { json(415, { ok: false, error: 'Expected application/json' }); req.resume(); return; }
              if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) { json(403, { ok: false, error: 'Cross-origin request rejected' }); req.resume(); return; }
              try {
                let size = 0; const chunks: Buffer[] = [];
                for await (const chunk of req) {
                  size += chunk.length;
                  if (size > 32768) { json(413, { ok: false, error: 'Message exceeds 32 KiB' }); return; }
                  chunks.push(chunk);
                }
                let body;
                try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { json(400, { ok: false, error: 'Invalid JSON' }); return; }
                if (path === '/suspend') {
                  if (body?.confirm !== true) { json(400, { error: 'Explicit confirmation is required' }); return; }
                  try {
                    await suspendMachine();
                    json(200, { ok: true });
                  } catch { json(500, { error: 'Unable to suspend this machine. Check systemctl permissions and system logs.' }); }
                  return;
                }
                if (path === '/settings') {
                  if (!body || !validFontSize(body.fontSize)) { json(400, { error: 'Font size must be an integer from 6 to 28' }); return; }
                  saveFontSize(body.fontSize);
                  broadcast('preferences', { fontSize: body.fontSize });
                  json(200, { ok: true }); return;
                }
                if (path === '/model') {
                  const binding = runtime.binding;
                  if (!binding) { json(503, { error: 'Session is switching; retry shortly' }); return; }
                  if (!binding.ctx.isIdle()) { json(409, { error: 'Wait until Pi is idle before changing models' }); return; }
                  const model = modelsFor(binding.ctx).find(model => `${model.provider}/${model.id}` === body?.model);
                  if (!model) { json(400, { error: 'Model is not available in this session' }); return; }
                  if (!await binding.pi.setModel(model)) { json(400, { error: 'No authentication available for this model' }); return; }
                  json(200, { ok: true }); return;
                }
                if (!body || typeof body.text !== 'string' || !body.text.trim()) { json(400, { ok: false, error: 'A non-empty text string is required' }); return; }
                const binding = runtime.binding;
                if (!binding) { json(503, { ok: false, error: 'Session is switching; retry shortly' }); return; }
                binding.pi.sendUserMessage(body.text, { deliverAs: 'steer' });
                json(200, { ok: true });
              } catch { if (!res.headersSent) json(500, { ok: false, error: 'Unable to apply request' }); }
              return;
            }
            if (path !== '/events' && !assets.has(path!)) { res.writeHead(404); res.end('Not found'); return; }
            if (req.method !== 'GET') { res.writeHead(405, { Allow: 'GET' }); res.end(); return; }
            if (path === '/events') {
              res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
              if (!runtime.clients.size) sentEcho = echoRows();
              runtime.clients.add(res);
              // Synchronous branch read and write cannot interleave with Pi events.
              send(res, 'snapshot', browserSnapshot());
              res.on('close', () => runtime.clients.delete(res));
            } else {
              const [type, data] = assets.get(path!)!;
              res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" }); res.end(data);
            }
          });
          server.requestTimeout = 15000;
          let port = Number(process.env.PI_MINI_MIRROR_PORT ?? 8000);
          if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid PI_MINI_MIRROR_PORT');
          for (;;) {
            try {
              await new Promise<void>((resolve, reject) => {
                const onError = (error: Error) => { server.removeListener('listening', onListening); reject(error); };
                const onListening = () => { server.removeListener('error', onError); resolve(); };
                server.once('error', onError);
                server.once('listening', onListening);
                server.listen(port, '0.0.0.0');
              });
              break;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port === 0) throw error;
              if (port === 65535) throw new Error('No available mirror port through 65535');
              port++;
            }
          }
          runtime.server = server;
          server.on('error', error => ctx.ui.notify(`Mirror server: ${error.message}`, 'error'));
          runtime.heartbeat = setInterval(() => { for (const c of runtime.clients) { if (c.writableLength > 1024 * 1024) c.destroy(); else c.write(': heartbeat\n\n'); } }, 15000);
          runtime.heartbeat.unref();
          runtime.echoPoll = setInterval(() => {
            if (!runtime.clients.size) return;
            const current = echoRows();
            for (const [key, row] of current) {
              if (sentEcho.get(key)?.text !== row.text) broadcast('update', row);
            }
            sentEcho = current;
          }, 1000);
          runtime.echoPoll.unref();
        } catch (error) {
          ctx.ui.notify(`Cannot start mirror starting at port ${process.env.PI_MINI_MIRROR_PORT ?? 8000}: ${(error as Error).message}. Run npm run build if assets are missing.`, 'error'); return;
        }
      }
      const address = runtime.server!.address();
      ctx.ui.notify(`Mirror running at ${accessURL(typeof address === 'object' && address ? address.port : 8000)}\nTrusted network only: anyone with access can read and reply.`, 'info');
    });
  pi.registerCommand('mirror', {
    description: 'Start the trusted-LAN session mirror, or /mirror stop',
    handler: runMirror,
  });
}
