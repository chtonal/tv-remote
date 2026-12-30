/**
 * crash-surface / proces kararlılığı regresyonu (tur 9 / pass 2).
 *
 * Sorun: server.js'de proses-seviyesi `uncaughtException`/`unhandledRejection`
 * yakalayıcısı YOKtu. Bilinen async/sync yollar (`.catch` + `onRequest` try/catch)
 * korunuyor, AMA beklenmedik bir throw (timer / event-callback / denetim-dışı kod
 * yolu) olursa proces hard-crash yapıyordu → graceful cleanup (SSE end, conn
 * dispose, saveDb) ÇALIŞMIYOR: SSE istemcileri asılı kalıyor, son DB yazısı
 * kayboluyor, TV soketleri sızıyor.
 *
 * Düzeltme: proses-seviyesi yakalayıcılar → '[fatal]' log + graceful shutdown +
 * non-zero exit (systemd/Docker `Restart=on-failure` tetiklenir).
 *
 * Yöntem: `node -e "require(server.js); setTimeout(() => { <trigger> }, ms)"` —
 * server.js yüklenir (handler'lar kurulur), sonra kasten yakalanmamış istisna /
 * rejection fırlatılır. '[fatal]' log + exit(1) beklenir.
 * Break-test: handler'ları kaldır → hard crash ('[fatal]' yok) → FAIL.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');

/** server.js'i izole dataDir + PORT=0 ile yükleyip `delayMs` sonra `trigger` kodunu
 *  çalıştır. Çıktı (stdout+stderr) + exit code/signal döner. */
function runServer(trigger, delayMs = 300) {
  return new Promise((resolve) => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-surface-'));
    const script = `require(${JSON.stringify(SERVER)}); setTimeout(() => { ${trigger} }, ${delayMs});`;
    const proc = spawn(process.execPath, ['-e', script], {
      env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    proc.stdout.on('data', (d) => { out += d; });
    proc.stderr.on('data', (d) => { out += d; });
    const force = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 9000);
    proc.on('exit', (code, signal) => {
      clearTimeout(force);
      try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
      resolve({ code, signal, out });
    });
  });
}

test('yakalanmamış istisna → graceful shutdown: [fatal] log + temiz exit(1)', async () => {
  const { code, signal, out } = await runServer("throw new Error('crash-surface-test')");
  // Birincil kanıt: handler '[fatal]' logladı (fix öncesi: hard crash, bu log YOK).
  assert.match(out, /\[fatal\] yakalanmamış istisna/,
    `uncaughtException handler '[fatal]' loglamalı, çıkan:\n${out.slice(-600)}`);
  // graceful shutdown izi (cleanup çalıştı: SSE/conn kapatma logu).
  assert.match(out, /bağlantılar kapatılıyor/, 'graceful shutdown logu görünmeli');
  // fatal → non-zero exit (systemd on-failure restart). Signal ile değil, kod ile.
  assert.equal(signal, null, `signal ile ölmemeli (graceful exit beklenir), signal=${signal}`);
  assert.equal(code, 1, `fatal → exit(1) beklenirken code=${code}`);
});

test('yakalanmamış promise rejection → graceful shutdown: [fatal] log + exit(1)', async () => {
  const { code, signal, out } = await runServer("Promise.reject(new Error('rejection-test'))");
  assert.match(out, /\[fatal\] işlenmemiş promise rejection/,
    `unhandledRejection handler '[fatal]' loglamalı, çıkan:\n${out.slice(-600)}`);
  assert.match(out, /bağlantılar kapatılıyor/, 'graceful shutdown logu görünmeli');
  assert.equal(signal, null, `signal ile ölmemeli, signal=${signal}`);
  assert.equal(code, 1, `fatal → exit(1) beklenirken code=${code}`);
});

test('normal SIGTERM shutdown bozulmadı: graceful exit(0), [fatal] YOK', async () => {
  // shutdown(signal, exitCode=0) refactor'ı SİNYAL yolunu bozmamalı:
  // SIGTERM → '[fatal]' YOK (fatal handler'lar değil) + exit(0).
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-surface-'));
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: '0', TV_DATA_DIR: dataDir, TV_REDISCOVER: '0', TV_REMOTE_PIN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  // Ayağa kalkmasını bekle (LAN URL logu), sonra SIGTERM.
  await new Promise((resolve) => {
    const t = setInterval(() => { if (/127\.0\.0\.1:\d+/.test(out)) { clearInterval(t); resolve(); } }, 100);
    setTimeout(() => { clearInterval(t); resolve(); }, 8000);
  });
  const exited = new Promise((resolve) => proc.on('exit', (code, signal) => resolve({ code, signal })));
  proc.kill('SIGTERM');
  const { code, signal } = await exited;
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  assert.doesNotMatch(out, /\[fatal\]/, 'normal SIGTERM fatal loglamamalı');
  assert.equal(code, 0, `SIGTERM → graceful exit(0) beklenirken code=${code} signal=${signal}`);
});