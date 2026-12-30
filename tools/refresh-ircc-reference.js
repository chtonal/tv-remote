'use strict';
/**
 * Gerçek TV'den `getRemoteControllerInfo` çekip IRCC referansını tazeler.
 *
 * Sony'nin IRCC-IP dokümanı bu veriyi REST üzerinden almaya imkân verdiğini
 * söylüyor ("Key and IRCC code — the following information can also be
 * obtained by calling getRemoteControllerInfo via the REST API"). Yani
 * model-ozel doğrulama TV'ye BAĞIMLI DEĞİL, television kendisinden alınabilir.
 *
 * Bu çağrı SALT-OKUNUR — TV'nin durumunu değiştirmez.
 *
 * Kullanim:
 *   node tools/refresh-ircc-reference.js 203.0.113.90 0000
 *   TV_IP=203.0.113.90 TV_PSK=0000 node tools/refresh-ircc-reference.js
 *
 * Çıktı: tools/reference/tv-remote-controller-info.json
 */
const fs = require('node:fs');
const path = require('node:path');

const ip = process.argv[2] || process.env.TV_IP;
const psk = process.argv[3] || process.env.TV_PSK || '';

if (!ip) {
  console.error('usage: node tools/refresh-ircc-reference.js <TV_IP> [PSK]');
  console.error('   or: TV_IP=203.0.113.90 TV_PSK=0000 node tools/refresh-ircc-reference.js');
  process.exit(2);
}

const OUT = path.join(__dirname, 'reference', 'tv-remote-controller-info.json');

async function main() {
  const url = `http://${ip}/sony/system`;
  const body = JSON.stringify({
    method: 'getRemoteControllerInfo',
    params: [],
    id: 1,
    version: '1.0'
  });

  console.log(`TV soruluyor: ${url}`);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Auth-PSK': psk
      },
      body,
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    console.error(`HTTP ${res.status} ${res.statusText} — TV yanit vermedi.`);
    console.error('Kontrol et: TV acik mi, ayni agda mi, PSK dogru mu?');
    process.exit(1);
  }

  const json = await res.json();
  const list = Array.isArray(json.result) && Array.isArray(json.result[1]) ? json.result[1] : null;
  if (!list || !list.length) {
    console.error('Beklenen yapida komut listesi bulunamadi (result[1]).');
    console.error('Yanit: ' + JSON.stringify(json).slice(0, 300));
    process.exit(1);
  }

  // ONEMLI: _source alanina TV'nin IP'sini YAZMIYORUZ. Bu dosya depoya
  // gomulur ve repo public olabilecegi icin ev ag topolojisi sizmasin.
  const payload = {
    _source: 'getRemoteControllerInfo from a Sony Bravia TV',
    _retrieved: new Date().toISOString(),
    _note: 'Salt-okunur referans. Tazelemek icin: npm run ircc:refresh',
    result: json.result
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 2));

  console.log(`Kaydedildi: ${OUT}`);
  console.log(`Komut sayisi: ${list.length}`);
  console.log();
  console.log('Simdi dogrula:  npm run ircc:verify');
}

main().catch((e) => {
  console.error(`HATA: ${e.message}`);
  process.exit(1);
});