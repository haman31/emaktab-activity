'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { runAll } = require('./lib/emaktab');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const PORT = Number(process.env.PORT || 3000);
const RUN_TOKEN = process.env.RUN_TOKEN || '';

const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const ADMIN_SECRET = process.env.ADMIN_SECRET || crypto.randomBytes(32).toString('hex');
const RENDER_API_KEY = process.env.RENDER_API_KEY || '';
const RENDER_SERVICE_ID = process.env.RENDER_SERVICE_ID || '';

const CORS_ORIGINS = String(
  process.env.CORS_ORIGINS || 'https://maktab-287.onrender.com'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const DATA_DIR = path.join(__dirname, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const MAX_HISTORY = 50;

const SEED_URL =
  process.env.SEED_URL ||
  'https://raw.githubusercontent.com/haman31/emaktab-activity/main/status/history.json';

/* ----------------------------- accounts ----------------------------- */

function getAccounts() {
  try {
    const a = JSON.parse(process.env.ACCOUNTS_JSON || '[]');
    if (!Array.isArray(a)) return [];
    return a
      .map((x) => ({ login: String((x && x.login) || '').trim(), password: String((x && x.password) || '') }))
      .filter((x) => x.login);
  } catch (_) {
    return [];
  }
}

let accounts = getAccounts();

function accountsJson(list) {
  return JSON.stringify(list.map((a) => ({ login: a.login, password: a.password })));
}

function persistReady() {
  return !!(RENDER_API_KEY && RENDER_SERVICE_ID);
}

async function persistAccounts() {
  const json = accountsJson(accounts);
  process.env.ACCOUNTS_JSON = json;
  if (!persistReady()) return false;
  const r = await fetch(
    `https://api.render.com/v1/services/${RENDER_SERVICE_ID}/env-vars/ACCOUNTS_JSON`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${RENDER_API_KEY}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ value: json }),
    }
  );
  if (!r.ok) {
    const text = (await r.text()).slice(0, 300);
    throw new Error(`Render env update ${r.status}: ${text}`);
  }
  return true;
}

let persistTimer = null;
function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistNow().catch((e) => console.error('persist xato:', e.message));
  }, 900);
}

async function persistNow() {
  try {
    const ok = await persistAccounts();
    console.log('ACCOUNTS_JSON saqlandi:', ok ? 'Render env' : 'faqat xotira');
  } catch (e) {
    console.error('persist xato:', e.message);
  }
}

// Yangi instansiya startda eng so'nggi env qiymatini oladi (deploylar orasidagi farqni tekislash).
async function refreshAccountsFromRender() {
  if (!persistReady()) return;
  try {
    const r = await fetch(`https://api.render.com/v1/services/${RENDER_SERVICE_ID}/env-vars`, {
      headers: { Authorization: `Bearer ${RENDER_API_KEY}`, Accept: 'application/json' },
    });
    if (!r.ok) return;
    const arr = await r.json();
    const hit = (Array.isArray(arr) ? arr : []).find((x) => {
      const k = (x && x.envVar && x.envVar.key) || (x && x.key);
      return k === 'ACCOUNTS_JSON';
    });
    const val = hit && (hit.envVar ? hit.envVar.value : hit.value);
    if (!val) return;
    const list = JSON.parse(val);
    if (!Array.isArray(list)) return;
    accounts = list
      .map((x) => ({ login: String((x && x.login) || '').trim(), password: String((x && x.password) || '') }))
      .filter((x) => x.login);
    process.env.ACCOUNTS_JSON = accountsJson(accounts);
    console.log('accounts Render env dan yangilandi:', accounts.length);
  } catch (e) {
    console.error('refresh xato:', e.message);
  }
}

/* ------------------------------ history ----------------------------- */

function loadHistory() {
  try {
    const arr = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

function saveHistory(list) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(list, null, 2));
  } catch (e) {
    console.error('history save xato:', e.message);
  }
}

let history = loadHistory();

function mask(login) {
  const s = String(login || '');
  if (s.length <= 2) return '***';
  if (s.length <= 4) return s[0] + '***';
  return s.slice(0, 4) + '***';
}

async function seedHistory() {
  if (history.length) return;
  try {
    const res = await fetch(SEED_URL, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const arr = Array.isArray(data) ? data : [data];
    if (!arr.length) return;

    const byMask = {};
    for (const a of accounts) {
      if (a.login) byMask[mask(a.login)] = a.login;
    }

    const mapped = arr
      .filter((e) => e && Array.isArray(e.results))
      .map((e) => ({
        startedAt: e.startedAt || null,
        finishedAt: e.finishedAt || null,
        trigger: e.trigger || 'seed',
        total: e.total != null ? e.total : e.results.length,
        ok: e.ok != null ? e.ok : e.results.filter((r) => r.ok).length,
        fail: e.fail != null ? e.fail : e.results.filter((r) => !r.ok).length,
        results: e.results.map((r) => ({
          login: byMask[r.login] || r.login,
          ok: !!r.ok,
          step: r.ok ? 'logout' : r.error || 'login-failed',
          finalUrl: null,
          userId: r.userId || null,
          error: r.error || null,
          errorDetail: r.errorDetail || null,
          attempts: r.attempts || 1,
          at: r.loginAt || e.finishedAt || null,
          loginAt: r.loginAt || null,
          logoutAt: r.logoutAt || null,
        })),
      }));

    if (!mapped.length) return;
    history = mapped.slice(-MAX_HISTORY);
    saveHistory(history);
    console.log('history seed qilindi:', history.length, 'run');
  } catch (e) {
    console.error('seed xato:', e.message);
  }
}

/* ------------------------------- state ------------------------------ */

const state = {
  running: false,
  startedAt: null,
  finishedAt: null,
  trigger: null,
  results: [],
  error: null,
  lastOk: null,
  lastFail: null,
  total: null,
};

function authorized(req) {
  if (!RUN_TOKEN) return false;
  const t = req.query.token || req.get('x-run-token') || '';
  return t === RUN_TOKEN;
}

function mapResult(r, full) {
  return {
    login: full ? r.login : mask(r.login),
    ok: r.ok,
    step: r.step,
    finalUrl: r.finalUrl,
    userId: r.userId,
    error: r.error,
    errorDetail: r.errorDetail,
    attempts: r.attempts,
    at: r.at,
    loginAt: r.loginAt || null,
    logoutAt: r.logoutAt || null,
  };
}

async function execute(trigger) {
  if (state.running) return;
  state.running = true;
  state.startedAt = new Date().toISOString();
  state.finishedAt = null;
  state.trigger = trigger;
  state.results = [];
  state.error = null;
  state.lastOk = null;
  state.lastFail = null;

  try {
    if (!accounts.length) {
      throw new Error("Hisoblar ro'yxati bo'sh — admin panelda hisob qo'shing");
    }
    state.total = accounts.length;

    const results = await runAll(
      accounts.map((a) => ({ login: a.login, password: a.password })),
      {
        delayMs: Number(process.env.DELAY_MS || 1200),
        onResult: (r) => {
          state.results.push(r);
        },
      }
    );

    state.lastOk = results.filter((r) => r.ok).length;
    state.lastFail = results.filter((r) => !r.ok).length;
  } catch (e) {
    state.error = e && e.message ? e.message : String(e);
  } finally {
    state.finishedAt = new Date().toISOString();
    state.running = false;

    if (!state.error) {
      history.push({
        startedAt: state.startedAt,
        finishedAt: state.finishedAt,
        trigger: state.trigger,
        total: state.total,
        ok: state.lastOk || 0,
        fail: state.lastFail || 0,
        results: state.results,
      });
      if (history.length > MAX_HISTORY) history = history.slice(-MAX_HISTORY);
      saveHistory(history);
    }
  }
}

/* --------------------------- admin auth ----------------------------- */

const COOKIE_NAME = 'emaktab_admin';

function b64url(input) {
  return Buffer.from(input).toString('base64url');
}
function hmac(payload) {
  return crypto.createHmac('sha256', ADMIN_SECRET).update(payload).digest('base64url');
}
function makeSession(user) {
  const payload = b64url(JSON.stringify({ u: user, exp: Date.now() + 7 * 864e5 }));
  return payload + '.' + hmac(payload);
}
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function getAdmin(req) {
  const auth = String(req.headers.authorization || '');
  let raw = '';
  if (auth.indexOf('Bearer ') === 0) raw = auth.slice(7).trim();
  if (!raw) raw = parseCookies(req)[COOKIE_NAME];
  if (!raw) return null;
  const i = raw.lastIndexOf('.');
  if (i <= 0) return null;
  const payload = raw.slice(0, i);
  const sig = raw.slice(i + 1);
  const expect = hmac(payload);
  if (sig.length !== expect.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
    const obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!obj.exp || obj.exp < Date.now()) return null;
    return obj;
  } catch (_) {
    return null;
  }
}
function requireAdmin(req, res, next) {
  const s = getAdmin(req);
  if (!s) return res.status(401).json({ error: 'auth' });
  req.admin = s;
  next();
}

const loginHits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const rec = loginHits.get(ip);
  if (!rec || now - rec.ts > 15 * 60 * 1000) return false;
  return rec.n >= 10;
}
function addHit(ip) {
  const now = Date.now();
  let rec = loginHits.get(ip);
  if (!rec || now - rec.ts > 15 * 60 * 1000) rec = { n: 0, ts: now };
  rec.n += 1;
  loginHits.set(ip, rec);
}

const LOGIN_RE = /^[a-zA-Z0-9._-]{2,64}$/;

function publicAccounts() {
  return accounts.map((a) => ({ login: a.login, hasPassword: !!a.password }));
}

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && CORS_ORIGINS.indexOf(origin) >= 0) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.use(express.json({ limit: '256kb' }));

/* --------------------------- admin routes --------------------------- */

app.post('/admin/login', (req, res) => {
  const ip = req.ip || 'unknown';
  if (tooMany(ip)) {
    return res.status(429).json({ error: "Juda ko'p urinish. 15 daqiqadan keyin qayta urinib ko'ring." });
  }
  const username = String((req.body && req.body.username) || '');
  const password = String((req.body && req.body.password) || '');
  if (username === ADMIN_USER && password === ADMIN_PASSWORD) {
    const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
    const cookie =
      `${COOKIE_NAME}=${encodeURIComponent(makeSession(username))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${7 * 86400}` +
      (secure ? '; Secure' : '');
    res.setHeader('Set-Cookie', cookie);
    return res.json({
      ok: true,
      user: username,
      token: makeSession(username),
      persist: persistReady(),
      count: accounts.length,
    });
  }
  addHit(ip);
  return res.status(401).json({ error: "Login yoki parol noto'g'ri" });
});

app.post('/admin/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  res.json({ ok: true });
});

app.get('/admin/api/me', (req, res) => {
  const s = getAdmin(req);
  if (!s) return res.status(401).json({ error: 'auth' });
  res.json({ ok: true, user: s.u, persist: persistReady(), count: accounts.length });
});

app.get('/admin/api/accounts', requireAdmin, (_req, res) => {
  res.json({ ok: true, accounts: publicAccounts(), persist: persistReady(), count: accounts.length });
});

app.post('/admin/api/accounts', requireAdmin, (req, res) => {
  const login = String((req.body && req.body.login) || '').trim();
  const password = String((req.body && req.body.password) || '');
  if (!LOGIN_RE.test(login)) {
    return res.status(400).json({ error: "Login noto'g'ri (2-64 belgi: harf, raqam, . _ -)" });
  }
  if (!password) return res.status(400).json({ error: "Parol bo'sh bo'lmasin" });
  if (accounts.some((a) => a.login === login)) {
    return res.status(409).json({ error: 'Bu login allaqachon mavjud' });
  }
  accounts.push({ login, password });
  schedulePersist();
  res.json({ ok: true, accounts: publicAccounts(), persist: persistReady(), count: accounts.length });
});

app.put('/admin/api/accounts/:login', requireAdmin, (req, res) => {
  const oldLogin = decodeURIComponent(req.params.login);
  const idx = accounts.findIndex((a) => a.login === oldLogin);
  if (idx < 0) return res.status(404).json({ error: 'Hisob topilmadi' });

  const body = req.body || {};
  const newLogin = body.login != null ? String(body.login).trim() : oldLogin;
  const newPass = body.password != null ? String(body.password) : undefined;

  if (!LOGIN_RE.test(newLogin)) {
    return res.status(400).json({ error: "Login noto'g'ri (2-64 belgi: harf, raqam, . _ -)" });
  }
  if (newLogin !== oldLogin && accounts.some((a) => a.login === newLogin)) {
    return res.status(409).json({ error: 'Bu login band' });
  }
  if (newPass !== undefined && !newPass) {
    return res.status(400).json({ error: "Yangi parol bo'sh bo'lmasin (o'zgartirmaslik uchun bo'sh qoldirmang)" });
  }

  accounts[idx] = {
    login: newLogin,
    password: newPass !== undefined ? newPass : accounts[idx].password,
  };
  schedulePersist();
  res.json({ ok: true, accounts: publicAccounts(), persist: persistReady(), count: accounts.length });
});

app.delete('/admin/api/accounts/:login', requireAdmin, (req, res) => {
  const login = decodeURIComponent(req.params.login);
  const idx = accounts.findIndex((a) => a.login === login);
  if (idx < 0) return res.status(404).json({ error: 'Hisob topilmadi' });
  accounts.splice(idx, 1);
  schedulePersist();
  res.json({ ok: true, accounts: publicAccounts(), persist: persistReady(), count: accounts.length });
});

app.post('/admin/api/run', requireAdmin, (_req, res) => {
  if (state.running) return res.status(409).json({ error: 'Allaqachon ishlayapti' });
  execute('admin').catch(() => {});
  res.status(202).json({ ok: true, started: true });
});

/* --------------------------- public routes -------------------------- */

app.get('/health', (_req, res) => {
  res.json({ ok: true, running: state.running, at: new Date().toISOString() });
});

app.get('/api/status', (req, res) => {
  const full = authorized(req);
  const last = history.length ? history[history.length - 1] : null;
  const hasLive = state.results.length > 0 || state.running;
  const src = hasLive ? state.results : last ? last.results : [];
  const results = src.map((r) => mapResult(r, full));

  const lastLoginMap = {};
  for (const h of history) {
    for (const r of h.results || []) {
      if (r.ok && r.loginAt) {
        lastLoginMap[r.login] = { loginAt: r.loginAt, logoutAt: r.logoutAt || null };
      }
    }
  }
  const lastLogin = Object.keys(lastLoginMap).map((l) => ({
    login: full ? l : mask(l),
    loginAt: lastLoginMap[l].loginAt,
    logoutAt: lastLoginMap[l].logoutAt,
  }));

  res.json({
    running: state.running,
    startedAt: hasLive ? state.startedAt : last ? last.startedAt : null,
    finishedAt: hasLive ? state.finishedAt : last ? last.finishedAt : null,
    trigger: full ? (hasLive ? state.trigger : last ? last.trigger : null) : undefined,
    results,
    error: state.error,
    lastOk: hasLive ? state.lastOk : last ? last.ok : null,
    lastFail: hasLive ? state.lastFail : last ? last.fail : null,
    total: hasLive ? state.total : last ? last.total : null,
    lastLogin,
    history: history.slice(-10).map((h) => {
      const item = {
        startedAt: h.startedAt,
        finishedAt: h.finishedAt,
        total: h.total,
        ok: h.ok,
        fail: h.fail,
      };
      if (full) item.trigger = h.trigger;
      return item;
    }),
    masked: !full,
  });
});

app.all('/run', (req, res) => {
  if (!authorized(req)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (state.running) {
    return res.status(409).json({ started: false, reason: 'already-running', status: '/api/status' });
  }
  execute('http').catch(() => {});
  res.status(202).json({ started: true, trigger: 'http', status: '/api/status', accounts: state.total });
});

/* ------------------------------ static ------------------------------ */

app.get('/admin', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

app.listen(PORT, () => {
  console.log('emaktab-activity listening on :' + PORT);
  (async () => {
    await refreshAccountsFromRender();
    await seedHistory();
  })();
});
