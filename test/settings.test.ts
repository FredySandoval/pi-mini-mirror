import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mirror from '../index.ts';

test('preferences persist across restarts; model changes respect scope, idle and authentication', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mirror-settings-'));
  const oldHome = process.env.HOME, oldPort = process.env.PI_MINI_MIRROR_PORT;
  process.env.HOME = home; process.env.PI_MINI_MIRROR_PORT = '0';
  const file = join(home, '.pi/mini-mirror/settings.json');
  mkdirSync(join(home, '.pi/mini-mirror'), { recursive: true });
  writeFileSync(file, '{"fontSize":17,"future":true}');
  const models = [{ provider: 'test', id: 'one', name: 'One' }, { provider: 'test', id: 'two', name: 'Two' }];
  let command: any, notice = '', busy = false, authenticated = true;
  const ctx: any = { model: models[0], scopedModels: [{ model: models[0] }], modelRegistry: { getAvailable: () => models }, isIdle: () => !busy,
    ui: { notify: text => notice = text }, sessionManager: { getBranch: () => [], getSessionId: () => 'settings' } };
  mirror({ on() {}, registerFlag() {}, getFlag: () => false, registerCommand: (_name, value) => command = value.handler,
    setModel: async model => { if (!authenticated) return false; ctx.model = model; return true; } } as any);
  const start = async () => { await command('', ctx); return `http://127.0.0.1:${notice.match(/:(\d+)/)![1]}`; };
  try {
    let base = await start();
    const post = (path, body, origin?: string) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) });
    assert.equal((await fetch(base + '/suspend')).status, 405);
    assert.equal((await post('/suspend', {})).status, 400);
    assert.equal((await post('/suspend', { confirm: false })).status, 400);
    assert.equal((await post('/suspend', { confirm: true }, 'http://evil.example')).status, 403);
    let settings = await (await fetch(base + '/settings')).json();
    assert.equal(settings.fontSize, 17); assert.equal(settings.models.length, 1);
    assert.equal((await post('/settings', { fontSize: 20 }, 'http://evil.example')).status, 403);
    for (const fontSize of [5, 29, 16.5, '20', null]) assert.equal((await post('/settings', { fontSize })).status, 400);
    for (const fontSize of [6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 20]) assert.equal((await post('/settings', { fontSize })).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { fontSize: 20, future: true });
    assert.equal((await post('/model', { model: 'test/two' })).status, 400);
    busy = true; assert.equal((await post('/model', { model: 'test/one' })).status, 409); busy = false;
    authenticated = false; assert.equal((await post('/model', { model: 'test/one' })).status, 400); authenticated = true;
    ctx.scopedModels = [];
    assert.equal((await post('/model', { model: 'test/two' })).status, 200);
    assert.equal(ctx.model.id, 'two');
    await command('stop', ctx); base = await start();
    settings = await (await fetch(base + '/settings')).json();
    assert.equal(settings.fontSize, 20); assert.equal(settings.model, 'test/two');
    writeFileSync(file, '{broken');
    assert.equal((await fetch(base + '/settings')).status, 500);
    assert.equal((await post('/settings', { fontSize: 18 })).status, 500);
    assert.equal(readFileSync(file, 'utf8'), '{broken');
  } finally {
    await command('stop', ctx);
    if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome;
    if (oldPort === undefined) delete process.env.PI_MINI_MIRROR_PORT; else process.env.PI_MINI_MIRROR_PORT = oldPort;
    rmSync(home, { recursive: true, force: true });
  }
});
