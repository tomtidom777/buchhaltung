// Startet und beendet die App auf dem PC ohne offenes Fenster. Wird von start.bat und stop.bat benutzt.
// Aufruf: node local/service.js start|stop
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const port = Number(process.env.PORT) || 3100;
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const pidFile = path.join(dataDir, 'app.pid');
const logFile = path.join(dataDir, 'app.log');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Ohne fetch: dessen offene Verbindung lässt Node unter Windows beim Beenden manchmal abstürzen.
const running = () => new Promise((resolve) => {
  const req = http.get({ host: '127.0.0.1', port, path: '/api/health', agent: false, timeout: 1500 }, (res) => {
    res.resume();
    res.on('close', () => resolve(true));
  });
  req.on('timeout', () => req.destroy());
  req.on('error', () => resolve(false));
});
/** Nach einem Neustart des PCs kann die Nummer einem fremden Programm gehören. */
const isNode = (pid) => execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8' }).startsWith('"node.exe"');

async function stop() {
  if (!(await running())) return fs.rmSync(pidFile, { force: true });
  const pid = fs.existsSync(pidFile) ? Number(fs.readFileSync(pidFile, 'utf8')) : 0;
  if (pid && isNode(pid)) process.kill(pid);
  for (let i = 0; i < 20 && (await running()); i++) await sleep(250);
  if (await running()) throw new Error(`Auf Port ${port} läuft noch etwas, das nicht beendet werden kann. Bitte den PC neu starten und es noch einmal versuchen.`);
  fs.rmSync(pidFile, { force: true });
}

async function start() {
  await stop();
  fs.mkdirSync(dataDir, { recursive: true });
  const log = fs.openSync(logFile, 'w');
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  fs.writeFileSync(pidFile, String(child.pid));
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  for (let i = 0; i < 60 && !exited; i++) {
    if (await running()) return child.unref();
    await sleep(250);
  }
  throw new Error(`Die App ist nicht gestartet:\n${fs.readFileSync(logFile, 'utf8')}`);
}

try {
  await (process.argv[2] === 'stop' ? stop() : start());
  process.exit(0);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
