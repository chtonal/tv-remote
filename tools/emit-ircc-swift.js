'use strict';
/**
 * tools/emit-ircc-swift.js — IRCC/SIMPLE_IR tablolarını Swift'e üretir.
 *
 * Amaç: ios/BraviaRemote/IRCC.swift içindeki tabloların lib/bravia.js ile
 * DRIFT etmemesi. Tek doğruluk kaynağı Node tarafındaki tablolar; bu araç
 * Swift dosyasındaki `static let table` bloklarını onlardan yeniden yazar.
 *
 *   node tools/emit-ircc-swift.js          # ios/BraviaRemote/IRCC.swift güncelle
 *   node tools/emit-ircc-swift.js --check  # drift var mı? (değişmezse 0)
 */
const fs = require('fs');
const path = require('path');
const { IRCC, SIMPLE_IR } = require('../lib/bravia');

const SWIFT = path.join(__dirname, '..', 'ios', 'BraviaRemote', 'IRCC.swift');

/** Swift dictionary bloğu üret. */
function swiftDict(obj, valueType) {
  const lines = Object.keys(obj).map((k) => {
    const key = JSON.stringify(k);                       // Swift string literal
    const val = valueType === 'String' ? JSON.stringify(obj[k]) : String(obj[k]);
    return `        ${key}: ${val},`;
  });
  return `    static let table: [String: ${valueType}] = [\n${lines.join('\n')}\n    ]`;
}

/** `enum <name>` içindeki ilk `static let table ... ]` bloğunu değiştir.
 *  Değişme satırın BAŞINDAN yapılır; yoksa her çalıştırmada girinti birikir. */
function replaceTable(src, enumName, block) {
  const ei = src.indexOf(`enum ${enumName}`);
  if (ei < 0) throw new Error(`IRCC.swift içinde "enum ${enumName}" bulunamadı`);
  const ti = src.indexOf('static let table', ei);
  if (ti < 0) throw new Error(`"enum ${enumName}" içinde "static let table" bulunamadı`);
  const lineStart = src.lastIndexOf('\n', ti) + 1;      // satır başı (girintisiz)
  const endMarker = '\n    ]';
  const end = src.indexOf(endMarker, ti);
  if (end < 0) throw new Error(`"enum ${enumName}" tablosunun kapanışı bulunamadı`);
  return src.slice(0, lineStart) + block + src.slice(end + endMarker.length);
}

function generate() {
  let src = fs.readFileSync(SWIFT, 'utf8');
  src = replaceTable(src, 'IRCC', swiftDict(IRCC, 'String'));
  src = replaceTable(src, 'SimpleIR', swiftDict(SIMPLE_IR, 'Int'));
  return src;
}

function main() {
  const check = process.argv.includes('--check');
  const generated = generate();

  if (check) {
    const current = fs.readFileSync(SWIFT, 'utf8');
    if (current === generated) {
      console.log(`OK  IRCC.swift tabloları lib/bravia.js ile birebir (${Object.keys(IRCC).length} IRCC + ${Object.keys(SIMPLE_IR).length} SIMPLE_IR)`);
      return;
    }
    console.error('DRIFT  IRCC.swift tabloları lib/bravia.js ile eşleşmiyor — "node tools/emit-ircc-swift.js" ile üretin.');
    process.exit(1);
  }

  fs.writeFileSync(SWIFT, generated);
  console.log(`ios/BraviaRemote/IRCC.swift güncellendi — ${Object.keys(IRCC).length} IRCC + ${Object.keys(SIMPLE_IR).length} SIMPLE_IR değeri lib/bravia.js'ten üretildi.`);
}

main();