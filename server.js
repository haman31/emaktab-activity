'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const { runAll } = require('./lib/emaktab');

const app = express();
app.disable('x-powered-by');

const PORT = Number(process.env.PORT || 3000);
const RUN_TOKEN = process.env.RUN_TOKEN || '';

const DATA_DIR = path.join(__dirname, 'data');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');
const MAX_HISTORY = 50;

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

const SEED_URL =
  process.env.SEED_URL ||
  'https://raw.githubusercontent.com/haman31/emaktab-activity/main/status/history.json';

function getAccounts() {
  try {
    const a = JSON.parse(process.env.ACCOUNTS_JSON || '[]');
    return Array.isArray(a) ? a : [];
  } catch (_) {
    return [];
  }
}

// Render free instansiya uxlab qolganda fayl yo'qoladi — tarixni GitHub'dan tiklaymiz.
async function seedHistory() {
  if (history.length) return;
  try {
    const res = await fetch(SEED_URL, { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    const arr = Array.isArray(data) ? data : [data];
    if (!arr.length) return;

    const byMask = {};
    for (const a of getAccounts()) {
      const l = String((a && a.login) || '').trim();
      if (l) byMask[mask(l)] = l;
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

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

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

function mask(login) {
  const s = String(login || '');
  if (s.length <= 2) return '***';
  if (s.length <= 4) return s[0] + '***';
  return s.slice(0, 4) + '***';
}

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

app.get('/health', (_req, res) => {
  res.json({ ok: true, running: state.running, at: new Date().toISOString() });
});

app.get('/api/status', (req, res) => {
  const full = authorized(req);
  const last = history.length ? history[history.length - 1] : null;
  const hasLive = state.results.length > 0 || state.running;
  const src = hasLive ? state.results : last ? last.results : [];
  const results = src.map((r) => mapResult(r, full));

  // Har bir hisob uchun oxirgi muvaffaqiyatli kirish/chiqish vaqti (tarixdan)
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
    let accounts;
    try {
      accounts = JSON.parse(process.env.ACCOUNTS_JSON || '[]');
    } catch (e) {
      throw new Error("ACCOUNTS_JSON noto'g'ri JSON: " + e.message);
    }
    if (!Array.isArray(accounts) || accounts.length === 0) {
      throw new Error("ACCOUNTS_JSON bo'sh — hech qanday hisob yo'q");
    }
    state.total = accounts.length;

    const results = await runAll(accounts, {
      delayMs: Number(process.env.DELAY_MS || 1200),
      onResult: (r) => {
        state.results.push(r);
      },
    });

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

app.listen(PORT, () => {
  console.log('emaktab-activity listening on :' + PORT);
  seedHistory();
});
