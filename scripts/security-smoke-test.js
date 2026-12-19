const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alfath-scheduler-test-'));
const serverPath = path.join(root, 'server.js');
const dbPath = path.join(root, 'database.json');
const backupDir = path.join(root, 'data', 'backups');
fs.copyFileSync(path.resolve(__dirname, '..', 'server.js'), serverPath);
fs.writeFileSync(dbPath, JSON.stringify({
  settings: {}, technicians: [], clients: [], appointments: []
}), { mode: 0o600 });

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function run() {
  const port = await freePort();
  const base = 'http://127.0.0.1:' + port;
  const child = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_PATH: path.resolve(__dirname, '..', 'node_modules')
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk.toString(); });

  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const response = await fetch(base + '/api/appointments');
        if (response.ok) { ready = true; break; }
      } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'server did not start: ' + stderr);

    assert.equal((await fetch(base + '/database.json')).status, 404);
    assert.equal((await fetch(base + '/%64atabase.json')).status, 404);
    assert.equal((await fetch(base + '/data/backups/anything.json')).status, 404);
    assert.equal((await fetch(base + '/.env')).status, 404);

    const created = await fetch(base + '/api/appointments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'test-appointment',
        client_name: 'Test',
        phone: '',
        date: '2099-01-01',
        time: '10:00'
      })
    });
    assert.equal(created.status, 200);
    assert.ok(fs.existsSync(backupDir), 'backup directory was not created');
    const backups = fs.readdirSync(backupDir).filter(name => name.endsWith('.json'));
    assert.equal(backups.length, 1, 'expected one pre-write backup');
    const backup = JSON.parse(fs.readFileSync(path.join(backupDir, backups[0]), 'utf8'));
    assert.deepEqual(backup.appointments, []);
    process.stdout.write('Al-Fath Scheduler data-safety checks passed.\n');
  } finally {
    child.kill('SIGTERM');
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', resolve);
      setTimeout(resolve, 2000);
    });
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  process.stderr.write((error && error.stack) || String(error));
  process.exitCode = 1;
});
