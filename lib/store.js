'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Derin şekil koruması (tur 6 / pass 2): üst-seviye tip doğru olsa bile İÇ
 * dizi alanları bozuk olabilir (ör. {"tvs":"x"} — geçerli JSON ama tvs dizi
 * değil). Böyle bir dosya üst-seviye guard'dan geçer + karantinaya alınmaz →
 * server'da db.tvs.find(...) TypeError → sunucu kalıcı bozuk (canlı doğrulandı).
 * Kural: defaultValue'daki HER dizi-alan, parsed'da da dizi olmalı. Şemayı
 * hardcode ETMEZ (tvs.json ve macros.json için ortak çalışır).
 */
function _deepShapeOk(defaultValue, parsed) {
  if (defaultValue === null || typeof defaultValue !== 'object' || Array.isArray(defaultValue)) return true;
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  for (const key of Object.keys(defaultValue)) {
    if (Array.isArray(defaultValue[key]) && !Array.isArray(parsed[key])) return false;
  }
  return true;
}

/**
 * Tiny JSON file store with atomic writes.
 */
class Store {
  constructor(file) {
    this.file = file;
    this.dir = path.dirname(file);
  }

  load(defaultValue = {}) {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      // Şema koruması: JSON geçerli ama beklenen tip değilse (dizi, sayı, string,
      // null...) server'da db.tvs.length gibi çağrılar 500'e düşürür. Yine de
      // dosyayı .bad'e yedekleyip varsayılana düş — veri kaybı olmaz, sunucu ayakta kalır.
      const wantType = Array.isArray(defaultValue) ? 'array' : typeof defaultValue;
      const gotType = Array.isArray(parsed) ? 'array' : typeof parsed;
      if (gotType !== wantType || parsed === null || parsed === undefined) {
        this._backupCorrupt(`beklenen ${wantType}, gelen ${gotType}`);
        return defaultValue;
      }
      // (Not: `null` typeof'ı "object" olduğu için `null` de bu kontrolle yakalanır.)
      // Derin şekil: iç dizi alanları da doğru tipte olmalı (tur 6/p2 — yoksa
      // geçerli-JSON-iç-bozuk dosya guard'dan geçer, sunucu kalıcı kırılır).
      if (!_deepShapeOk(defaultValue, parsed)) {
        this._backupCorrupt('iç dizi alanı bozuk (beklenen dizi, gelen başka tip)');
        return defaultValue;
      }
      return parsed;
    } catch (err) {
      if (err.code === 'ENOENT') return defaultValue;
      // Bozuk JSON yüzünden sunucu açılışta çökmesin: bozuk dosyayı yedekle, varsayılana düş.
      if (err instanceof SyntaxError) {
        this._backupCorrupt('geçersiz JSON');
        return defaultValue;
      }
      throw err;
    }
  }

  _backupCorrupt(reason) {
    try {
      fs.renameSync(this.file, this.file + '.bad');
      console.warn(`[store] ${this.file} bozuk (${reason}) → ${this.file}.bad olarak yedeklendi, varsayılanla devam ediliyor.`);
    } catch (e) {
      console.warn(`[store] ${this.file} okunamadı: ${e.message}`);
    }
  }

  save(value) {
    if (!fs.existsSync(this.dir)) {
      fs.mkdirSync(this.dir, { recursive: true });
      // P2-15: data/ dizini 700 — icindeki PSK'ler baska kullanicira okunmasin.
      try { fs.chmodSync(this.dir, 0o700); } catch {}
    }
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    // P2-15: once izinleri daralt, sonra atomik rename. data/tvs.json duz
    // metin PSK iceriyor; 664 iken sistemdeki herkes okuyabiliyordu.
    try { fs.chmodSync(tmp, 0o600); } catch {}
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store };
