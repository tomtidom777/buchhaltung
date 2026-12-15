import crypto from 'node:crypto';
import { env } from './env.js';

const COOKIE = 'krause_buchhaltung';
const MAX_AGE = 60 * 24 * 60 * 60 * 1000;
const WINDOW = 15 * 60 * 1000;
const MAX_FAILURES = 10;

const digest = (value) => crypto.createHash('sha256').update(String(value ?? '')).digest();
const same = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// Das Passwort fließt in die Signatur ein: ein neues Passwort meldet alle Geräte ab.
const sign = (exp) =>
  crypto
    .createHmac('sha256', env.sessionSecret)
    .update(`${exp}|${env.adminUsername}|${digest(env.adminPassword).toString('hex')}`)
    .digest('base64url');

function isLoggedIn(req) {
  const cookie = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  const [exp, signature] = (cookie || '').slice(COOKIE.length + 1).split('.');
  return Boolean(signature) && Number(exp) > Date.now() && same(signature, sign(exp));
}

const cookieOptions = (req) => ({ httpOnly: true, sameSite: 'strict', secure: req.secure, path: '/' });

const failures = new Map();

export function login(req, res) {
  const now = Date.now();
  for (const [ip, f] of failures) if (f.until < now) failures.delete(ip);
  const record = failures.get(req.ip) || { count: 0, until: 0 };
  if (record.count >= MAX_FAILURES) {
    return res.status(429).json({ error: 'Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.' });
  }
  const userOk = same(req.body?.username, env.adminUsername);
  const passwordOk = same(req.body?.password, env.adminPassword);
  if (!userOk || !passwordOk) {
    failures.set(req.ip, { count: record.count + 1, until: now + WINDOW });
    return res.status(401).json({ error: 'Benutzername oder Passwort ist falsch.' });
  }
  failures.delete(req.ip);
  const exp = now + MAX_AGE;
  res.cookie(COOKIE, `${exp}.${sign(exp)}`, { ...cookieOptions(req), maxAge: MAX_AGE });
  res.json({ ok: true });
}

export function logout(req, res) {
  res.clearCookie(COOKIE, cookieOptions(req));
  res.json({ ok: true });
}

export function requireLogin(req, res, next) {
  if (!isLoggedIn(req)) return res.status(401).json({ error: 'Nicht angemeldet.' });
  next();
}
