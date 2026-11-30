'use strict';

// Render Cron Job (yoki lokal test) uchun: bir marta ishga tushiradi va chiqadi.
const { runAll } = require('../lib/emaktab');

(async () => {
  let accounts;
  try {
    accounts = JSON.parse(process.env.ACCOUNTS_JSON || '[]');
  } catch (e) {
    console.error("ACCOUNTS_JSON noto'g'ri JSON:", e.message);
    process.exit(1);
  }
  if (!Array.isArray(accounts) || accounts.length === 0) {
    console.error("ACCOUNTS_JSON bo'sh");
    process.exit(1);
  }

  console.log(`Boshlandi: ${accounts.length} ta hisob, ${new Date().toISOString()}`);
  const results = await runAll(accounts, {
    delayMs: Number(process.env.DELAY_MS || 1200),
    onResult: (r) => {
      console.log(
        `${r.ok ? 'OK  ' : 'FAIL'} ${r.login} id=${r.userId || '-'} ${
          r.error ? 'err=' + r.error : ''
        } ${r.errorDetail ? '| ' + r.errorDetail : ''}`
      );
    },
  });

  const ok = results.filter((r) => r.ok).length;
  const fail = results.length - ok;
  console.log(`Tugadi: OK=${ok} FAIL=${fail} ${new Date().toISOString()}`);
  process.exit(fail === 0 ? 0 : 2);
})().catch((e) => {
  console.error('Fatal:', e && e.message ? e.message : e);
  process.exit(1);
});
