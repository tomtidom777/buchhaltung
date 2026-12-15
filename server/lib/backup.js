// Tägliche Sicherung der Datenbank. Belege und Rechnungs-PDFs werden nie überschrieben
// oder gelöscht und liegen unter data/files.
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { env } from '../env.js';

const KEEP = 60;

/** VACUUM INTO liefert auch im laufenden Betrieb eine vollständige, in sich stimmige Kopie. */
export function snapshot(target) {
  db.prepare('VACUUM INTO ?').run(target);
}

function dailyBackup() {
  try {
    const target = path.join(env.backupDir, `buchhaltung-${new Date().toISOString().slice(0, 10)}.db`);
    if (!fs.existsSync(target)) {
      snapshot(`${target}.tmp`);
      fs.renameSync(`${target}.tmp`, target);
    }
    const old = fs.readdirSync(env.backupDir).filter((f) => /^buchhaltung-[\d-]+\.db$/.test(f)).sort().slice(0, -KEEP);
    for (const file of old) fs.unlinkSync(path.join(env.backupDir, file));
  } catch (err) {
    console.error('[buchhaltung] Tägliches Backup fehlgeschlagen:', err);
  }
}

export function startDailyBackup() {
  for (const f of fs.readdirSync(env.backupDir)) {
    if (f.endsWith('.tmp')) fs.unlinkSync(path.join(env.backupDir, f));
  }
  dailyBackup();
  setInterval(dailyBackup, 60 * 60 * 1000).unref();
}
