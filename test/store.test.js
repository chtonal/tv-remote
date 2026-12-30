'use strict';
/** Store testleri: atomik yazma + bozuk JSON kurtarma (P2-12 regresyonu). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvremote-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('load(): dosya yoksa default doner', (t) => {
  const dir = tmpDir(t);
  const s = new Store(path.join(dir, 'yok.json'));
  assert.deepEqual(s.load({ a: 1 }), { a: 1 });
});

test('save() + load(): girdi/chiqti ayni', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'sub', 'tvs.json'); // alt dizin yok edilmeli
  const s = new Store(file);
  const data = { tvs: [{ ip: '203.0.113.90', psk: '0000' }] };
  s.save(data);
  assert.deepEqual(s.load({}), data);
  assert.ok(fs.existsSync(file), 'save() alt dizini olusturmalı');
});

test('save(): ardiinda .tmp dosyasi kalmamali (atomiklik)', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  new Store(file).save({ a: 1 });
  assert.ok(!fs.existsSync(file + '.tmp'), 'tmp dosyasi silinmemis');
  assert.ok(fs.existsSync(file), 'hedef dosya yok');
});

test('load(): bozuk JSON -> default + .bad yedeği (P2-12)', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  fs.writeFileSync(file, '{ bozuk: json, eksir }');
  const s = new Store(file);

  // consola basan uyariyi sustur ki test cikisi temiz kalsin
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    const result = s.load({ tvs: [] });
    assert.deepEqual(result, { tvs: [] }, 'bozuk dosyada default donmeli');
  } finally {
    console.warn = origWarn;
  }

  assert.ok(fs.existsSync(file + '.bad'), 'bozuk dosya .bad olarak yedeklenmeli');
  assert.equal(fs.readFileSync(file + '.bad', 'utf8'), '{ bozuk: json, eksir }', 'yedek icerik bozulmamali');
});

test('load(): bos dosya -> default', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  fs.writeFileSync(file, '');
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(new Store(file).load({ tvs: [] }), { tvs: [] });
  } finally {
    console.warn = origWarn;
  }
});

/* SKEMA KORUMASI regresyonu.
   Neden: once 'null' gecerli JSON oldugu icin default'a dusurulmuyordu;
   ama server'da `db.tvs.length` gibi cagrilar yuzunden `null`/dizi/sayi
   gibi degerler 500'e yol aciyordu. Artik tip uyusmazligi da "bozuk"
   sayiliyor: .bad'e yedeklenir, varsayilana dusulur. */
test('load(): tip uyusmazligi (null/dizi/sayi) -> default + .bad', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    // null
    fs.writeFileSync(file, 'null');
    assert.deepEqual(new Store(file).load({ tvs: [] }), { tvs: [] }, 'null default donmeli');
    assert.ok(fs.existsSync(file + '.bad'), 'null .bad yapilmali');

    // dizi (nesne beklenirken)
    fs.unlinkSync(file + '.bad');
    fs.writeFileSync(file, '[1,2,3]');
    assert.deepEqual(new Store(file).load({ tvs: [] }), { tvs: [] }, 'dizi default donmeli');

    // sayi
    fs.unlinkSync(file + '.bad');
    fs.writeFileSync(file, '42');
    assert.deepEqual(new Store(file).load({ tvs: [] }), { tvs: [] }, 'sayi default donmeli');
  } finally {
    console.warn = origWarn;
  }
});

test('load(): array default ile tip uyusmazligi -> array default', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  fs.writeFileSync(file, '42');
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(new Store(file).load([]), [], 'sayi -> bos array default');
  } finally {
    console.warn = origWarn;
  }
});

test('load(): gecerli nesne korunur (skema korumasi yan etkisiz)', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  const data = { tvs: [{ id: 1, ip: '203.0.113.90' }], nextId: 2 };
  fs.writeFileSync(file, JSON.stringify(data));
  assert.deepEqual(new Store(file).load({ tvs: [], nextId: 1 }), data, 'gecerli veri degismemeli');
  assert.ok(!fs.existsSync(file + '.bad'), 'gecerli veri .bad yapilmamali');
});
/* DERİN ŞEKİL KORUMASI regresyonu (tur 6 / pass 2).
   Neden: üst-seviye tip guard'ı {"tvs":"x"} gibi GEÇERLİ-JSON-İÇ-BOZUK dosyayı
   kaçırıyordu (tvs dizi değil) → karantinaya alınmıyordu → server'da db.tvs.find
   TypeError ile kalıcı bozuk (canlı doğrulandı: .bad:false, corrupt return).
   _deepShapeOk: defaultValue'daki her dizi-alan parsed'da da dizi olmalı. */
test('load(): iç dizi alanı bozuk (tvs/macros dizi değil) -> default + .bad', (t) => {
  const dir = tmpDir(t);
  const file = path.join(dir, 'tvs.json');
  const origWarn = console.warn;
  console.warn = () => {};
  try {
    // tvs string (dizi olmalı)
    fs.writeFileSync(file, JSON.stringify({ tvs: 'BOZUK', nextId: 1 }));
    assert.deepEqual(new Store(file).load({ tvs: [], nextId: 1 }), { tvs: [], nextId: 1 }, 'iç bozuk tvs -> default');
    assert.ok(fs.existsSync(file + '.bad'), 'iç bozuk tvs .bad yapilmali');

    // macros string (macros.json şeması — genrik guard)
    fs.unlinkSync(file + '.bad');
    fs.writeFileSync(file, JSON.stringify({ macros: 'X', nextId: 1 }));
    assert.deepEqual(new Store(file).load({ macros: [], nextId: 1 }), { macros: [], nextId: 1 }, 'iç bozuk macros -> default');

    // tvs alanı tamamen EKSİK
    fs.unlinkSync(file + '.bad');
    fs.writeFileSync(file, JSON.stringify({ nextId: 1 }));
    assert.deepEqual(new Store(file).load({ tvs: [], nextId: 1 }), { tvs: [], nextId: 1 }, 'eksik tvs -> default');
  } finally {
    console.warn = origWarn;
  }
});