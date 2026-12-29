#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin ]]; then
  echo "This local packaging step requires macOS with Xcode Command Line Tools." >&2
  exit 1
fi
xcrun --sdk macosx --show-sdk-path
command -v rustup >/dev/null
command -v node >/dev/null
rustup target add aarch64-apple-darwin x86_64-apple-darwin
npm ci --ignore-scripts
npm run native:check
npm run native:build
npm test
python3 -m unittest discover -s test -p 'test_*.py'
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib --features tauri/custom-protocol
# Only local artifacts. Do not submit to Apple or use any saved signing credentials.
unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_KEY APPLE_API_KEY_PATH APPLE_API_ISSUER
unset APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_SIGNING_IDENTITY
unset TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
npm run tauri -- build --ci --target universal-apple-darwin --bundles app,dmg --config '{"bundle":{"macOS":{"signingIdentity":"-"}}}'
base=src-tauri/target/universal-apple-darwin/release/bundle
app="$base/macos/StanleyDApps Community.app"
bin="$app/Contents/MacOS/stanleydapps-community"
lipo "$bin" -verify_arch arm64 x86_64
codesign --verify --deep --strict "$app"
hdiutil verify "$base"/dmg/*.dmg
shasum -a 256 "$base"/dmg/*.dmg
