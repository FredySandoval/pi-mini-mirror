import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext, Script } from 'node:vm';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import mirror, { normalize, textContent, accessURL } from '../index.ts';

test('local browser libraries render safely and highlight required languages', () => {
  const browser: any = { window: {} };
  runInNewContext(readFileSync(new URL('../assets/highlight.js', import.meta.url), 'utf8'), browser);
  const hl = browser.window.hljs;
  for (const language of ['javascript', 'typescript', 'python', 'bash', 'json', 'html', 'css']) assert.ok(hl.getLanguage(language), language);
  assert.match(hl.highlight('const x = 1', {language:'javascript'}).value, /hljs-keyword/);
  const markdown: any = {};
  runInNewContext(readFileSync(new URL('../assets/markdown-it.js', import.meta.url), 'utf8'), markdown);
  const md = markdown.markdownit({html:false});
  assert.match(md.render('<script>alert(1)</script>'), /&lt;script/);
  assert.doesNotMatch(md.render('[bad](javascript:alert(1))'), /href=/);
  assert.match(md.render('|a|b|\n|-|-|\n|1|2|'), /<table>/);
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const script = html.match(/<script>\n([\s\S]*?)<\/script>/)![1];
  assert.doesNotThrow(() => new Script(script));
});

test('fullscreen composer toggles without losing the draft and uses keyboard viewport height', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /max-height:30dvh|min-height:84px|draft\.oninput/);
  assert.match(html, /body\.composing #toggle\{display:none\}/);
  assert.match(html, /body\.composing textarea\{flex:1;min-height:0;overflow:auto\}/);
  assert.match(html, /body\.composing footer\{flex:1;min-height:0;max-height:none/);
  assert.match(html, /document\.body\.style\.height=window\.visualViewport\.height\+'px'/);
  const elements: any = {
    composer: { hidden: true },
    toggle: { setAttribute(name, value) { this[name] = value; }, focus() {} },
    chevron: { style: {} },
  };
  let composing = false, focused = false;
  const draft = { value: 'keep my reply', focus() { focused = true; }, blur() { focused = false; } };
  const context: any = {
    $: id => elements[id], draft, following: false,
    document: { body: { classList: { toggle(name, open) { assert.equal(name, 'composing'); composing = open; } } } },
  };
  const expand = html.match(/function expand\(open\)\{[^\n]+/)?.[0];
  assert.ok(expand);
  runInNewContext(expand + ';expand(true);', context);
  assert.equal(composing, true); assert.equal(focused, true);
  assert.equal(elements.composer.hidden, false);
  runInNewContext('expand(false);', context);
  assert.equal(composing, false); assert.equal(focused, false);
  assert.equal(elements.composer.hidden, true);
  assert.equal(draft.value, 'keep my reply');
});

test('separate chat processes isolate history, replies and stop', async () => {
  const source = `
    import mirror from ${JSON.stringify(new URL('../index.ts', import.meta.url).href)};
    const id = process.argv[1];
    let command;
    const ctx = {
      ui: { notify: text => process.send({ notice: text }) },
      isIdle: () => true,
      sessionManager: {
        getSessionId: () => id,
        getBranch: () => [{ type: 'message', message: { role: 'user', timestamp: 1, content: id } }]
      }
    };
    mirror({ on() {}, registerFlag() {}, getFlag: () => false, registerCommand: (_, value) => command = value.handler,
      sendUserMessage: text => process.send({ reply: text, id }) });
    process.on('message', async action => { await command(action, ctx); });
    await command('', ctx);
  `;
  const children: ReturnType<typeof spawn>[] = [];
  const start = async (id: string) => {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', source, id], {
      env: { ...process.env, PI_MINI_MIRROR_PORT: '8000' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    children.push(child);
    const [message] = await once(child, 'message');
    const port = Number(message.notice.match(/http:\/\/[^\s]+:(\d+)/)[1]);
    return { child, port, base: `http://127.0.0.1:${port}` };
  };
  try {
    const a = await start('chat-alpha'), b = await start('chat-beta');
    assert.ok(a.port >= 8000);
    assert.ok(b.port > a.port);
    for (const [chat, id, other] of [[a, 'chat-alpha', 'chat-beta'], [b, 'chat-beta', 'chat-alpha']] as const) {
      const controller = new AbortController();
      try {
        const response = await fetch(chat.base + '/events', { signal: controller.signal });
        const frame = new TextDecoder().decode((await response.body!.getReader().read()).value);
        assert.ok(frame.includes(id)); assert.ok(!frame.includes(other));
      } finally { controller.abort(); }
      const reply = once(chat.child, 'message');
      await fetch(chat.base + '/message', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: id }) });
      assert.deepEqual((await reply)[0], { reply: id, id });
    }
    const stopped = once(a.child, 'message'); a.child.send!('stop'); await stopped;
    await assert.rejects(fetch(a.base));
    assert.equal((await fetch(b.base)).status, 200);
    const reused = once(b.child, 'message'); b.child.send!('');
    assert.ok((await reused)[0].notice.includes(`:${b.port}\n`));
  } finally {
    await Promise.all(children.map(async child => {
      const exited = once(child, 'exit'); child.kill(); await exited;
    }));
  }
});

test('normalization excludes metadata and thinking, keeps tool identity', () => {
  const rows = normalize({ role: 'assistant', timestamp: 12, content: [{ type: 'text', text: 'hello' }, { type: 'thinking', thinking: 'secret' }, { type: 'toolCall', id: 'abc', name: 'bash', arguments: { command: 'ls' } }] });
  assert.equal(rows[0].text, 'hello'); assert.equal(rows[1].id, 'tool:abc');
  assert.equal(normalize({ role: 'system', content: 'private' }).length, 0);
  assert.equal(textContent([{ type: 'image' }]), '[Image]');
  assert.match(accessURL(), /^http:\/\/[^/]+:8000$/);
});

test('HTTP, SSE, replies, session replacement, stop and restart', async () => {
  const handlers = new Map(); let command; const sent: unknown[] = []; const notices: string[] = [];
  const pi: any = { registerFlag() {}, getFlag: () => false, on: (name, fn) => { const list = handlers.get(name) || []; list.push(fn); handlers.set(name, list); }, registerCommand: (_name, value) => { command = value.handler; }, sendUserMessage: (...args) => sent.push(args) };
  let busy = false, id = 'one'; let branch: any[] = [{ type: 'message', message: { role: 'user', timestamp: 1, content: 'Hello' } }];
  const ctx: any = { ui: { notify: (text) => notices.push(text) }, isIdle: () => !busy, sessionManager: { getBranch: () => branch, getSessionId: () => id } };
  const emit = async (name, event = {}) => { for (const fn of handlers.get(name) || []) await fn(event, ctx); };
  mirror(pi); await emit('session_start');
  const previousPort = process.env.PI_MINI_MIRROR_PORT;
  const occupied = createServer();
  await new Promise<void>((resolve, reject) => { occupied.once('error', reject); occupied.listen(0, '0.0.0.0', resolve); });
  const port = (occupied.address() as { port: number }).port;
  process.env.PI_MINI_MIRROR_PORT = String(port);
  try {
    await command('', ctx);
    const selected = Number(notices.at(-1)!.match(/http:\/\/[^\s]+:(\d+)/)![1]);
    assert.ok(selected > port);
    await command('', ctx);
    assert.match(notices.at(-1)!, new RegExp(`:${selected}\\b`));
    assert.equal((await fetch(`http://127.0.0.1:${selected}`)).status, 200);
    await command('stop', ctx);
  } finally {
    await new Promise<void>(resolve => occupied.close(() => resolve()));
  }
  process.env.PI_MINI_MIRROR_PORT = '0';
  await Promise.all([command('', ctx), command('', ctx)]);
  assert.ok(!notices.slice(-2).some(text => text.includes('Cannot start')));
  const serverURL = () => `http://127.0.0.1:${notices.at(-1)!.match(/http:\/\/[^\s]+:(\d+)/)![1]}`;
  const base = serverURL();
  const streams: AbortController[] = [];
  try {
    assert.match(notices.at(-1)!, /Mirror running/);
    assert.equal((await fetch(base)).status, 200);
    assert.equal((await fetch(base + '/assets/highlight.js')).status, 200);
    assert.equal((await fetch(base + '/missing')).status, 404);
    assert.equal((await fetch(base, { method: 'POST' })).status, 405);
    const post = (body: string, headers = { 'Content-Type': 'application/json' }) => fetch(base + '/message', { method: 'POST', headers, body });
    assert.equal((await post('{')).status, 400);
    assert.equal((await post('{"text":"  "}')).status, 400);
    assert.equal((await post('null')).status, 400);
    assert.equal((await post('x', { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await post(JSON.stringify({text:'x'.repeat(33000)}))).status, 413);
    assert.equal((await post('{"text":"reply"}')).status, 200);
    busy = true;
    assert.equal((await post('{"text":"steer"}')).status, 200);
    assert.deepEqual(sent[1], ['steer', { deliverAs: 'steer' }]);
    const open = async () => {
      const controller = new AbortController(); streams.push(controller);
      const response = await fetch(base + '/events', { signal: controller.signal });
      const reader = response.body!.getReader(); let buffer = '';
      return async () => {
        while (!buffer.includes('\n\n')) buffer += new TextDecoder().decode((await reader.read()).value);
        const end = buffer.indexOf('\n\n'), frame = buffer.slice(0, end); buffer = buffer.slice(end + 2); return frame;
      };
    };
    const next = await open(); assert.match(await next(), /Hello/);
    const echo = { customType: 'echo-context', content: '<echo-context>\nmeeting notes\n</echo-context>', display: true };
    branch.push({ ...echo, type: 'custom_message', id: 'echo-one' });
    branch.push({ ...echo, type: 'custom_message', id: 'private', display: false, content: 'hidden transcript' });
    // Pi saves context-only messages without emitting an extension event.
    // The already-connected browser must receive this append without reloading.
    const echoUpdate = JSON.parse((await next()).split('\ndata: ')[1]);
    assert.deepEqual(echoUpdate, { id: 'custom:echo-one', role: 'echo-context', text: echo.content });
    const echoHistory = await open();
    const echoSnapshot = JSON.parse((await echoHistory()).split('\ndata: ')[1]);
    assert.deepEqual(echoSnapshot.messages.filter(m => m.role === 'echo-context'), [echoUpdate]);
    await emit('message_update', { message: { role: 'assistant', timestamp: 2, content: [{type:'text',text:'streaming'}] } });
    assert.match(await next(), /"streaming":true/);
    const reconnect = await open(); assert.match(await reconnect(), /streaming/);
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKXcAAAAASUVORK5CYII=';
    const message = { role: 'user', timestamp: 3, content: [{ type: 'image', mimeType: 'image/png', data: png }] };
    await emit('message_start', { message });
    const update = await next();
    assert.ok(!update.includes(png));
    const row = JSON.parse(update.split('\ndata: ')[1]);
    assert.equal(row.text, '');
    const imageURL = base + row.images[0];
    const image = await fetch(imageURL);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await image.arrayBuffer()), Buffer.from(png, 'base64'));
    branch.push({ type: 'message', message });
    await emit('turn_end');
    const history = await open();
    assert.ok((await history()).includes(row.images[0]));
    assert.equal((await fetch(imageURL)).status, 200);
    await emit('tool_execution_start', { toolCallId: 't1', toolName: 'bash', args: {command:'pwd'} });
    assert.match(await next(), /running/);
    await emit('tool_execution_end', { toolCallId: 't1', toolName: 'bash', result: {content:[{type:'text',text:'done'}]}, isError:false });
    assert.match(await next(), /completed/);
    await emit('session_shutdown', { reason: 'new' }); assert.match(await next(), /"messages":\[\]/);
    assert.equal((await post('{"text":"switching"}')).status, 503);
    id = 'two'; branch = []; await emit('session_start'); assert.match(await next(), /"session":"two"/);
    assert.equal((await fetch(imageURL)).status, 404);
    await command('stop', ctx); assert.match(await next(), /stopped/);
    // Stop must wait for an in-flight start, rather than leaving a server alive.
    await Promise.all([command('', ctx), command('stop', ctx)]);
    const runningNotice = notices.at(-2)!;
    assert.match(runningNotice, /Mirror running/);
    assert.match(notices.at(-1)!, /Mirror stopped/);
    const stoppedPort = runningNotice.match(/http:\/\/[^\s]+:(\d+)/)![1];
    await assert.rejects(fetch(`http://127.0.0.1:${stoppedPort}`));
    // A restart requested during shutdown waits for shutdown to complete.
    await command('', ctx);
    await Promise.all([command('stop', ctx), command('', ctx)]);
    assert.equal((await fetch(serverURL())).status, 200);
  } finally {
    for (const controller of streams) controller.abort();
    await command('stop', ctx);
    if (previousPort === undefined) delete process.env.PI_MINI_MIRROR_PORT;
    else process.env.PI_MINI_MIRROR_PORT = previousPort;
  }
});
