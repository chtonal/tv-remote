# Bravia Remote — native iOS uygulaması (Yol C)

> ⚠️ **Bu klasör ana Node projesinden bağımsızdır.** Kod, derleme ayarı veya
> bağımlılık paylaşmaz. Ana proje (`server.js`, `lib/`, `public/`) buraya
> **gerek duymaz**; bu uygulama TV'ye **doğrudan** bağlanır (sunucusuz).
>
> **Not:** Bu Linux makinesinde Swift araç zinciri yok, dolayısıyla kod
> **derlenmemiştir**. Aşağıdaki "Mac'te derleme" adımları ve doğrulama
> kontrol listesi ile birlikte gelir.
>
> **Güncel durum (statik inceleme):** 16 Swift dosyası incelenip derleyici hatası verebilecek yapılar düzeltildi + protokol sadakati `lib/bravia.js` ile çapraz-doğrulandı (commit `e83fab3`). Linux'ta derleyici yok; **kesin doğrulama macOS/CI (`xcodebuild`) gerektirir** — ilk gerçek derleme `.github/workflows/ios-build.yml` (GitHub Actions) ile yapılacak.

> ## 📲 iPhone'a nasıl kurarım?
>
> **→ [`INSTALL.md`](./INSTALL.md)** — 5 farklı kurulum yolunun karşılaştırması
> (PWA, GitHub Actions ile Mac'siz derleme, AltStore, Xcode, TestFlight),
> hangi hesabın neye imkân verdiğini, 7 gün / 90 gün sınırlarını ve
> sorun giderme tablosunu içerir.
>
> Kısası: **TestFlight ücretli Apple Developer Program ($99/yıl) gerektirir.**
> Ücretsiz hesapla yalnızca Xcode/AltStore üzerinden kurulum yapılır ve imza
> **7 günde bir** yenilenmesi gerekir. Mac'in yoksa
> [`.github/workflows/ios-build.yml`](../.github/workflows/ios-build.yml)
> ile derlemeyi GitHub'ın macOS runner'ında yaptırıp `.ipa`'yı
> AltStore/Sideloadly ile telefona kurabilirsin.

## Ne işe yarar?

`lib/bravia.js`'teki protokol mantığının Swift portu:

| Node (`lib/bravia.js`) | Swift (`BraviaRemote/`) |
|---|---|
| REST JSON-RPC (`POST /sony/*`, `X-Auth-PSK`) | `BraviaClient.rest()` — `URLSession` |
| IRCC-IP SOAP (`POST /sony/ircc`) | `BraviaClient.ircc()` — `URLSession` |
| Simple IP control (TCP 20060, 24 bayt) | `BraviaClient.simple*()` — `Network.framework` (`NWConnection`) |
| `IRCC` / `SIMPLE_IR` kod tabloları | `IRCC.swift` — birebir port |
| `Bravia.detect()` (REST + Simple paralel probe) | `BraviaClient.detect()` — `TaskGroup` |
| `getState()` / `execute()` | aynı API, Swift `async/await` |
| mDNS keşfi (`lib/discovery.js`) | `Discovery.swift` — `NWBrowser` |
| `data/tvs.json` kalıcılığı | `TVStore.swift` — Application Support JSON |

## Gereksinimler

- **Mac + Xcode 15+** (koşulsuz)
- **iOS 16+** cihaz veya simülatör (simülatör TV'ye ulaşamaz; gerçek cihaz şart)
- **Apple kimliği**
  - Ücretsiz: Xcode ile cihaza kurulum, imza **7 gün** geçerli
  - Ücretli ($99/yıl): TestFlight / App Store

## Kurulum

```bash
# 1. XcodeGen (projeyi .xcodeproj olarak üretir — elle proje dosyası yazmak yok)
brew install xcodegen

# 2. .xcodeproj üret
cd ios && xcodegen generate && open BraviaRemote.xcodeproj

# 3. Xcode'da:
#    - Signing & Capabilities → Team: Apple Kimliği'ni seç
#    - Bundle Identifier: net.tvremote.braviaremote (çakışırsa değiştir)
#    - Run (▶) → iPhone'unu seç
```

XcodeGen yerine projeyi elle de kurabilirsin: Xcode'da yeni "iOS App" (SwiftUI)
projesi oluştur, sonra `BraviaRemote/*.swift` dosyalarını sürükle ve
`Info.plist`'teki anahtarları ekle.

## Info.plist — zorunlu anahtarlar

iOS 14+ **yerel ağ gizliliği** ve **Bonjour** izinsiz çalışmaz:

```xml
<key>NSLocalNetworkUsageDescription</key>
<string>Yerel ağdaki televizyonları bulmak ve komut göndermek için yerel ağınıza erişir.</string>
<key>NSBonjourServices</key>
<array>
  <string>_ip-control._tcp</string>
  <string>_androidtvremote2._tcp</string>
  <string>_sony._tcp</string>
</array>
```

- `NSBonjourServices` **eksikse `NWBrowser` hiç sonuç dönmez** (sessiz başarısızlık) — en yaygın hata.
- İzin kullanıcı **reddederse** geri kazanılmanın tek yolu: Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ. Uygulama bunu `Discovery.swift` içinde "Ayarları aç" bağlantısıyla yönlendirir.
- `NSAppTransportSecurity → NSAllowsLocalNetworking = true`: TV'ler düz HTTP (80) konuşur; ATS varsayılan olarak engeller.

## TV tarafı hazırlığı (ana projeyle aynı)

`Ayarlar → Ağı ve İnternet → Ev ağı ayarları → IP control`
- Yeni nesil (2019+, örn. ağdaki KD-55X8505C): **REST** yeter, 4 haneli PSK gir.
- Eski nesil: **Simple IP control: AÇIK** (TCP 20060).
- iPhone ve TV **aynı Wi-Fi/VLAN**'da olmalı; router'da "AP/client isolation" kapalı.

## Mac'te derleme — doğrulama kontrol listesi

Bu kod Linux'ta derlenmedi; statik inceleme bariz derleyici hatalarını şimdiden eledi ama **derleme doğrulaması yapılmadı**. İlk gerçek derlemede sırayla kontrol et:

1. `xcodegen generate` hatasız bitti mi? (`.xcodeproj` oluştu mu?)
2. Signing: Team + Bundle Identifier çakışmadı mı?
3. Cihazda ilk açılışta **"Bravia Remote yerel ağa erişmek istiyor?"** izni çıktı mı? → **İzin ver**.
4. Keşif sekmesi: `NWBrowser` sonuç döndürüyor mu? Dönmmıyorsa `NSBonjourServices` değerlerini kontrol et.
5. Manuel IP ile ekle → "Bağlantıyı test et" → mod (`rest` / `simple`) doğru mu?
6. Güç tuşu: TV standby'dan açılıyor mu?
7. `IRCC.swift` tabloları `lib/bravia.js:21-92` ile **satır satır** karşılaştırıldı mı? (Yanlış kod = yanlış tuş.)
8. iOS 16+ API'leri: `NWConnection`, `NWBrowser` imzaları Xcode sürümüne göre değişebilir — ilk derlemede derleyici hatalarını düzelt.

## Bilinen sınırlar

- **Arka plan:** iOS uygulamaları arka planda askıya alınır; süreli görev (~30 sn)
  sadece "bitişe yakın" işler içindir. Uygulama açıkken çalışır, kapalıyken çalışmaz.
- **Widget / Siri / haptics** bu iskelette yok — Faz 4'te eklenecek.
- Simülatör TV'ye ulaşamaz (sanal ağ); test için **gerçek cihaz** gerekli.
