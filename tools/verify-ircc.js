'use strict';
/**
 * P1-8 — IRCC / Simple IR kod dogrulama araci.
 *
 * İKİ otoritatif kaynaga karsilastirir:
 *
 *  1. tools/reference/sony-simple-ip-ircc.json
 *     Sony'nin RESMI dokümanindaki "IR Commands" tablosu
 *     (pro-bravia.sony.net/remote-display-control/simple-ip-control/).
 *
 *  2. tools/reference/tv-remote-controller-info.json
 *     GERCEK TV'den alinan getRemoteControllerInfo yaniti (117 komut).
 *     Sony'nin IRCC-IP dokümani ayni veriyi REST uzerinden almaya imkan
 *     verdigini soyluyor:
 *       POST /sony/system  {"method":"getRemoteControllerInfo", ...}
 *
 * Referansi tazelemek icin:
 *   curl -s -X POST http://<TV-IP>/sony/system \
 *     -H 'Content-Type: application/json' -H 'X-Auth-PSK: <PSK>' \
 *     -d '{"method":"getRemoteControllerInfo","params":[],"id":1,"version":"1.0"}' \
 *     -o tools/reference/tv-remote-controller-info.json
 *
 * Kullanim:
 *   node tools/verify-ircc.js            # rapor + CI için exit code
 *   node tools/verify-ircc.js --verbose  # her kodu tek tek yazdir
 */
const fs = require('node:fs');
const path = require('node:path');
const { IRCC, SIMPLE_IR } = require('../lib/bravia');

const REF_DIR = path.join(__dirname, 'reference');
const SIMPLE_REF = path.join(REF_DIR, 'sony-simple-ip-ircc.json');
const TV_REF = path.join(REF_DIR, 'tv-remote-controller-info.json');

const VERBOSE = process.argv.includes('--verbose');

/** Bizim anahtarlarimizi Sony'nin isimlerine esliyoruz. */
const IRCC_ALIAS = {
  power: 'TvPower', powerOff: 'PowerOff', home: 'Home', options: 'Options',
  back: 'Return', up: 'Up', down: 'Down', left: 'Left', right: 'Right',
  ok: 'Confirm', red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue',
  volup: 'VolumeUp', voldown: 'VolumeDown', mute: 'Mute',
  chup: 'ChannelUp', chdown: 'ChannelDown',
  display: 'Display', input: 'Input', audio: 'Audio',
  subtitle: 'SubTitle', dot: 'DOT', picoff: 'PicOff', wide: 'Wide',
  jump: 'Jump', syncmenu: 'SyncMenu', forward: 'Forward', play: 'Play',
  rewind: 'Rewind', prev: 'Prev', stop: 'Stop', next: 'Next', pause: 'Pause',
  flashplus: 'FlashPlus', flashminus: 'FlashMinus', video2: 'Video2',
  picturemode: 'PictureMode', demo: 'DemoSurround',
  hdmi1: 'Hdmi1', hdmi2: 'Hdmi2', hdmi3: 'Hdmi3', hdmi4: 'Hdmi4',
  actionmenu: 'ActionMenu', help: 'Help', androidmenu: 'AndroidMenu',
  num0: 'Num0', num1: 'Num1', num2: 'Num2', num3: 'Num3', num4: 'Num4',
  num5: 'Num5', num6: 'Num6', num7: 'Num7', num8: 'Num8', num9: 'Num9'
};

const SIMPLE_ALIAS = Object.assign({}, IRCC_ALIAS, {
  power: 'TVPower', picoff: 'PictureOff', dot: 'DOT',
  hdmi1: 'HDMI1', hdmi2: 'HDMI2', hdmi3: 'HDMI3', hdmi4: 'HDMI4',
  sleeptimer: 'SleepTimer', sleep: 'Sleep'
});

function norm(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function readJson(file, label) {
  if (!fs.existsSync(file)) {
    console.error(`  REFERANS YOK: ${file} (${label})`);
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`  BOZUK REFERANS ${file}: ${e.message}`);
    return null;
  }
}

let failures = 0;
let checked = 0;

function check(table, alias, refMap, sourceLabel) {
  console.log(`\n── ${sourceLabel} ──`);
  if (!refMap) { console.log('  atlandi (referans yok)'); return; }

  const normalized = new Map();
  for (const [name, code] of Object.entries(refMap)) normalized.set(norm(name), code);

  const ok = [], bad = [], unmapped = [];
  const matchedRef = new Set(); // eslesen Sony isimleri (normallenmis)

  for (const [key, code] of Object.entries(table)) {
    const sonyName = alias[key] || key;
    const refCode = normalized.get(norm(sonyName));
    if (refCode === undefined) { unmapped.push(`${key}->${sonyName}`); continue; }
    checked++;
    if (String(refCode) === String(code)) {
      ok.push(key);
      matchedRef.add(norm(sonyName));
      if (VERBOSE) console.log(`  OK    ${key.padEnd(14)} ${code}  (= Sony "${sonyName}")`);
    } else {
      bad.push(`      ${key}: bizde=${code}  Sony("${sonyName}")=${refCode}`);
      failures++;
    }
  }

  console.log(`  eslesen: ${ok.length}/${Object.keys(table).length}`);
  if (bad.length) {
    console.log(`  *** HATALI KOD (${bad.length}) ***`);
    bad.forEach((l) => console.log(l));
  }
  if (unmapped.length) {
    console.log(`  eslesmeyen anahtarlar (${unmapped.length}): ${unmapped.join(', ')}`);
  }
  // Referansta olup bizde karsiligi olmayanlar — eksiklik değil, bilgi.
  const missing = Object.keys(refMap).filter((n) => !matchedRef.has(norm(n)));
  if (missing.length) {
    console.log(`  referansta fazla (${missing.length}): ${missing.slice(0, 12).join(', ')}${missing.length > 12 ? ' ...' : ''}`);
  }
}

/**
 * Doğrulamayı çalıştır. Dönüş: { checked, failures, simpleFound, tvFound }
 * `quiet` verilirse hiçbir şey yazdırmaz (testler için).
 */
function verify({ quiet = false } = {}) {
  const log = quiet ? () => {} : console.log;
  const origLog = console.log;
  if (quiet) console.log = () => {};
  failures = 0;
  checked = 0;

  try {
    log('P1-8 — IRCC / Simple IR kod dogrulama');
    log('='.repeat(52));

    const simpleRef = readJson(SIMPLE_REF, 'Sony resmi Simple IP IR Commands tablosu');
    if (simpleRef) {
      check(SIMPLE_IR, SIMPLE_ALIAS, simpleRef.codes,
        'SIMPLE_IR  vs  Sony resmii belgesi (Simple IP control)');
    }

    const tvRaw = readJson(TV_REF, "gercek TV'den getRemoteControllerInfo");
    let tvFound = false;
    if (tvRaw) {
      const list = Array.isArray(tvRaw.result) && Array.isArray(tvRaw.result[1])
        ? tvRaw.result[1] : null;
      if (!list) {
        if (!quiet) console.error('\n  TV referansi beklenen yapida degil (result[1] dizi olmali)');
        failures++;
      } else {
        tvFound = true;
        const tvMap = {};
        for (const e of list) tvMap[e.name] = e.value;
        log(`\n  TV referansi: ${list.length} komut`);
        check(IRCC, IRCC_ALIAS, tvMap,
          `IRCC  vs  gercek TV (getRemoteControllerInfo, ${list.length} komut)`);
      }
    }

    log('\n' + '='.repeat(52));
    if (failures === 0) {
      log(`SONUC: ${checked} kod dogrulandi, HATA YOK ✓`);
    } else {
      log(`SONUC: ${failures} HATALI kod ✗`);
    }
    return { checked, failures, simpleFound: !!simpleRef, tvFound };
  } finally {
    console.log = origLog;
  }
}

module.exports = { verify, IRCC_ALIAS, SIMPLE_ALIAS, norm };

if (require.main === module) {
  const r = verify({});
  process.exit(r.failures === 0 ? 0 : 1);
}