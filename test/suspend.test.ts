import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { suspendMachine } from '../index.ts';

test('suspend runs only systemctl suspend and propagates command failure (fake executable)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-suspend-'));
  const oldPath = process.env.PATH;
  const marker = join(dir, 'args');
  // PATH contains only the fake command: never invoke the host systemctl.
  process.env.PATH = dir;
  try {
    writeFileSync(join(dir, 'systemctl'), `#!/bin/sh\nprintf '%s' "$*" > '${marker}'\n`, { mode: 0o700 });
    await suspendMachine();
    assert.equal(readFileSync(marker, 'utf8'), 'suspend');
    writeFileSync(join(dir, 'systemctl'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
    await assert.rejects(suspendMachine());
  } finally {
    if (oldPath === undefined) delete process.env.PATH; else process.env.PATH = oldPath;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('suspend UI requires a separate Yes/No confirmation', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /id="suspend-title">Are you sure\?/);
  assert.match(html, /id="suspend-no" type="button" autofocus>No/);
  assert.match(html, /id="suspend-yes" type="button">Yes/);
  assert.match(html, /\$\('suspend-machine'\)\.onclick=\(\)=>\$\('suspend-dialog'\)\.showModal\(\)/);
  assert.match(html, /request\('\/suspend',\{confirm:true\}\)/);
});
