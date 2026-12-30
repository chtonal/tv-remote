'use strict';
/**
 * P1-8 — IRCC / Simple IR kodlarinin Sony kaynaklarıyla doğrulanması.
 *
 * Referanslar tools/reference/ altında durur ve depoya gömülüdür:
 *   sony-simple-ip-ircc.json      Sony resmii belgesi (Simple IP control)
 *   tv-remote-controller-info.json GERCEK TV'den getRemoteControllerInfo
 *
 * Referans dosyasi yoksa test.atlandi() ile atlanir — boylece referans
 * olmadan da `npm test` patlamaz.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { verify, norm } = require('../tools/verify-ircc');
const { IRCC, SIMPLE_IR } = require('../lib/bravia');

const REF_DIR = path.join(__dirname, '..', 'tools', 'reference');
const hasSimple = fs.existsSync(path.join(REF_DIR, 'sony-simple-ip-ircc.json'));
const hasTv = fs.existsSync(path.join(REF_DIR, 'tv-remote-controller-info.json'));

test('P1-8: IRCC + SIMPLE_IR Sony kaynaklariyla birebir eslesiyor', { skip: !hasSimple && !hasTv }, () => {
  const r = verify({ quiet: true });
  assert.equal(r.failures, 0, `${r.failures} kod Sony referansiyla eslesmedi`);
  assert.ok(r.checked >= 100, `beklenen >=100 dogrulama, gelen ${r.checked}`);
});

test('P1-8: SIMPLE_IRSony resmii belgesiyle eslesiyor', { skip: !hasSimple }, () => {
  const ref = JSON.parse(fs.readFileSync(path.join(REF_DIR, 'sony-simple-ip-ircc.json'), 'utf8'));
  const byNorm = new Map(Object.entries(ref.codes).map(([k, v]) => [norm(k), v]));
  for (const [key, code] of Object.entries(SIMPLE_IR)) {
    const { SIMPLE_ALIAS } = require('../tools/verify-ircc');
    const sonyName = SIMPLE_ALIAS[key] || key;
    const refCode = byNorm.get(norm(sonyName));
    assert.ok(refCode !== undefined, `Sony referansinda yok: ${key} -> ${sonyName}`);
    assert.equal(String(code), String(refCode), `${key}: bizde=${code} Sony=${refCode}`);
  }
});

test('P1-8: IRCC gercek TV\'nin getRemoteControllerInfo yanıtıyla eslesiyor', { skip: !hasTv }, () => {
  const raw = JSON.parse(fs.readFileSync(path.join(REF_DIR, 'tv-remote-controller-info.json'), 'utf8'));
  const list = raw.result[1];
  assert.ok(Array.isArray(list) && list.length > 100, `TV referansi beklenenden kisa (${list && list.length})`);

  const byNorm = new Map(list.map((e) => [norm(e.name), e.value]));
  const { IRCC_ALIAS } = require('../tools/verify-ircc');
  for (const [key, code] of Object.entries(IRCC)) {
    const sonyName = IRCC_ALIAS[key] || key;
    const refCode = byNorm.get(norm(sonyName));
    assert.ok(refCode !== undefined, `TVreferansinda yok: ${key} -> ${sonyName}`);
    assert.equal(code, refCode, `${key}: bizde=${code} TV=${refCode}`);
  }
});

test('P1-8 notu: Sony\'nin KENDI tablosunda ayni kod birden çok isme', () => {
  // Önemli: bu test bir hata DEĞİL, Sony'nin tasarım gerçeğini belgeler.
  // Örnekler (gerçek TV referansından): Num12 == Enter, Audio == MediaAudioTrack,
  // Input == TvInput, PowerOff == Sleep, PicOff == PictureOff.
  // Dolayısıyla "ayni kod iki farklı tuşa" testi (tables.test.js) yalnızca
  // BİZİM tablomuz için geçerlidir; Sony'ye alias eklerken bu normaldir.
  const raw = JSON.parse(fs.readFileSync(path.join(REF_DIR, 'tv-remote-controller-info.json'), 'utf8'));
  const list = raw.result[1];
  const byCode = new Map();
  for (const e of list) {
    if (!byCode.has(e.value)) byCode.set(e.value, []);
    byCode.get(e.value).push(e.name);
  }
  const collisions = [...byCode.entries()].filter(([, names]) => names.length > 1);
  // En az bir çakışma bulunması beklenir; yoksa referans dosyası şüpheli.
  assert.ok(collisions.length >= 1, 'Sony referansinda hic kod cakismasi yok - referans dosyasi bozuk olabilir');
});