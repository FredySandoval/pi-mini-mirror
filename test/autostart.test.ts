import { test } from 'node:test';
import assert from 'node:assert/strict';
import mirror from '../index.ts';

test('--mirror starts on startup/reload, reuses transport on new sessions, and remains opt-in', async () => {
  const previous = process.env.PI_MINI_MIRROR_PORT;
  process.env.PI_MINI_MIRROR_PORT = '0';
  const handlers = new Map<string, Function>();
  let enabled = false, command: any;
  const notices: string[] = [];
  const ctx: any = { ui: { notify: text => notices.push(text) }, isIdle: () => true,
    sessionManager: { getBranch: () => [], getSessionId: () => 'auto' } };
  mirror({ registerFlag: (name, options) => { assert.equal(name, 'mirror'); assert.equal(options.default, false); },
    getFlag: () => enabled, on: (name, handler) => handlers.set(name, handler),
    registerCommand: (_name, options) => command = options.handler } as any);
  const emit = (name: string, reason: string) => handlers.get(name)!({ reason }, ctx);
  try {
    await emit('session_start', 'startup'); assert.equal(notices.length, 0);
    enabled = true;
    await emit('session_start', 'startup'); assert.match(notices.at(-1)!, /Mirror running/);
    const base = `http://127.0.0.1:${notices.at(-1)!.match(/:(\d+)/)![1]}`;
    assert.equal((await fetch(base)).status, 200);
    await emit('session_shutdown', 'new'); await emit('session_start', 'new');
    assert.equal((await fetch(base)).status, 200);
    await command('stop', ctx);
    const count = notices.length;
    await emit('session_start', 'new'); assert.equal(notices.length, count);
    await emit('session_shutdown', 'reload'); await emit('session_start', 'reload');
    assert.match(notices.at(-1)!, /Mirror running/);
  } finally {
    await command('stop', ctx);
    if (previous === undefined) delete process.env.PI_MINI_MIRROR_PORT; else process.env.PI_MINI_MIRROR_PORT = previous;
  }
});
