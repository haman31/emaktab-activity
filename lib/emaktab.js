'use strict';

const axios = require('axios');
const { wrapper } = require('axios-cookiejar-support');
const { CookieJar } = require('tough-cookie');

const LOGIN_BASE = 'https://login.emaktab.uz';
const MAIN_BASE = 'https://emaktab.uz';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractLoginError(html) {
  if (!html) return null;
  const m =
    /<div class="login__body__hint login__body__hint_error-message[^"]*">([\s\S]*?)<\/div>\s*<\/div>/.exec(
      String(html)
    );
  if (!m) return null;
  return m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

function extractUserId(html) {
  const m = /"user":\{[^}]*?"id":"(\d+)"/.exec(String(html || ''));
  return m ? m[1] : null;
}

async function attemptOnce(login, password, { timeoutMs = 30000 } = {}) {
  const jar = new CookieJar();
  const client = wrapper(
    axios.create({
      jar,
      timeout: timeoutMs,
      maxRedirects: 5,
      validateStatus: () => true,
      headers: { 'User-Agent': UA },
    })
  );

  const out = {
    login,
    ok: false,
    step: 'init',
    finalUrl: null,
    userId: null,
    error: null,
    errorDetail: null,
    at: new Date().toISOString(),
    loginAt: null,
    logoutAt: null,
  };

  try {
    // 1) sessiya cookie (sst) olish
    await client.get(LOGIN_BASE + '/');
    out.step = 'login';

    // 2) login formasi (server-side POST)
    const form = new URLSearchParams({
      login,
      password,
      ReturnUrl: '',
      FingerprintId: '',
      'Captcha.Input': '',
      'Captcha.Id': '',
      exceededAttempts: 'False',
    });
    const p = await client.post(LOGIN_BASE + '/', form.toString(), {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: LOGIN_BASE + '/',
        Origin: LOGIN_BASE,
      },
    });

    const finalUrl =
      (p.request && p.request.res && p.request.res.responseUrl) || p.config.url;
    out.finalUrl = finalUrl;
    const html = typeof p.data === 'string' ? p.data : '';

    // login sahifasida qolgan bo'lsa -> parol xato / captcha / blok
    if (String(finalUrl).includes('login.emaktab.uz')) {
      out.error = 'login-failed';
      out.errorDetail = extractLoginError(html);
      const captchaShown = /login__body__captcha(?!_hidden)/.test(html);
      const exceeded = /id="exceededAttempts"[^>]*value="True"/.test(html);
      if (exceeded) out.errorDetail = (out.errorDetail || '') + ' [exceededAttempts=True]';
      if (captchaShown) out.errorDetail = (out.errorDetail || '') + ' [captcha]';
      return out;
    }

    // 3) dashboard (userfeed) ga kirish
    const dash = await client.get(MAIN_BASE + '/userfeed');
    out.userId = extractUserId(dash.data);
    out.loginAt = new Date().toISOString();
    out.step = 'dashboard';

    // 4) logout
    await client.post(LOGIN_BASE + '/logout', '');
    out.logoutAt = new Date().toISOString();
    out.step = 'logout';

    // 5) logout tekshiruvi: /auth bo'sh ({}) bo'lishi kerak
    const chk = await client.get(LOGIN_BASE + '/auth');
    const body = String(chk.data || '').trim();
    out.ok = body === '({})';
    if (!out.ok) {
      out.error = 'logout-unverified';
      out.errorDetail = body.slice(0, 120);
    }
    return out;
  } catch (e) {
    out.error = (e && e.code) || 'network-error';
    out.errorDetail = e && e.message ? e.message : String(e);
    return out;
  }
}

async function runAccount(login, password, opts = {}) {
  const maxAttempts = 2;
  let last = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const out = await attemptOnce(login, password, opts);
    out.attempts = attempt;
    last = out;
    // login rad etildi / logout noaniq -> qayta urinmaymiz (qulflashdan ehtiyot)
    if (out.ok || out.error === 'login-failed' || out.error === 'logout-unverified') {
      return out;
    }
    if (attempt < maxAttempts) await sleep(1500);
  }
  return last;
}

async function runAll(accounts, { delayMs = 1200, onResult } = {}) {
  const results = [];
  for (const a of accounts) {
    const login = String(a.login || '').trim();
    const password = String(a.password || '');
    if (!login || !password) {
      const bad = { login: login || '(bo\'sh)', ok: false, error: 'missing-credentials', at: new Date().toISOString() };
      results.push(bad);
      if (onResult) { try { onResult(bad); } catch (_) {} }
      continue;
    }
    const r = await runAccount(login, password);
    results.push(r);
    if (onResult) { try { onResult(r); } catch (_) {} }
    await sleep(delayMs);
  }
  return results;
}

module.exports = { runAccount, runAll, attemptOnce };
