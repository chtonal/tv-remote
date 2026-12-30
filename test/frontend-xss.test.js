'use strict';
/**
 * Frontend XSS regresyonu (tur 15). STATİK ANALİZ (zero-dep; DOM/tester yok).
 *
 * Neden: public/app.js sunucu hata metnini (err.message) `innerHTML` şablon
 * literaline gömüyordu. err.message TV-kontrollü olabilir — sahte/bozuk TV
 * hata yanıtı (ör. {"error":[400,"<img src=x onerror=…>"]}) sunucu mesajına
 * sızar → innerHTML'de script çalıştırma (PIN cookie / TV kontrolü riski).
 * Düzeltme: err.message ve ham TV/kullanıcı verisi (name/title/ip/model/uri)
 * artık YALNIZCA textContent ile çiziliyor; innerHTML sadece statik yapı +
 * kontrollü ternary. Bu test app.js kaynağını tarar ve geri dönüşü yakalar.
 *
 * SINIRLILIK: gerçek tarayıcı/DOM yok → davranışsal değil statik test; ama
 * "ham veri innerHTML'e gömülmez" kuralını makine kontrolüne alır.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');

// Tüm `innerHTML = \`...\`` şablon literal gövdeleri (çok satırlı dahil).
function innerHTMLTemplates(text) {
  const out = [];
  const re = /innerHTML\s*=\s*`([\s\S]*?)`/g;
  let m;
  while ((m = re.exec(text)) !== null) out.push(m[1]);
  return out;
}

test('innerHTML şablonlarına err.message gömülmez', () => {
  const bad = innerHTMLTemplates(src).filter((t) => /\$\{\s*err\.message/.test(t));
  assert.deepEqual(bad, [], `err.message innerHTML'e gömülü (${bad.length} adet) — tur 15 düzeltmesi geri alınmış`);
});

test('hata mesajları textContent ile çizilir (tur 15 düzeltmesi mevcut)', () => {
  assert.match(src, /textContent\s*=\s*err\.message/, 'apps hata mesajı textContent olmalı');
  assert.match(src, /textContent\s*=\s*'Tarama hatası: '\s*\+\s*err\.message/, 'tarama hatası textContent olmalı');
});

test('innerHTML şablonlarına ham TV/kullanıcı verisi (name/title/ip/model/uri) gömülmez', () => {
  const untrusted = /\$\{[^}]*(?:err\.message|\b\w+\.(?:name|title|ip|model|uri))\b/;
  const offenders = [];
  for (const t of innerHTMLTemplates(src)) {
    for (const ex of (t.match(/\$\{[^}]*\}/g) || [])) if (untrusted.test(ex)) offenders.push(ex.trim());
  }
  assert.deepEqual(offenders, [], `ham veri innerHTML'e gömülü: ${offenders.join(' | ')}`);
});
test('app-icon (appStyle) çıktısı st.glyph/st.bg innerHTML yerine textContent/style ile çizilir (tur 15·p2)', () => {
  // st.glyph = app.title'ın ilk harfi; st.bg = app.title'dan hash (veya statik
  // APP_STYLE). İkisi de TV-kontrollü app.title/app.icon'dan TÜREİR. Tek karakter
  // bugün XSS oluşturmasa da latent sink + disiplin tutarsızlığı (dinamik veri
  // textContent/style, innerHTML statik yapı). tur 15·p2 bunları app-button
  // innerHTML'inden çıkarıp DOM API (textContent + style.background)'e taşıdı.
  // Geri dönüşü (şablon literaline sızma) ya da fix'in kaybolmasını yakala.
  const bad = innerHTMLTemplates(src).filter((t) => /\$\{\s*st\.(?:glyph|bg)\b/.test(t));
  assert.deepEqual(bad, [], `st.glyph/st.bg innerHTML'e gömülü — tur 15·p2 düzeltmesi geri alınmış`);
  assert.match(src, /icon\.textContent\s*=\s*st\.glyph/, 'app-icon glyph textContent ile çizilmeli');
  assert.match(src, /icon\.style\.background\s*=\s*st\.bg/, 'app-icon bg style özelliği ile ayarlanmalı');
});