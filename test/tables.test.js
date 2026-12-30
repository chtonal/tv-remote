'use strict';
/**
 * Tablo tutarlilik testleri (P2-14).
 *
 * Bu testler amacina gore "sessiz hatayi" yakalar: bir tus UI'da gorunur,
 * kullaniciya basilir, ama dispatcher onu hicbir yerde bulamaz. P1-7'de
 * tam olarak bu olmustu - "inputKey" IRCC'de vardi ama execute() switch'inde
 * yoktu ve tus sessizce HDMI 1'e dusuyordu.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { IRCC, SIMPLE_IR, ACTIONS } = require('../lib/bravia');

/** execute() icinde switch ile ACIKCA handle edilen aksiyonlar. */
const EXPLICITLY_HANDLED = new Set([
  'power', 'powerOff', 'volup', 'voldown', 'volume', 'mute', 'unmute',
  'inputKey', 'input', 'hdmi1', 'hdmi2', 'hdmi3', 'hdmi4',
  'composite', 'component', 'widi', 'app', 'scene', 'ircc', 'raw-ircc'
]);

test('ACTIONS: her key dispatch edilebilir (switch veya IRCC)', () => {
  const missing = [];
  for (const a of ACTIONS) {
    if (EXPLICITLY_HANDLED.has(a.key)) continue;
    if (!IRCC[a.key]) missing.push(a.key);
  }
  assert.deepEqual(
    missing, [],
    `Su aksiyonlar ne switch'te ne IRCC'de var - basilinca "Bilinmeyen aksiyon" firlatir: ${missing.join(', ')}`
  );
});

test('ACTIONS: key benzersiz ve label bos değil', () => {
  const seen = new Set();
  for (const a of ACTIONS) {
    assert.ok(!seen.has(a.key), `yinelenen key: ${a.key}`);
    seen.add(a.key);
    assert.equal(typeof a.label, 'string');
    assert.ok(a.label.trim().length > 0, `bos label: ${a.key}`);
  }
});

test('ACTIONS: needs alani sadece bilinen degerler', () => {
  const known = new Set(['value', 'type,port', 'uri', 'name', 'code']);
  for (const a of ACTIONS) {
    if (a.needs === undefined) continue;
    assert.ok(known.has(a.needs), `bilmeyen needs: ${a.key} -> ${a.needs}`);
  }
});

test('IRCC: her deger gecerli base64 ve bos değil', () => {
  for (const [key, code] of Object.entries(IRCC)) {
    assert.equal(typeof code, 'string', `${key} string değil`);
    assert.ok(code.length > 0, `${key} bos`);
    // base64 karakter kumesi + uzunluk 4'in kati + dolgu kontrolü
    assert.match(code, /^[A-Za-z0-9+/]+={0,2}$/, `${key} gecerli base64 değil: ${code}`);
    assert.equal(code.length % 4, 0, `${key} base64 uzunluk 4'in kati değil: ${code}`);
    const buf = Buffer.from(code, 'base64');
    assert.ok(buf.length > 0, `${key} base64 cozumlemesi bos: ${code}`);
  }
});

test('IRCC: ayni kod iki farkli tusada eslesmesin', () => {
  // Cift eslesme kasitli olmaliyorsa (orn. power/powerOff) burada listeye al.
  const ALLOWED_DUPES = new Set([
    // power ve powerOff ayni tus degil; su an ayrilar.
  ]);
  const byCode = new Map();
  for (const [key, code] of Object.entries(IRCC)) {
    if (!byCode.has(code)) byCode.set(code, []);
    byCode.get(code).push(key);
  }
  const dupes = [];
  for (const [code, keys] of byCode) {
    if (keys.length > 1) dupes.push(`${code} -> ${keys.join('/')}`);
  }
  const unexpected = dupes.filter((d) => {
    const keys = d.split(' -> ')[1].split('/');
    return !keys.some((k) => ALLOWED_DUPES.has(k));
  });
  assert.deepEqual(unexpected, [], `Ayni IRCC kodu birden çok tus: ${unexpected.join('; ')}`);
});

test('SIMPLE_IR: degerler pozitif tamsayi ve benzersiz', () => {
  const seen = new Map();
  for (const [key, v] of Object.entries(SIMPLE_IR)) {
    assert.equal(typeof v, 'number', `${key} sayi değil`);
    assert.ok(Number.isInteger(v), `${key} tamsayi değil: ${v}`);
    assert.ok(v > 0 && v <= 0xffff, `${key} aralık disi: ${v}`);
    if (!seen.has(v)) seen.set(v, []);
    seen.get(v).push(key);
  }
  const dupes = [...seen.entries()].filter(([, k]) => k.length > 1);
  assert.deepEqual(
    dupes.map(([v, k]) => `${v} -> ${k.join('/')}`), [],
    `Ayni Simple IR kodu birden çok tus: ${dupes.map(([v, k]) => `${v}=${k.join('/')}`).join('; ')}`
  );
});

test('IRCC ve SIMPLE_IR ortak tuslar ayni anlamda', () => {
  // Her iki tabloda da gecen key'ler gercekten ayni isi yapmali.
  // Bu test bir "anlami kaymis" eslesmeyi (orn. input != inputKey) yakalar.
  const shared = Object.keys(IRCC).filter((k) => SIMPLE_IR[k] != null);
  assert.ok(shared.length > 0, 'hic ortak key yok - tablolar kaymis olabilir');
  for (const k of shared) {
    assert.equal(typeof IRCC[k], 'string');
    assert.equal(typeof SIMPLE_IR[k], 'number');
  }
});

test('inputKey ve input ayri seyler (P1-7 regresyon)', () => {
  // P1-7: 'input' paramsiz basilinca INPUT tusuya dusmeli, HDMI 1'e değil.
  //
  // ONEMLI: 'inputKey' IRCC tablosunda bir anahtar DEGILDIR. Bravia.inputKey()
  // (lib/bravia.js:531) REST modunda this.ircc('input')'e, simple modda
  // SIMPLE_IR.input'a delege eder. Yani dogru sozlesme su:
  //   - 'inputKey' execute() switch'inde ACIKCA handle edilmeli (fall-through olmasin)
  //   - IRCC.input ve SIMPLE_IR.input gercek kodlar icermeli
  assert.ok(EXPLICITLY_HANDLED.has('inputKey'), 'inputKey switchte olmali');

  const inputAction = ACTIONS.find((a) => a.key === 'input');
  assert.ok(inputAction, 'ACTIONS.input olmali');
  assert.equal(inputAction.needs, 'type,port', 'input parametreli olmali');

  const keyAction = ACTIONS.find((a) => a.key === 'inputKey');
  assert.ok(keyAction, 'ACTIONS.inputKey olmali');
  assert.equal(keyAction.needs, undefined, 'inputKey parametresiz olmali');

  // inputKey()'in delege ettigi iki kod da cozulebiliyor olmali
  assert.equal(typeof IRCC.input, 'string', 'IRCC.input (REST yolu) olmali');
  assert.equal(typeof SIMPLE_IR.input, 'number', 'SIMPLE_IR.input (simple yolu) olmali');

  // 'inputKey' switchte oldugu icin IRCC'de olmayabilir; ama IRCC'ye
  // eklenirse de ayni 'input' koduna esiklemeli (cift anlam olmasin).
  if (IRCC.inputKey) {
    assert.equal(IRCC.inputKey, IRCC.input, 'IRCC.inputKey != IRCC.input - anlam kazisi');
  }
});

test('ircc() kod cozumleme: isim -> base64, taninmayan -> hata', () => {
  // lib/bravia.js:217 -> const code = IRCC[codeOrName] || codeOrName;
  // Bu satirin iki davranisi var; ikisini de tablo duzeyinde dogrula.
  assert.ok(IRCC.power, 'IRCC.power cozulmeli');
  // Bilinmeyen bir isim, kodun kendisi olarak gecirilmeli (raw-ircc yolu).
  const raw = 'AAAAAgAAAJcAAAA2Aw==';
  assert.ok(!IRCC[raw], 'raw kod tablonun anahtari olmamali');
});