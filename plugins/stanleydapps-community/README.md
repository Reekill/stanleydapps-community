# StanleyDApps Community for Claude Code and Codex

[Русский](README.ru.md)

Ask “Were any of the latest checks unsuccessful?” or “What was the p95 response time?” The plugin reads one paired service. No account on a hosted StanleyDApps instance is necessary.

| Tool | Result |
| --- | --- |
| service_summary | Status, successes and failures since the latest target change in the sample window, p50 and p95 of successful HTTP responses |
| service_checks | Up to 60 status codes, Unix timestamps in milliseconds and latency measurements, oldest first |

Both tools take no arguments. They request fresh data on each call. They cannot read project files, service labels, notes, secrets or VPS credentials, modify services, run commands or send messages. Sample data is marked as synthetic. A successful probe does not establish recovery for all users.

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

Open **Connections → Agent access** in Community and create a read-only key for one service. It expires in 24 hours. Issuing another key for that service replaces the first. To use the same service in both clients, configure the same key separately in each. Revocation affects both. Never enter an owner key, a device or probe key, or a key from a different edition.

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

Ask the agent to run service_summary from stanleydapps-community. If access fails, check the selected source, key lifetime and whether the local app or server contains the paired service. For a server on another machine, establish a local tunnel first. An Android-only local workspace uses manual sharing via Stanley Assist.

Revoke access under **Connections**. The next call should fail. The model provider may retain previous results. Remove saved copies separately before uninstalling the plugin.
