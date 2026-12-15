import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { env, projectRoot } from './env.js';
import { login, logout, requireLogin } from './auth.js';
import { db } from './db.js';
import { startDailyBackup } from './lib/backup.js';
import entries from './routes/entries.js';
import credits from './routes/credits.js';
import invoices from './routes/invoices.js';
import master from './routes/master.js';
import importRoutes from './routes/import.js';
import exportRoutes from './routes/export.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', env.trustProxy);
app.use((req, res, next) => {
  // Über HTTPS aufgerufen: der Browser soll künftig nie mehr unverschlüsselt verbinden.
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'X-Robots-Tag': 'noindex, nofollow',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
app.use(express.json({ limit: '1mb' }));

app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.get('/api/health', (_req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ ok: true });
});
app.post('/api/login', login);
app.post('/api/logout', logout);

app.use('/api', requireLogin, master, entries, credits, importRoutes, invoices, exportRoutes);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Nicht gefunden.' }));

const dist = path.join(projectRoot, 'dist');
app.use('/assets', express.static(path.join(dist, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
app.use(express.static(dist));
app.get('*', (_req, res) => {
  if (!fs.existsSync(path.join(dist, 'index.html'))) return res.status(503).send('Bitte zuerst "npm run build" ausführen.');
  res.set('Cache-Control', 'no-cache').sendFile(path.join(dist, 'index.html'));
});

app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Die Datei ist größer als 25 MB.' });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: 'Es gehen höchstens 10 Dateien auf einmal.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ungültige Anfrage.' });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Unerwarteter Serverfehler.' : err.message });
});

startDailyBackup();
const server = app.listen(env.port, env.host, () => console.log(`[buchhaltung] läuft auf http://localhost:${env.port}`));
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `[buchhaltung] Port ${env.port} ist belegt. Läuft die App schon in einem anderen Fenster?` : err);
  process.exit(1);
});
