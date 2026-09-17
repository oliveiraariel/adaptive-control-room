import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const launcherUrl = new URL('../scripts/openclaw-workspace', import.meta.url);
const installerUrl = new URL('../scripts/install-openclaw-workspace.sh', import.meta.url);

const launcher = await readFile(launcherUrl, 'utf8');
const installer = await readFile(installerUrl, 'utf8');

test('workspace launcher starts Control Room on demand and opens both interfaces', () => {
  assert.match(launcher, /systemctl --user start "\$SERVICE_NAME"/);
  assert.match(launcher, /openclaw dashboard/);
  assert.match(launcher, /http:\/\/127\.0\.0\.1:8787/);
  assert.match(launcher, /control_room_is_healthy/);
});

test('restart stops the managed unit before detecting an unmanaged port owner', () => {
  assert.match(launcher, /restart_control_room\(\)/);
  assert.match(launcher, /systemctl --user stop "\$SERVICE_NAME" \|\| true/);
  assert.match(launcher, /já existe um Adaptive Control Room respondendo/);
  assert.match(launcher, /ss -ltnp '\( sport = :8787 \)'/);
  assert.match(launcher, /systemctl --user start "\$SERVICE_NAME"/);
  assert.doesNotMatch(launcher, /systemctl --user restart "\$SERVICE_NAME"/);
});

test('installer configures restart-on-failure without enabling login startup', () => {
  assert.match(installer, /Restart=on-failure/);
  assert.match(installer, /install -m 0755 .*openclaw-workspace/);
  assert.doesNotMatch(installer, /systemctl --user enable/);
});

test('installer avoids WorkingDirectory for workspace paths containing spaces', () => {
  assert.doesNotMatch(installer, /^WorkingDirectory=/m);
  assert.match(installer, /systemd-analyze --user verify/);
});
