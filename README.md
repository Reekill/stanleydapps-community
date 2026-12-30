# StanleyDApps Community

Self-hosted service checks, VPS health and maintenance reports for one operator. See what failed, record what you did and check what changed. No cloud account, hosted AI or shell access required.

## Download 0.7.7

[**Android 8+ · APK**](https://github.com/Reekill/stanleydapps-community/releases/download/v0.7.7/StanleyDApps-Community-0.7.7-Android.apk) · [**Windows x64 · MSI**](https://github.com/Reekill/stanleydapps-community/releases/download/v0.7.7/StanleyDApps-Community-0.7.7-x64.msi) · [SHA-256](https://github.com/Reekill/stanleydapps-community/releases/download/v0.7.7/SHA256SUMS.txt)

Preview. The Android APK is signed. The Windows installer requires Microsoft Edge WebView2 Runtime and is not Authenticode-signed. Windows may warn about an unknown publisher. Verify the checksum before installing. For builds older than 0.5.8, install 0.7.7 once to enable updates. Direct builds check at launch and every six hours while active. Use Settings to check manually. Choose Install to download and verify the package or Later to defer for a day. Android also asks for system confirmation. [Release notes](https://github.com/Reekill/stanleydapps-community/releases/tag/v0.7.7)

![Community service history with a sample checkout incident](docs/screens/overview.png)

[Русский](README.ru.md) · [Builds](docs/RELEASING.md) · [Contributing](CONTRIBUTING.md)

**0.7.7 preview.** This standalone edition uses its own database and credentials. Start on a trusted machine with sample data. Treat the vault as experimental until independent review.

## Native clients

Use the [Android, Windows and macOS build instructions](docs/RELEASING.md) for the Rust and Tauri 2 clients. Open the app directly to use local checks, reports, files and a test vault. The optional self-hosted service below adds Linux probes and a common workspace. Community is free under Apache-2.0. Bring your own infrastructure.

Choose **Settings → Navigation** to arrange the menu. Use **Projects** to group services, **VPS** to manage monitoring and **Integrations** to connect your own [Mail Center, Phone Center, user service gateway or custom feed](docs/gateways.md). The native clients add these controls to the basic dashboard. No external provider is configured by default.

[Android overview](docs/screens/native-overview.png) · [Navigation](docs/screens/native-navigation.png)

## Monitor your servers

[Connect a Linux probe](docs/vps-monitoring.md) to see CPU, memory, storage, disk I/O and network activity for each VPS. Compare the latest 15, 30 or 60 service checks to see how response times changed.

## Try the self-hosted dashboard

Download and extract the source archive, or clone this repository. From its root, with Docker Compose v2 installed, run

```sh
docker compose up --build -d --wait
docker compose exec desk node src/key.js
```

Open [the local dashboard](http://127.0.0.1:8787), enter the owner key and click **Load examples**. The example services are synthetic, frozen snapshots. Select Checkout API, compare the checks before and after the logged intervention, then choose Report. Use Settings to remove examples.

The key grants full control of this instance. Never paste it into a ticket, screenshot, prompt or URL. The dashboard is bound to loopback by default. On a remote server, use an SSH tunnel from your workstation.

```sh
ssh -N -L 8787:127.0.0.1:8787 your-user@your-server
```

### Without Docker

Use Node.js 24.15+ on the 24.x line. From the project root run `npm ci --omit=dev --ignore-scripts`, then `npm start`. In another terminal in the same directory run `node src/key.js`. Stop with Ctrl+C. Local state lives under `data/`. Never serve this directory directly.

## Connect a service

1. Choose **Add service** and enter a service name and a host label. Reuse a host label for multiple probes. Copy the single-use display of the connector key.
2. Copy [probe.py](connector/probe.py) to the monitored Linux host. Use unprivileged Python 3.10+ and a dedicated health URL or one systemd unit. Each service gets one key.
3. On the same machine as the dashboard, try the following in Bash. Choose your own local service URL. The key goes into the child environment.

```bash
read -rsp 'Connector key: ' DESK_PROBE_KEY
export DESK_PROBE_KEY
python3 connector/probe.py --url http://127.0.0.1:8080/health --metrics
```

Use `--unit nginx.service` instead of `--url` to measure the systemd active state. Use `--once` for one check, or `--interval 30` to change the default 60-second interval. Unset the environment variable after stopping. For unattended use see [operations](docs/OPERATIONS.md).

## What's included

- **Overview and VPS** show the latest 60 observations per service, individual status codes, latency, history, pause, resume and key rotation. Optional Linux metrics cover memory, root disk usage and uptime. [VPS view](docs/screens/vps.png)
- **Sequences** are reusable human checklists. Complete the steps yourself, then verify with a new successful observation. No remote commands, restarts or scheduled changes. [Example](docs/screens/sequences.png)
- **Secrets** is a browser-encrypted vault with a separate passphrase, rotation and inactivity lock. [Example](docs/screens/secrets.png)
- **Files** uses local storage by default or an optional private S3-compatible bucket. Upload, download, save a report, explicitly share or delete. Limit 5 MiB per file.
- **Reports** provide an editable draft, plain text download and browser print/PDF. Review all content before sharing.
- [**Claude Code and Codex**](plugins/stanleydapps-community/README.md) can manage projects, linked files, VPS services and sequences with revocable, time-limited permissions. The original service key stays read-only.
- **Connections** offers a single-service read-only MCP bridge and manual text or file sharing. On Android select Stanley Assist if installed. Desktop users can copy a summary. No built-in chat or automatic sending. [Mobile view](docs/screens/mobile.png)

See [operations, backup and integrations](docs/OPERATIONS.md), [security boundaries](SECURITY.md), [test coverage](docs/TESTING.md) and [contributing](CONTRIBUTING.md). A managed team edition is under consideration. Community works independently.

## Stop or remove

`docker compose down` preserves the volume. To permanently erase local state after backup, run `docker compose down -v` for this project only. This leaves remote S3 objects intact. Remove probes separately. Do not remove the database before backing up the object index.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The separate Stanley Assist Android app is not distributed in this repository.

## Communications

Android and Windows include an optional communications panel. Connect the [self-hosted gateway](communications/README.md) for an IMAP inbox, SMTP, drafts, attachments and direct conversations between connected devices. Phone numbers, voicemail and SMS replies require a compatible external phone service. No public gateway or operator credentials are bundled.

Enable [background reception](communications/README.md#receive-with-the-window-closed) when connecting to receive calls and notifications after closing the window.
