#!/usr/bin/env bash
#
# Builds a BraviaRemote .ipa. Works two ways:
#
#   1. Unsigned (no Apple account, no certificates) — produces an .ipa that is
#      NOT installable by itself, but can be re-signed by AltStore / Sideloadly
#      with a free Apple ID. This is what CI produces.
#         ./scripts/build-ipa.sh --unsigned
#
#   2. Signed with automatic signing (needs an Apple account configured in
#      Xcode) — produces a development .ipa you can install on a registered
#      device, or upload to TestFlight.
#         ./scripts/build-ipa.sh --signed
#
# Requires: macOS with Xcode, and XcodeGen (brew install xcodegen).
#
set -euo pipefail

cd "$(dirname "$0")/.."

MODE="${1:---unsigned}"
SCHEME="BraviaRemote"
OUT_DIR="$PWD/build"
ARCHIVE="$OUT_DIR/$SCHEME.xcarchive"
EXPORT_PLIST="$OUT_DIR/ExportOptions.plist"

if [[ "$MODE" != "--unsigned" && "$MODE" != "--signed" ]]; then
  echo "usage: $0 [--unsigned|--signed]" >&2
  exit 2
fi

command -v xcodegen >/dev/null || { echo "xcodegen gerekli: brew install xcodegen" >&2; exit 1; }
command -v xcodebuild >/dev/null || { echo "xcodebuild gerekli (Xcode kurulu olmali)" >&2; exit 1; }

rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

echo "==> xcodegen generate"
xcodegen generate

echo "==> xcodebuild archive ($MODE)"
SIGN_ARGS=()
if [[ "$MODE" == "--unsigned" ]]; then
  # Skip code signing entirely: no team, no profile, no keychain needed.
  SIGN_ARGS=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="")
fi

xcodebuild archive \
  -project "$SCHEME.xcodeproj" \
  -scheme "$SCHEME" \
  -configuration Release \
  -destination "generic/platform=iOS" \
  -archivePath "$ARCHIVE" \
  -allowProvisioningUpdates \
  "${SIGN_ARGS[@]}"

echo "==> export"
case "$MODE" in
  --unsigned)
    # "development" export without signing still needs a method; use ad-hoc
    # semantics but let xcodebuild skip signing via the flags above.
    cat > "$EXPORT_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>development</string>
  <key>signingStyle</key><string>automatic</string>
  <key>stripSwiftSymbols</key><true/>
  <key>uploadSymbols</key><false/>
  <key>compileBitcode</key><false/>
</dict>
</plist>
PLIST
    ;;
  --signed)
    cat > "$EXPORT_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>development</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>${APPLE_TEAM_ID:-}</string>
  <key>stripSwiftSymbols</key><true/>
  <key>uploadSymbols</key><true/>
  <key>compileBitcode</key><false/>
</dict>
</plist>
PLIST
    ;;
esac

xcodebuild -exportArchive \
  -archivePath "$ARCHIVE" \
  -exportPath "$OUT_DIR/ipa" \
  -exportOptionsPlist "$EXPORT_PLIST" \
  -allowProvisioningUpdates

IPA="$(find "$OUT_DIR/ipa" -name '*.ipa' | head -1)"
if [[ -z "$IPA" ]]; then
  echo "export sonrasi .ipa bulunamadi" >&2
  exit 1
fi

echo
echo "==> built: $IPA"
echo "==> boyut: $(du -h "$IPA" | cut -f1)"