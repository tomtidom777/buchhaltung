import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(projectRoot, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const dataDir = path.resolve(process.env.DATA_DIR || path.join(projectRoot, 'data'));
const filesDir = path.join(dataDir, 'files');
const backupDir = path.join(dataDir, 'backups');
for (const dir of [dataDir, filesDir, backupDir]) fs.mkdirSync(dir, { recursive: true });

const adminPassword = process.env.ADMIN_PASSWORD || '';
if (adminPassword.length < 12) {
  console.error('[buchhaltung] ADMIN_PASSWORD fehlt oder ist kürzer als 12 Zeichen. Bitte in der .env setzen.');
  process.exit(1);
}

// Signiert die Login-Cookies. Wird einmal erzeugt und neben der Datenbank abgelegt.
const secretPath = path.join(dataDir, '.session_secret');
if (!fs.existsSync(secretPath)) {
  fs.writeFileSync(secretPath, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
}

export const env = {
  dataDir,
  filesDir,
  backupDir,
  dbPath: path.join(dataDir, 'buchhaltung.db'),
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword,
  sessionSecret: fs.readFileSync(secretPath, 'utf8').trim(),
  port: Number(process.env.PORT) || 3100,
  // Ohne Docker nur vom eigenen PC erreichbar; das Docker-Image setzt 0.0.0.0.
  host: process.env.HOST || '127.0.0.1',
  // Anzahl vertrauter Proxys (hinter dem Nginx Proxy Manager: 1).
  trustProxy: Number(process.env.TRUST_PROXY) || 0,
};
