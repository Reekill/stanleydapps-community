# Windows x64 (local build)

This package is a local evaluation build. Use a fresh Windows x64 environment with Microsoft Edge WebView2 Runtime, Node.js 24.15 or later, Rust stable for x86_64-pc-windows-gnu, MinGW-w64, WiX 3 as used by the Tauri CLI, and the native dependency toolchain (CMake, Perl, NASM as required by the Rust dependencies). The WiX template packages WebView2Loader.dll from the GNU build. The MSVC target needs separate packaging validation.

From the root in PowerShell 7 run:

```powershell
npm ci --ignore-scripts
npm run native:check
npm run native:build
cargo test --manifest-path src-tauri/Cargo.toml --locked --lib --release
npm run test:actions
$env:RUSTFLAGS="--remap-path-prefix=$env:USERPROFILE=/build --remap-path-prefix=$PWD=/src"
$env:CFLAGS="-ffile-prefix-map=$env:USERPROFILE=/build -ffile-prefix-map=$PWD=/src"
$env:CXXFLAGS=$env:CFLAGS
npm run tauri -- build --ci --bundles msi
```

Use a source tree without spaces for these environment variables. Set the GNU toolchain as active before running the commands. Without a custom CARGO_TARGET_DIR the output is in src-tauri/target/release/bundle/msi. Check the installed EXE, runtime DLL and MSI before sharing. Close the previous app fully before an update. The installer targets the current user. Renaming the application, changing the UpgradeCode, or switching to an incompatible package can break updates. Preserve offline data and make a verified backup before changing channels.

This workflow does not sign or publish the package. For production, review license notices and signing policy, sign with an approved certificate and verify installation from a clean standard-user profile. Do not commit credentials, signed artifacts or publisher keys.
