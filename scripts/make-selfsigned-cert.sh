#!/usr/bin/env bash
# Faz 2.4 — yerel TLS sertifikati uret.
#
# ONERILEN yol mkcert'tir (yerel CA'yi isletim sistemi zincirine ekler,
# tarayici gercekten "guvenli" der):
#
#   mkcert -install
#   mkcert -keyfile certs/privkey.pem -certfile certs/fullchain.pem \
#          localhost 127.0.0.1 ::1 192.168.1.50
#
# Bu script ise mkcert YOKKEN openssl ile ayni dosya yollarini uretir.
# Fark: imzalayici kendisi (self-signed), yani iPhone'da profili kurup
# Ayarlar > Genel > About > Certificate Trust Settings boluminde anahtara
# "tam guven" vermek gerekir.
#
# Kullanim:
#   scripts/make-selfsigned-cert.sh [IP ...)      # varsayilan: localhost + LAN IP'ler
#   scripts/make-selfsigned-cert.sh --days 3650
#
# Çıktı: certs/fullchain.pem + certs/privkey.pem  (sunucu bunlari otomatik bulur)
set -euo pipefail
cd "$(dirname "$0")/.."

DAYS=825                       # Safari/Apple max ~1350 gun; 825 guvenli bolum
OUT_DIR="certs"
CERT="$OUT_DIR/fullchain.pem"
KEY="$OUT_DIR/privkey.pem"

# Argümanları ayrıştır: --days N  ve serbest hostname/IP'ler
HOSTS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --days) DAYS="$2"; shift 2 ;;
    *)      HOSTS+=("$1"); shift ;;
  esac
done

mkdir -p "$OUT_DIR"

# SAN listesi virgülle ayrılmış (openssl -addext bunu kabul eder).
# Her zaman localhost/127.0.0.1/::1, sonra verilenler, sonra aktif IPv4'ler.
SAN="DNS:localhost,IP:127.0.0.1,IP:0:0:0:0:0:0:0:1"

add_host() {
  case "$1" in
    *.*|*:*:*) SAN="$SAN,IP:$1" ;;     # IPv4 veya IPv6
    *)         SAN="$SAN,DNS:$1" ;;     # hostname
  esac
}

for h in ${HOSTS[@]+"${HOSTS[@]}"}; do
  add_host "$h"
done

# Otomatik: bu makinenin aktif global IPv4 adresleri
if command -v ip >/dev/null 2>&1; then
  while read -r ip; do
    [[ -n "$ip" ]] && add_host "$ip"
  done < <(ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1)
fi

echo "  SAN kayitlari:"
echo "$SAN" | tr ',' '\n' | sed 's/^/    /'
echo "  Gecerlilik: $DAYS gun"
echo

openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "$KEY" -out "$CERT" \
  -days "$DAYS" \
  -subj "/CN=TvRemote Local CA/O=tv-remote/C=TR" \
  -addext "subjectAltName=$SAN" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign" \
  -addext "extendedKeyUsage=serverAuth" \
  2>/dev/null

chmod 600 "$KEY"
chmod 644 "$CERT"

echo "  Olusturuldu:"
echo "    $CERT ($(wc -c < "$CERT") bayt)"
echo "    $KEY  ($(wc -c < "$KEY") bayt, 0600)"
echo
echo "  Sunucuyu baslat:  node server.js"
echo "  Adresler:         https://<LAN-IP>:7669"
echo
echo "  NOT: iPhone'da guven icin: .pem dosyasini AirDrop/mail ile gonder,"
echo "       profili kur, sonra Ayarlar > Genel > About > Certificate Trust"
echo "       Settings > anahtari AC. Adimlar ios/INSTALL.md icinde."