'use strict';
/**
 * API giriş doğrulama + eşzamanlılık entegrasyon testi.
 *
 * Neden: siyah-kutu fuzz testi üç gerçek hata buldu (commit öncesi denetim):
 *   1) port:"abc" / port:{} / name:{a:1} gibi çöp değerler 200 ile kabul
 *      edilip tvs.json'a yazılıyordu → sonra net.connect'i bozar.
 *   2) Geçersiz/eksik IP 502 (5xx) döndürüyordu → doğru kod 400 (istemci hatası).
 *   3) addTv find→await detect→push arasında race vardı: eşzamanlı aynı IP
 *      → kopya kayıt (3 paralel POST 3 kayıt üretiyordu).
 *
 * Bu test gerçek sunucuyu spawn eder (TV_DATA_DIR ile izole, PORT=0 ile rastgele
 * port), girişleri doğrular ve race değişmezini (kopya yok) kontrol eder.
 * CI (ios-build.yml) `npm test` koşmadığı için bu test yalnızca lokalde çalışır.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SERVER = path.join(__dirname, '..', 'server.js');
let proc = null;
let baseUrl = null;
let dataDir = null;

function startServer() {
  return new Promise((resolve, reject) => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-api-'));
    fs.writeFileSync(path.join(dataDir, 'tvs.json'), '{"tvs":[],"nextId":1}');
    fs.writeFileSync(path.join(dataDir, 'macros.json'), '{"macros":[]}');
    proc = spawn(process.execPath, [SERVER], {
      env: {
        ...process.env,
        PORT: '0',                 // rastgele boş port
        TV_DATA_DIR: dataDir,      // gerçek data/'ya dokunma
        TV_REDISCOVER: '0',        // sweeper gürültüsü olmasın
        TV_REMOTE_PIN: '',         // auth kapalı
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error('sunucu 12sn içinde hazır olmadı:\n' + out)); }
    }, 12000);
    proc.stdout.on('data', (d) => {
      out += d;
      const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        baseUrl = 'http://127.0.0.1:' + m[1];
        setTimeout(resolve, 150);   // listen callback'inin tam oturması için
      }
    });
    proc.stderr.on('data', (d) => { out += d; });
    proc.on('exit', (code) => {
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error('sunucu erken çıktı (code ' + code + '):\n' + out)); }
    });
  });
}

function stopServer() {
  return new Promise((resolve) => {
    const cleanup = () => {
      try { if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
      proc = null; baseUrl = null; dataDir = null;
      resolve();
    };
    if (!proc || proc.exitCode !== null) return cleanup();
    const force = setTimeout(() => { try { proc.kill('SIGKILL'); } catch {} }, 3000);
    proc.on('exit', () => { clearTimeout(force); cleanup(); });
    try { proc.kill('SIGTERM'); } catch {}
  });
}

async function postTvs(body, raw) {
  const res = await fetch(baseUrl + '/api/tvs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw !== undefined ? raw : JSON.stringify(body),
  });
  let txt = ''; try { txt = await res.text(); } catch {}
  return { code: res.status, txt };
}
async function getTvs() { const r = await fetch(baseUrl + '/api/tvs'); return r.json(); }

before(async () => { await startServer(); });
test('çöp port/isim/psk değerleri 400 ile reddedilir', async () => {
  const cases = [
    ['port="abc"',      { name: 'a', ip: '127.0.0.41', port: 'abc' }],
    ['port=99999',      { name: 'b', ip: '127.0.0.42', port: 99999 }],
    ['port=1.5',        { name: 'c', ip: '127.0.0.43', port: 1.5 }],
    ['port=-1',         { name: 'd', ip: '127.0.0.44', port: -1 }],
    ['port={} (nesne)', { name: 'e', ip: '127.0.0.45', port: {} }],
    ['simplePort="x"',  { name: 'f', ip: '127.0.0.46', simplePort: 'x' }],
    ['name=nesne',      { name: { a: 1 }, ip: '127.0.0.47' }],
    ['psk=nesne',       { name: 'g', ip: '127.0.0.48', psk: { x: 1 } }],
  ];
  for (const [label, body] of cases) {
    const r = await postTvs(body);
    assert.equal(r.code, 400, `${label} → 400 beklenirken ${r.code}: ${r.txt.slice(0, 60)}`);
  }
});

test('ham gövde dizi/boş/eksik alanlar 400 ile reddedilir', async () => {
  const raws = ['[1,2,3]', '{}', '{"name":"x"}', '{"name":"y","ip":""}', '{"name":"z","ip":null}'];
  for (const raw of raws) {
    const r = await postTvs(null, raw);
    assert.equal(r.code, 400, `gövde ${raw} → 400 beklenirken ${r.code}`);
  }
});

test('geçersiz/eksik IP 502 değil 400 döner (HTTP semantiği)', async () => {
  // "Müşteri girişi hatası 5xx olmasın" düzeltmesinin doğrudan regresyonu.
  for (const body of [{ name: 'x' }, { name: 'y', ip: 'not-an-ip' }, { name: 'z', ip: '::1' }]) {
    const r = await postTvs(body);
    assert.equal(r.code, 400, `IP ${JSON.stringify(body.ip)} → 400 beklenirken ${r.code} (502 olamaz)`);
    assert.ok(r.code < 500, 'istemci hatası asla 5xx olmamalı');
  }
});

test('geçerli giriş 200 kabul edilir (sayısal port string dahil)', async () => {
  const r1 = await postTvs({ name: 'ok1', ip: '127.0.0.60' });
  assert.equal(r1.code, 200, r1.txt.slice(0, 80));
  const r2 = await postTvs({ name: 'ok2', ip: '127.0.0.61', port: 8080 });
  assert.equal(r2.code, 200, r2.txt.slice(0, 80));
  const r3 = await postTvs({ name: 'ok3', ip: '127.0.0.62', port: '8080' });
  assert.equal(r3.code, 200, r3.txt.slice(0, 80));
});

test('eşzamanlı aynı IP eklemek kopya kayıt üretmez (race)', async () => {
  const IP = '127.0.0.70';
  // Öncesinde 3 paralel POST 3 kopya üretiyordu (find→await→push race).
  const responses = await Promise.all([
    postTvs({ name: 'race', ip: IP }),
    postTvs({ name: 'race', ip: IP }),
    postTvs({ name: 'race', ip: IP }),
  ]);
  for (const r of responses) assert.ok(r.code < 500, 'race yanıtlarından biri 5xx');
  const list = await getTvs();
  const n = list.tvs.filter((t) => t.ip === IP).length;
  assert.equal(n, 1, `eşzamanlı ekleme ${n} kayıt üretti (tek olmalı)`);
});

test('sıralı yeniden ekleme 409 değil 200 (günceller)', async () => {
  const IP = '127.0.0.71';
  const r1 = await postTvs({ name: 'seq', ip: IP });
  assert.equal(r1.code, 200, r1.txt.slice(0, 60));
  const r2 = await postTvs({ name: 'seq2', ip: IP });
  assert.equal(r2.code, 200, `sıralı yeniden ekleme 200 olmalı, gelen ${r2.code}`);
  const list = await getTvs();
  assert.equal(list.tvs.filter((t) => t.ip === IP).length, 1, 'yine tek kayıt');
});

test('PUT /api/tvs/:id update: geçersiz port/name 400 (ADD ile tutarlı), kısmi değişim yok', async () => {
  // tur 7/p2 regresyonu: UPDATE uçları port/simplePort'u ham parseInt'le kabul
  // ediyordu (port:"abc" → NaN, 99999/-5 → 200 ile kaydedilip TV bozuk portla
  // kalıcı bozuluyordu); ADD coercePort/coerceStr ile 400 dönerdi. UPDATE tutarlı kılındı.
  const created = await postTvs({ name: 'upd-target', ip: '127.0.0.80' });
  assert.equal(created.code, 200, created.txt.slice(0, 60));
  const id = JSON.parse(created.txt).tv.id;
  const put = async (body) => {
    const r = await fetch(`${baseUrl}/api/tvs/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    let txt = ''; try { txt = await r.text(); } catch {}
    return { code: r.status, txt };
  };
  const bad = [
    ['port="abc"', { port: 'abc' }], ['port=99999', { port: 99999 }],
    ['port=-1', { port: -1 }], ['port=1.5', { port: 1.5 }],
    ['simplePort="x"', { simplePort: 'x' }], ['name=nesne', { name: { a: 1 } }],
  ];
  for (const [label, body] of bad) {
    const r = await put(body);
    assert.equal(r.code, 400, `PUT ${label} → 400 beklenirken ${r.code}: ${r.txt.slice(0, 60)}`);
  }
  // kısmi-değişim YOK: geçersiz istekler sonrası tv bozulmamalı (doğrula-önce-uygula)
  const tv = (await getTvs()).tvs.find((t) => t.id === id);
  assert.ok(Number.isInteger(tv.port) && tv.port >= 1 && tv.port <= 65535, `port bozulmuş: ${JSON.stringify(tv.port)}`);
  // geçerli güncelleme → 200 + uygulanır
  const okR = await put({ port: 8080, name: 'upd-ok' });
  assert.equal(okR.code, 200, okR.txt.slice(0, 60));
  const fin = (await getTvs()).tvs.find((t) => t.id === id);
  assert.equal(fin.port, 8080, 'geçerli port uygulanmalı');
  assert.equal(fin.name, 'upd-ok', 'geçerli isim uygulanmalı');
});

test('DB tipleri temiz: port tamsayı, name/psk/ip string', async () => {
  const list = await getTvs();
  assert.ok(list.tvs.length > 0, 'test sırasında en az bir TV eklenmiş olmalı');
  for (const t of list.tvs) {
    assert.ok(Number.isInteger(t.port) && t.port >= 1 && t.port <= 65535, `port geçersiz: ${JSON.stringify(t.port)}`);
    assert.ok(Number.isInteger(t.simplePort) && t.simplePort >= 1 && t.simplePort <= 65535, `simplePort geçersiz: ${JSON.stringify(t.simplePort)}`);
    assert.equal(typeof t.name, 'string', `name string değil: ${JSON.stringify(t.name)}`);
    assert.equal(typeof t.ip, 'string', `ip string değil: ${JSON.stringify(t.ip)}`);
  }
});
after(async () => { await stopServer(); });