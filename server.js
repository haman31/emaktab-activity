'use strict';

const express = require('express');
const path = require('path');
const { runAll } = require('./lib/emaktab');

const app = express();
app.disable('x-powered-by');

const PORT = Number(process.env.PORT || 3000);
const RUN_TOKEN = process.env.RUN_TOKEN || '';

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

app.get('/health', (_req, res) => {
  res.json({ ok: true, running: state.running, at: new Date().toISOString() });
});

// Holat: loginlar ochiq uchun niqoblangan, token bilan to'liq
app.get('/api/status', (req, res) => {
  const full = authorized(req);
  const results = state.results.map((r) => ({
    login: full ? r.login : mask(r.login),
    ok: r.ok,
    step: r.step,
    finalUrl: r.finalUrl,
    userId: r.userId,
    error: r.error,
    errorDetail: r.errorDetail,
    attempts: r.attempts,
    at: r.at,
  }));
  res.json({ ...state, results, masked: !full });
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
  }
}

app.all('/run', (req, res) => {
  if (!authorized(req)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  if (state.running) {
    return res.status(409).json({
      started: false,
      reason: 'already-running',
      status: '/api/status',
    });
  }
  execute('http').catch(() => {});
  res.status(202).json({
    started: true,
    trigger: 'http',
    status: '/api/status',
    accounts: state.total,
  });
});

app.listen(PORT, () => {
  console.log('emaktab-activity listening on :' + PORT);
});
