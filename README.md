# 📺 Bravia Remote

Ağınızdaki **Sony Bravia** TV'leri kontrol eden, kendi kendine barındırılan (self-hosted) web tabanlı kumanda. Sıfır bağımlılık — sadece Node.js (v18+) gerekir, `npm install` bile yapılmaz.

Bu bilgisayarda çalışır; aynı yerel ağa bağlı **herhangi bir telefon, tablet veya laptop** tarayıcıdan açarak TV'yi kontrol edebilir.

```
┌─────────────┐        HTTP / SSE         ┌──────────────────┐
│  Tarayıcı   │ ◄────────────────────────► │   TvRemote sun. │
│ (her cihaz) │                            │   (Node.js)      │
└─────────────┘                            └────────┬─────────┘
                                         REST API │ SOAP IRCC │ TCP 20060
                                                     ▼
                                              ┌─────────────┐
                                              │  Sony Bravia │
                                              └─────────────┘
```

## Özellikler

- 🔍 **Ağ taraması** — mDNS/Bonjour + alt ağ taraması ile TV'leri otomatik bulma
- 📡 **3 resmi Sony arayüzü desteklenir** (otomatik algılanır):
  | Arayüz | Protokol | Kullanımı |
  |---|---|---|
  | **REST API** | JSON-RPC, `POST /sony/system` vb. | Güç, ses, giriş, uygulama başlatma, durum sorgusu |
  | **IRCC-IP** | SOAP, `POST /sony/ircc` | Tüm kumanda tuşları (home, back, ok, renk tuşları, HDMI…) |
  | **Simple IP control** | TCP 20060, 24 baytlık mesajlar | Eski Bravia'lar için güç/ses/giriş/tuş + **canlı durum bildirimleri** |
- 📱 **Uygulama başlatma** — TV'deki uygulamaları (Netflix, YouTube, Prime Video…) tek dokunuşla açma
- ⚡ **Makrolar** — "Netflix'i aç", "TV + HDMI 2 + ses 20" gibi çok adımlı senaryolar (tüm cihazlarda paylaşımlı)
- 🔄 **Canlı durum** — güç, ses seviyesi, sessizlik, aktif giriş; Simple IP control bildirimleri + düzenli sorgulama
- 🎛️ Tam kumanda: güç, ses±, kanal±, OK/dokunmatik yön tuşları, ana menü, geri, sayı tuşları, oynatma, renk tuşları, HDMI 1-4, AV, diğer tuşlar
- ⌨️ **Klavye kısayolları** — ok tuşları, Enter=OK, Backspace=geri, 0-9 sayılar, P=power, M=sessiz
- 🔐 PSK (4 haneli anahtar) desteği + isteğe bağlı sunucu PIN'i

## Hızlı başlangıç

### 1) Çalıştır

```bat
:: Windows — çift tıkla
start.bat

:: veya
node server.js
```

Başka bir port / adres için:

```bash
PORT=9000 HOST=0.0.0.0 node server.js
TV_REMOTE_PIN=1234 node server.js   # arayüze PIN ile giriş (varsayılan: kapalı)
```

Port 7669 kullanımdaysa otomatik olarak bir üst port denenir. Konsolda açılan adresi göreceksiniz, örn.:

```
http://203.0.113.182:7669
```

Diğer ayarlar (env):

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `PORT` | `7669` | dinleme portu (çakışırsa otomatik artar). **7669 = telefon tuş takımında "SONY"** (S=7, O=6, N=6, Y=9) — 8080 gibi sık kullanılan portlarla çakışmasın diye seçildi |
| `TV_REMOTE_PIN` | *(kapalı)* | arayüzü PIN ile koru |
| `SCAN_EXTRA_IPS` | *(yok)* | taramaya eklenip önce denenacak IP'ler, virgülle: `127.0.0.1,192.168.1.50` (test/iş için) |
| `HOST` | `0.0.0.0` | dinleme adresi |
| `TV_REDISCOVER` | *açık* | `0` yaparsan çevrimdışı TV'lerin otomatik yeniden keşfi kapanır |
| `TV_REDISCOVER_INTERVAL_MS` | `600000` | yeniden keşif aralığı (ms), en az 60 sn |
| `TV_REMOTE_CORS_ORIGIN` | *(kapalı)* | `*` veya bir origin; yalnızca tarayıcıdan erişim gerekiyorsa aç |
| `TV_TLS_CERT` / `TV_TLS_KEY` | *(yok)* | sertifika yolları; `certs/` altındalar ise https otomatik açılır (bkz. `scripts/make-selfsigned-cert.sh`) |

> **Windows Güvenlik Duvarı:** İlk çalıştırmada Node.js'e "Özel ağlarda" izin verin; yoksa ağdaki diğer cihazlar erişemez.

### 2) TV'yi hazırla

TV'de: **Ayarlar → Ağı ve İnternet → Ev ağı ayarları → IP kontrol**

- **Simple IP control: AÇIK** (eski TV'ler için yeterli)
- **Kimlik doğrulama: Normal** + 4 haneli **PSK** (örn. `0000`) — yeni TV'lerde REST/IRCC için önerilir.
- TV'nin IP adresini öğrenin: **Ayarlar → Ağı ve İnternet → Ev ağı** (veya router'dan).

> Not: TV kapalıyken sadece güç tuşu çalışır (TV, güçten önce ağa yanıt vermez). Önce açın, sonra diğer tuşları kullanın.

### 3) TV'yi ekle

Tarayıcıda `http://<bilgisayar-IP>:7669` adresini açın ve **TV Ekle**'ye dokunun. Modal iki sekmeli:

1. **📡 Ağda Tara** (varsayılan) — **Taramayı Başlat** deyin (mDNS + alt ağ taraması, ~15-25 sn). Bulunan TV'ler listelenir; kayıtlı olanlar "Kayıtlı ✓" olarak işaretlenir. Yeni bir TV'ye **Bağlan** deyip ad (ve TV istiyorsa PSK) girin → **Bağlan ve Kaydet**.
2. **Manuel IP** — TV'nin IP adresini biliyorsanız: ad, IP, PSK girin → **Bağlantıyı test et** → **Ekle**. (IP değişimi olursa temel yol yine taramadır; bu sekme bir seçenektir.)

Bağlantı testi protokolü otomatik algılar:

- `REST API` → yeni nesil Bravia (2022+)
- `Simple IP control` → eski Bravia (2016-2021)

> Ekli TV'ler IP üzerinden hatırlanır. TV'nin IP'si değişip "çevrimdışı" görünüyorsa, **Ağda Tara** sekmesiyle yeniden bulunur.

### 4) Telefon/tabletten kullan

Aynı Wi-Fi/ev ağındaki cihazda tarayıcıyla `http://<bilgisayar-IP>:7669` adresini açın. İsteğe bağlı: telefonun ana ekranına "sitene ekle" ile sabitleyin — uygulamaymış gibi çalışır.

## Kullanım

- **Kumanda alanı:** güç, ses/kanal (basılı tutunca tekrarlar), yön tuşları + OK, ana menü/geri, sayılar, oynatma, renk tuşları.
- **Girişler:** HDMI 1-4, AV/Composite, Component. Aktif giriş vurgulanır.
- **Uygulamalar:** TV'den alınan uygulama listesi; tıklayınca açılır (sadece REST API destekleyen TV'lerde).
- **Makrolar:** adımlı senaryo oluşturun (aksiyon + opsiyonel gecikme ms). Hazır presetler: *Netflix'i aç*, *TV + HDMI 2 + Ses 20*, *TV'yi kapat*.
- **Diğer:** altyazı, görsel modu, sahne (auto/general/24p), video2, help gibi ek tuşlar.

## API (kendi otomasyonunuza bağlamak isterseniz)

Tüm istekler `http://<host>:<port>/api/...`:

| Yöntem | Yol | Açıklama |
|---|---|---|
| GET | `/api/health` | sürüm, adresler, TV sayısı |
| GET | `/api/tvs` | kayıtlı TV'ler + anlık durum |
| POST | `/api/tvs` | `{name, ip, psk?, port?, simplePort?}` — algılama + kayıt |
| PUT | `/api/tvs/:id` | ad/psk/ip güncelle |
| DELETE | `/api/tvs/:id` | sil |
| GET | `/api/tvs/:id/state` | güç/ses/mute/giriş/model |
| POST | `/api/tvs/:id/probe` | yeniden algıla + durum |
| POST | `/api/tvs/:id/command` | `{action, params?}` — ör. `{"action":"volup"}`, `{"action":"app","params":{"uri":"netflix://"}}` |
| GET | `/api/tvs/:id/apps` | uygulama listesi (REST TV'ler) |
| POST | `/api/tvs/:id/apps/launch` | `{uri}` |
| GET/POST | `/api/macros` | makrolar |
| POST | `/api/macros/:id/run` | `{tvId?}` çalıştır |
| DELETE | `/api/macros/:id` | sil |
| POST | `/api/discover` | `{kind: "all"|"mdns"|"subnet"}` |
| POST | `/api/discover/ip` | `{ip, psk?}` — tek IP testi |
| POST | `/api/tvs/rediscover` | çevrimdışı TV'leri MAC/serial parmak iziyle LAN'de ara; bulursa IP'yi kendisi düzeltir |
| GET | `/api/events` | SSE — canlı olaylar (`tv-state`, `scan-progress`, `macro-progress`, `tv-ip-changed`, `rediscover-done`…) |
| GET | `/api/actions` | tüm aksiyon adları + etiketler |

Aksiyon örnekleri: `power`, `powerOff`, `volup`, `voldown`, `volume {value:"45"}`, `mute`, `unmute`, `chup`, `chdown`, `home`, `back`, `ok`, `up`, `down`, `left`, `right`, `num0`…`num9`, `dot`, `play`, `pause`, `stop`, `prev`, `next`, `rewind`, `forward`, `red`, `green`, `yellow`, `blue`, `hdmi1`…`hdmi4`, `composite`, `component`, `app {uri}`, `scene {value}`, `audio`, `display`, `subtitle`, `picoff`, `wide`, `jump`, `syncmenu`, `picturemode`, `video2`, `demo`, `actionmenu`, `help`, `androidmenu`, `ircc {name}`.

## Sorun giderme

| Belirti | Çözüm |
|---|---|
| "PSK gerekli veya hatalı" | TV'deki 4 haneli anahtarı TV ekle/ayar penceresine girin. |
| Tarama TV bulamıyor | TV'nin IP kontrol'ü açık mı? Aynı alt ağda mı? Manuel IP sekmesiyle TV'nin IP adresiyle deneyin. |
| Ekli TV "çevrimdışı" | IP'si değişmiş olabilir. Önce **"🔁 Yeniden Keşfet"**e bas — sunucu TV'yi MAC/serial parmak iziyle LAN'de arar ve bulursa IP'yi kendisi düzeltir. İşe yaramazsa **TV Ekle → Ağda Tara**. Kalıcı çözüm: router'dan DHCP rezervasyonu. |
| Yazma komutları 403/"PSK gerekli" | Sony, bazı TV'lerde salt-okuma sorguya izin verip yazma komutları PSK ister. TV ayarındaki 4 haneli anahtarı TV düzenleme penceresine girin. |
| TV'ye ulaşılamıyor | Windows Güvenlik Duvarı'nda Node.js'e özel ağ izni; TV'nin Wi-Fi/Ethernet bağlantısı. |
| Uygulama listesi boş | TV Simple IP control modundaysa (eski model) uygulama başlatma yoktur; tuşlarla gezin. |
| Power dışındaki tuşlar çalışmıyor | TV kapalıyken normaldir; önce açın. |
| Port çakışması | Varsayılan 7669'dur; doluysa otomatik olarak 7670, 7671… denenir. Kalıcı değiştirmek için: `PORT=9000 node server.js`. |

## Proje yapısı

```
TvRemote/
├── server.js            # HTTP sunucusu, API, SSE, makro motoru, PIN oturumu
├── lib/
│   ├── bravia.js        # Sony Bravia istemcisi (REST + SOAP IRCC + Simple IP control)
│   ├── discovery.js     # mDNS + alt ağ taraması
│   └── store.js         # JSON kalıcılık (data/) — bozuk dosyada çökmez, yedekler
├── public/              # Web arayüzü (index.html, style.css, app.js) + PWA
│   ├── manifest.json    # PWA manifesti (standalone, ikonlar)
│   ├── icon.svg         # vektör ikon
│   ├── apple-touch-icon.png, icon-192/512/maskable-512.png   (tools/ ile üretilir)
├── tools/
│   ├── make-icons.js    # Sıfır bağımlılık PNG ikon üreticisi (Node zlib + kendi PNG encoder'ı)
│   └── emit-ircc-swift.js  # IRCC tablolarını lib/bravia.js'ten Swift'e üretir (drift koruması)
├── deploy/
│   ├── tvremote.service # systemd birimi (7/24 çalıştırma)
│   ├── Dockerfile       # container (⚠ --network host şart)
│   └── README.md        # kalıcı kurulum adımları
├── ios/                 # ⭐ NATIVE iOS UYGULAMASI (Yol C) — ana projeden bağımsız
│   ├── README.md        # Xcode/XcodeGen kurulumu, imzalama, doğrulama kontrol listesi
│   ├── project.yml      # XcodeGen spec
│   └── BraviaRemote/    # Swift kaynakları (URLSession + Network.framework + SwiftUI)
├── data/                # tvs.json + macros.json (çalışma zamanı, .gitignore)
├── test/                # birim testleri (node:test — npm test)
├── tools/
│   ├── verify-ircc.js         # IRCC/SIMPLE_IR kodlarını referansla doğrular
│   ├── refresh-ircc-reference.js  # kod tablolarını TV'den tazele
│   └── reference/             # resmî Sony + TV'den çekilmiş referans JSON'lar
├── scripts/
│   └── make-selfsigned-cert.sh  # yerel TLS sertifikası üret (mkcert alternatifi)
├── .github/workflows/   # iOS derleme CI'ı (Mac'sız imzasız .ipa üretir)
├── start.bat            # Windows hızlı başlatıcı
├── LICENSE              # MIT
├── ROADMAP-IPHONE.md    # Analiz + iPhone yol haritası (bulgular, fazlar, kod parçaları)
└── README.md
```

### Komutlar

```bash
npm start              # sunucuyu başlat
npm run icons          # PWA/iOS ikonlarını üret (public/*.png)
npm run icons:check    # ikonların varlığını/doğruluğunu kontrol et
npm run ircc:swift     # ios/BraviaRemote/IRCC.swift tablolarını lib/bravia.js'ten üret
npm run ircc:swift:check  # Swift tabloları Node otoritesiyle eşleşiyor mu?
npm run verify         # ikonlar + Swift tabloları + IRCC kodları (3'ü birden)
npm test               # birim testleri (node:test, sıfır bağımlılık)
npm run ircc:verify    # IRCC/SIMPLE_IR kodlarını resmî referansla doğrula
npm run ircc:refresh   # kod tablolarını TV'den tazele (yeni model/firmware)
```

## 📱 iPhone'a kurma

İki yol var; ayrıntılı analiz, fazlar ve kod parçaları **`ROADMAP-IPHONE.md`** içinde.

**Yol A/B — PWA (önerilen, ~1 gün, Apple hesabı gerekmez):**
Sunucu evde açık kalır (bu makine, Raspberry Pi, NAS). iPhone'da Safari ile
`http://<sunucu-ip>:7669` → **Paylaş → Ana Ekrana Ekle**. Uygulama ikonlu,
standalone (adres çubuğu olmadan), koyu durum çubuklu açılır. Safe-area,
`100dvh`, 44 pt dokunma hedefleri, SSE yeniden bağlanma ve pano fallback'i
zaten uygulandı.

**Yol C — Native iOS uygulaması (`ios/`, 3-5 gün + Mac):**
Sunucusuz; iPhone TV'ye doğrudan bağlanır. `lib/bravia.js`'teki protokol
mantığının Swift portu + SwiftUI arayüz + XcodeGen projesi hazır.
Kurulum: `brew install xcodegen && cd ios && xcodegen generate`.

> **Mac şart değil:** `.github/workflows/ios-build.yml` her push'ta
> GitHub Actions'da (public depoda ücretsiz) **imzasız `.ipa`** üretir.
> İndirip AltStore/Sideloadly ile ücretsiz Apple hesabına imzalayabilirsin.
> Ayrıntı ve beş kurulum yolunun karşılaştırması: **`ios/INSTALL.md`**.

> **Not:** iPhone'da bu Node sunucusu çalıştırılamaz (runtime yok + iOS arka
> plan kısıtı) ve tarayıcı Sony TV'ye doğrudan REST çağrısı yapamaz (CORS +
> `X-Auth-PSK` preflight). Bu yüzden ya sunucu evde açık kalır ya da protokol
> mantığı native koda taşınır.

## Güvenlik notu

Uygulama yalnızca **yerel ağda** dinler ve TV'lere yalnızca yerel ağından ulaşır. Varsayılan olarak PIN istemez — aynı ağı kullanan herkes kumandayı kullanabilir (bu, istenen davranıştır). Dışarıya açacaksanız `TV_REMOTE_PIN` ayarlayın ve ters proxy + TLS kullanın.

## Kaynaklar / lisans

Sony IP kontrol arayüzleri, Sony'nin açık dokümanına dayanır:
[pro-bravia.sony.net/develop](https://pro-bravia.sony.net/develop/) · [REST API](https://pro-bravia.sony.net/remote-display-control/rest-api/) · [IRCC-IP](https://pro-bravia.sony.net/remote-display-control/ircc-ip/) · [Simple IP control](https://pro-bravia.sony.net/remote-display-control/simple-ip-control/)

Benzer açık kaynak projeler: [Trugamr/bravia](https://github.com/Trugamr/bravia), [DeniKucevic/sony-remote](https://github.com/DeniKucevic/sony-remote), [AlecJDavidson/sony_bravia_api](https://github.com/AlecJDavidson/sony_bravia_api), [innershell/sony-tv-remote](https://github.com/innershell/sony-tv-remote).

MIT lisanslıdır.
