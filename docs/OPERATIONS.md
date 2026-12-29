# Operations

## Connections and checks

The probe issues GET requests without following redirects or reads one unit via systemctl. It sends status and elapsed milliseconds to /api/observe. With --metrics it includes rounded memory and disk utilization and uptime in seconds. It never uploads response bodies, environment variables, credentials of the target service, shell output or raw logs. A paused service rejects new observations. Stop its probe separately to stop outbound requests. Replacing or revoking a key invalidates it immediately.

For a remote host, supply --desk with your trusted HTTPS origin, for example https://checks.example.org. A reverse proxy should forward only POST /api/observe to the loopback port, require TLS and enforce request limits. Keep the dashboard private. Alternatively, set up your own restricted tunnel with a loopback endpoint. Use a dedicated non-root service account. An example unit follows. Put DESK_PROBE_KEY in a protected environment file readable only by the service manager.

```ini
[Unit]
Description=Community status probe
After=network-online.target
[Service]
User=community-probe
EnvironmentFile=/etc/community/checkout.env
ExecStart=/usr/bin/python3 /opt/community/probe.py --desk https://checks.example.org --url http://127.0.0.1:8080/health --metrics
Restart=on-failure
RestartSec=60
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
[Install]
WantedBy=multi-user.target
```

HTTP 2xx and active count as passing. Stale means more than three minutes since receipt. The server timestamps checks in UTC. Sequence verification trusts the connector. For independent verification configure a separate observer outside the monitored host. Do not infer downtime or customer impact from missing observations. Events expire after 30 days with hourly cleanup. The dashboard activity list shows the latest 200 events. Reports summarize all retained checks and work notes in the selected 1, 7 or 30 day window. The JSON export includes retained events, encrypted vault and sequence templates. It excludes file contents, connector secrets and authentication keys.

## S3 and local storage

Local files are under the data directory. For S3 create a dedicated private bucket and prefix for this instance. The application only sees objects whose IDs exist in its local index for the configured backend. It does not enumerate old buckets. Keep a separate backup before changing backend, region or prefix. Switching settings does not migrate data. Restore the previous configuration to see its own index again.

Create an untracked .env.s3 file beside compose.yaml with the following settings. Replace the example values. For AWS prefer a scoped workload role where available. For local S3-compatible providers set DESK_ENDPOINT to their HTTPS origin. Client credentials are resolved by the AWS SDK on the server. If static keys are necessary, protect .env.s3 and supply AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY there. Never enter them in the dashboard setup or a public issue.

```ini
DESK_BUCKET=your-private-bucket
DESK_PREFIX=community
AWS_REGION=us-east-1
```

```sh
docker compose -f compose.yaml -f compose.s3.yaml up -d --build --wait
```

Use the same two files when restarting. Grant only GetObject, PutObject and DeleteObject under the selected prefix. Use a separate identity and restrict network access. Never make the bucket public. The server writes random object names and stores file names in SQLite. Versioned deletions can leave earlier versions. Configure retention and verify cleanup. S3 storage, requests, transfers, versions, monitoring and logging can incur charges. For AWS deployments enable appropriate access logging, CloudTrail data events and CloudWatch metrics after reviewing costs and privacy. See [AWS guidance](https://docs.aws.amazon.com/AmazonS3/latest/userguide/security-best-practices.html).

## Your agent

For Claude Code and Codex, see [plugin setup](../plugins/stanleydapps-community/README.md). Choose either the plugin or the manual stdio bridge below to avoid duplicate tools.

### Management keys

In the owner dashboard open Connections and Manage agent access. Use one key per client and select a project. All projects includes future projects and unassigned services. Read, editing, deletion, sequence transitions and service control are separate. Grant read access for discovery. Reissue to change rights. The last 500 tool requests with recognized grants are retained locally without arguments. The panel shows the latest 50. Treat names, sequence text and linked files as potentially sensitive. Revocation blocks future calls and cancels queued jobs. Do not rely on it to stop an accepted operation.

The probe is observational by default. For a service you operate, specify one explicit systemd .service unit locally and repeat --allow-action for each permitted verb (start, stop, restart, reload). For example, with DESK_PROBE_KEY set privately, use:

~~~sh
python3 connector/probe.py --unit example.service --allow-action restart
~~~

Use a dedicated unprivileged account with permission only for that unit and verb. Never run the probe as root. Each service id must have its own probe key. Labels in Community do not select a machine or unit. After creating a service, issue its connector key in the owner UI. No key is returned to the plugin. Rotate the probe key before changing targets.

With vps.control the agent may request one operation at a time. A probe picks it up after observation. It expires after at most three minutes in the queue. A claim is never replayed. If no receipt arrives within two minutes of the claim, status is unknown. Verify locally before requesting another operation. Job history is pruned after 30 days on subsequent job activity. A successful receipt is a systemctl exit code, not a health check.

A sequence is a checklist. A literal systemd:restart step (also start, stop, reload) can be executed using execute_vps_sequence_step with sequences.run and vps.control, current step, since, operation and confirmation. Check get_vps_execution for success before advancing through the plugin. Cancellation invalidates queued steps. Owner checklist controls remain manual. No free-form shell execution. On desktop without a server all steps are manual.

### Legacy monitoring

From Connections create a read-only key for one service. Set DESK_AGENT_KEY in the MCP host's private environment. Configure a stdio server using command node and a single argument with the absolute path to src/mcp.js on your workstation. Node 24 is sufficient for the bridge. The default DESK_URL is http://127.0.0.1:8787. Use a local tunnel for a remote instance. The bridge supports the [MCP lifecycle](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) and one tool, service_checks, without arguments.

A key expires after 24 hours. Revocation prevents future requests. Previously received results may remain with the agent. Only sample status, time, latency, demo flag and state are returned. No labels, notes, files, host metrics, vault access or write operations. When using a hosted model, its provider may process the shared data. Android sharing is a separate explicit handoff, independent of MCP. The native app may require its own account and consent.

## Backup and recovery

Stop the service before copying the entire data directory or named volume. Include the SQLite database, owner key, file directory and any companion journal files. Protect backups with encryption and access controls. Back up S3 separately. Restore to an empty volume with the same image and environment, then confirm history, files and vault unlock before replacing the original. The JSON export is an inspection archive without an automatic import path.

To invalidate a compromised owner key, stop the server, move owner.key to protected storage outside the data directory and restart. A fresh key is created. Rotate connector keys, agent keys, S3 credentials and any affected downstream secrets separately. The vault passphrase has no recovery mechanism.
