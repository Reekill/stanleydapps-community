# StanleyDApps Community for Claude Code and Codex

[Русский](README.ru.md)

## Choose access

With plugin 0.2.0 and an updated Community app or server, open **Connections → Manage agent access** as the owner. Give Claude Code and Codex separate keys. Choose a project, permissions and a lifetime of 1–720 hours. Save each key once, outside the repository. Restart the agent after changing credentials and check connection_status. Revoke and replace a key to change its permissions.

| Area | Permissions |
|---|---|
| Projects | Read, create or rename, delete empty projects. Creation needs all projects. Moving services also requires VPS editing and all projects. |
| Files | List, read, create, replace, rename and delete explicitly linked files. Link existing files in Connections. Even workspace grants cannot see unlinked files. UTF-8 or Base64, up to 5 MiB per file. |
| VPS | View grouped services, checks, metrics where available and event history. Edit labels, pause or resume checks, delete services without sequences. On the server, create services and pair the connector as owner. |
| Sequences | Read, create, edit, delete and run checklists. Optional lifetime in minutes. Use the current step and since for transitions. A fresh passing check is required to finish. |

Changes require explicit confirmation in the plugin. A grant holder can supply that flag directly. Grant only the rights you trust the holder to exercise. Labels, linked file contents and steps may be sent to your AI provider. The vault, probe credentials, raw shell and arbitrary HTTP requests are excluded. Connections shows recent tool use without arguments. Revocation cannot recall results or stop work already accepted.

Server-only VPS control requires a separate permission and an opt-in connector. See the server operations guide in docs/OPERATIONS.md in the Community source. For example, a literal systemd:restart step uses execute_vps_sequence_step, followed by get_vps_execution. A local desktop workspace has no probe queue or direct S3 access through this plugin.

## Legacy monitoring key

The existing 24-hour service key still exposes only service_summary and service_checks. Old clients require a local update for management.

## Install

Install Node.js 24 or later and the CLI for your agent. From the root of the Community checkout or extracted plugin bundle, run only the pair you need. Keep the source directory in place for local marketplace updates.

**Claude Code**

~~~sh
claude plugin marketplace add ./
claude plugin install stanleydapps-community@stanleydapps-community-local
~~~

**Codex**

~~~sh
codex plugin marketplace add .
codex plugin add stanleydapps-community@stanleydapps-community-local
~~~

Restart the agent. There are no npm dependencies to install for this plugin. The plugin uses a different identifier from the private edition.

## Connect

Use only the Community key created above. Never enter a device, owner, probe or private account key.

### Windows with PowerShell 7

Run one command from the checkout root. Replace codex with claude to configure Claude Code. Enter the key only at the hidden prompt. For the desktop option, open the installed Community app at least once.

~~~powershell
# Local workspace in the Windows Community MSI
pwsh -File ./plugins/stanleydapps-community/connect.ps1 -Client codex

# Alternatively, a Community server or tunnel bound to 127.0.0.1
pwsh -File ./plugins/stanleydapps-community/connect.ps1 -Client codex -ServerPort 8787
~~~

PowerShell 7 must be on PATH. Windows DPAPI protects the key for the current Windows account. Data is stored under %LOCALAPPDATA%/StanleyDAppsCommunity/PluginKeys, outside the plugin. Processes running as the same user may be able to decrypt it. To remove the saved copy, run the same command with -Forget instead of -ServerPort. Also revoke the grant in Community.

### Private environment for other setups

Configure the MCP host's private process environment before launching the agent. Set DESK_AGENT_KEY and exactly one source.

- DESK_URL set to http://127.0.0.1:8787 for a local Community server, or the local port of an SSH tunnel. Loopback HTTP only. The default port is 8787.
- SDA_COMMUNITY_APP set to the absolute path of the trusted Community executable for local desktop data. The plugin starts that file with --mcp. Do not use a path supplied by a model or an untrusted project.

Explicit environment settings take priority over Windows setup. Clear all three variables to return to that setup. Keep keys out of chat, project files, shell history and plugin manifests. An agent process may pass environment variables to other tools. Prefer a dedicated session.

## Check and disconnect

Ask for connection_status with a management key or service_summary with a legacy service key. If access fails, check the selected source, key lifetime and whether the local app or server contains the paired service. For a server on another machine, establish a local tunnel first. An Android-only local workspace uses manual sharing via Stanley Assist.

Revoke access under **Connections**. The next call should fail. The model provider may retain previous results. Remove saved copies separately before uninstalling the plugin.
