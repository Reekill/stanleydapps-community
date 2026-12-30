# Changelog

## 0.7.7 · preview

- Browse projects and files with compact filters and dialogs.
- Connect an optional self-hosted communications gateway for mail and calls. SMS and external calls require a compatible provider.
- Restore Android background reception after unlock. Retry pending alerts, acknowledge native and browser notifications, and renew eligible Web Push subscriptions.
- Keep desktop and Android update packages on the signed direct-download channel.

## 0.6.0 · local candidate

- Add project-scoped permissions and revocable agent keys for Claude Code and Codex. Existing service monitoring keys stay read-only.
- Manage linked files, services and checklists. Service control requires an opt-in probe.
- Sign Windows binaries during bundling and verify the executable inside the MSI when a signing certificate is specified.

## 0.5.7 · source preview

- Add per-VPS CPU, memory, root filesystem, network and per-disk I/O charts. See [VPS monitoring](docs/vps-monitoring.md).
- Support Linux probe counter deltas and the previous metrics format. Keep the last 60 resource observations per service.

## 0.5.6 · local candidate

- Compare response times in Overview and service details. Choose the latest 15, 30 or 60 checks and inspect the timestamp, status and duration of each sample.
- Show failures, average and peak duration. Break the line across long monitoring gaps.
- Run `node test/monitor.mjs` after `npm run native:build` for local Russian and English interface tests.

## 0.5.5 · local candidate

- Recover Android WebView in a separate, private activity. Automatic retry is limited to one in 90 seconds and never replays an operation.
- Enforce version-bound desktop update signatures and explain reopening the client.
- Keep both the Windows installer and the source build available for Community.

## 0.5.4 · local candidate

- Handle Android WebView renderer loss and preserve navigation behavior.
- Separate desktop update channels and verify the confirmed release version.
- Add local source checks and manual package validation. No release has been published.

## 0.5.3 · Android

- Persist UI preferences in a separate SQLite database for each installation. Copy existing WebView preferences on first use. Indicate successful writes and allow retry after a failure.
- Align the file manager toolbar across phone sizes. Show loading and retry states during folder and S3 operations. Add S3 refresh and clear the previous connection status on disconnect.
- Extend regression tests for user actions, settings and storage.

# 0.5.2 · Android

- Unified controls across the service view, projects, checklists, calendar, reports, vault, file management and integrations.
- Fixed navigation on Android Back and added confirmation before discarding file edits or deleting S3 objects. Preserve edits when report generation finishes late.
- Added a bilingual mobile regression suite with isolated fixtures. No deployment or public release.

# 0.5.1 · Android

- Grouped tools in More, preserved custom navigation order and simplified settings, file actions and onboarding. Local examples are optional.
- Removed the built-in website directory and the secondary WebView. Integrations use user-supplied connections.
- Added encrypted workspace copies, local scheduling, service analytics, vault groups, archive and version information.
- Added a Windows Android build script and an APK packaging check.

# 0.4.0 private preview

- Added Russian and English to the native app, a dark teal theme, section shortcuts and configurable refresh, vault lock and report defaults.
- Added device folders, file editing and search, service settings, editable checklists and opt-in expiry. Desktop, Android and the optional server use the same retention choices.
- Preserved existing checklist lifetimes and migrated local files into the root view.

# 0.3.3 private preview

- Replaced the smiling launcher mascot with a profile helmet and an orbital arc. Added the matching monochrome Android layer.

# 0.3.2 private preview

- Updated the Community astronaut with a teal orbit on Android, desktop and web. Android includes themed icons and a short launcher label.
- Added a per-user Windows x64 MSI with WebView2 detection.

# 0.3.1 private preview

- Add device-specific menu visibility, reordering with handles or arrows and startup selection.
- Group services into projects and manage monitoring across a host in device and server mode.
- Review a text excerpt from Files or S3 before handing it off to Stanley Assist.
- Add optional independent IMAP, Asterisk and systemd user gateways with simulated operation and read-only defaults.
- Add a Community astronaut, Android screen protection, vault lifecycle checks and 16 KiB Android alignment.

# 0.1.0 RC2

- Include the entire selected time window in reports, including intervention context outside the recent event list.
- Preserve report drafts after saving and when switching between periods during a visit.
- Retire expired host measurements with the observations they describe.
- Block live verification sequences on frozen examples.
- Add additional browser and Python probe coverage.

# 0.1.0 RC1

First standalone Community build. Includes Linux probes, service history, VPS grouping, step-by-step sequences, experimental encrypted vault, local and S3-compatible files, editable reports, optional read-only MCP and manual mobile handoff. See docs/TESTING.md for known limitations.
