# Connecting your own services

The Android and desktop clients use **Integrations**. A gateway is a separate process with its own token. Each instance serves one adapter. It does not need a Community database, account, cloud subscription, SMTP account or model. The optional reference implementation uses Python 3.10+ on a trusted host. It binds only to 127.0.0.1. Use a private tunnel or a secured HTTPS reverse proxy on your own private network for another device. Do not expose the development HTTP server to the internet.

## Try a simulation

From the repository root in a private Bash terminal, generate a disposable token and run one simulation.

```sh
export COMMUNITY_GATEWAY_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
printf '%s\n' "$COMMUNITY_GATEWAY_TOKEN"
python3 connector/gateway.py phone --sandbox --port 8790
```

On the same device open **Integrations → Phone Center**, enter `http://127.0.0.1:8790` and the displayed token. On a test Android emulator use `adb reverse tcp:8790 tcp:8790` first. The incoming call is synthetic. Disconnect, enable callbacks and connect again to exercise the confirmation prompt. The simulation records a queued request in memory. No audio, number or external service is used.

Stop with Ctrl+C. Substitute `mail` or `vps` for the other simulations. Remove the reverse mapping with `adb reverse --remove tcp:8790` when done. Discard the token with `unset COMMUNITY_GATEWAY_TOKEN`.

## Connecting real adapters

Without `--sandbox`, configure only the variables for the adapter you need. Use different random tokens for separate installations. Store credentials in protected service configuration, outside the repository. Existing sessions end when you leave Integrations. The settings in this view are session-only. Rotate a token by changing it on the gateway and restarting it.

| Adapter | Host settings | Behaviour |
| --- | --- | --- |
| Mail Center | IMAP_HOST, IMAP_USER, IMAP_PASSWORD | TLS IMAP on port 993 with certificate verification. Read-only INBOX, up to 12 recent headers including sender, subject and date. No body download, send, delete or OAuth flow. Use a mailbox with suitable read permissions. |
| Phone Center | AMI_USER, AMI_SECRET, AMI_ENDPOINT | Asterisk Manager Interface on 127.0.0.1 port 5038. Use a dedicated restricted AMI account. Set the endpoint to a single PJSIP name such as 100. The client polls active channels every five seconds while visible. Calls shorter than the interval can be missed. |
| Outgoing callbacks | AMI_DESTINATIONS and AMI_CONTEXT | Optional comma-separated allowlist of digits and an isolated dialplan context restricted to those destinations. The default list is empty. Each confirmed request first rings the operator's endpoint. On answer the PBX executes that extension at priority 1. A queued request does not prove a completed call. Carrier charges are possible. |
| VPS controls | COMMUNITY_UNITS | Comma-separated list of up to 20 simple systemd user unit names ending in .service. Runs as the unprivileged account owning the units. The gateway displays the unit status. Set COMMUNITY_RESTART=yes only if this token should permit restarts. No shell or client-supplied command. |

Configure the incoming route and register a separate SIP handset or softphone with the PBX. That device receives the audio and answers calls. Community displays a snapshot of ringing and active channels. It has no incoming push, recording, SIP registration or in-app audio. Both incoming calls and a callback can ring the same handset. This is an independent adapter, with no dependency on private Mail Center or Phone Center deployments. Live provider interoperability remains unverified.

Client confirmation is a user interface safeguard. A holder of a gateway token can invoke any enabled operation directly. For read-only credentials run a separate gateway without destinations or restart privileges. The reference implementation limits changes to one per 30 seconds per process. Keep the AMI socket local. A compromise of the gateway can expose its underlying credentials. Check real state before retrying a timed-out request.

## Custom integration

Serve a GET at `/community/v1/custom` with HTTP Bearer authentication. The native client accepts an origin only, follows no redirects, and caps responses at 64 KiB and 100 entries. Text is rendered as plain text. Example response

```json
{"title":"Backup jobs","items":[{"label":"Daily archive","detail":"Complete"}]}
```

The other paths end in `mail`, `phone` or `vps`. Phone and VPS responses can also include up to 50 actions such as `{"key":"restart_example","label":"Restart example.service"}` in an `actions` array. POST to the same path receives only `{"action":"restart_example"}` and expects `{"accepted":true}`. Check the token and server-side allowlist for every request. Keep action identifiers stable. Never reuse a key for a different target.

See [Asterisk Originate](https://docs.asterisk.org/Latest_API/API_Documentation/AMI_Actions/Originate/), [channel fields](https://docs.asterisk.org/Latest_API/API_Documentation/AMI_Events/CoreShowChannel/) and [Python imaplib](https://docs.python.org/3/library/imaplib.html).

## Android 0.5

Mail uses headers by default. Set COMMUNITY_MAIL_PREVIEW=yes on the IMAP gateway only if the token holder should be allowed to read message text. The gateway requests at most the first 32 KiB of each of the latest 12 messages without marking them read. It returns up to 500 characters of the plain-text body per message. Some bodies, including HTML-only messages and unparseable parts, will be omitted. The same gateway key controls previews and headers. Review its distribution before enabling previews.

Compose opens an empty draft in the mail app. Phone Center can open the Android dialer with no number. The user completes both actions externally. There is no automatic sending or dialing. Provider callbacks still require a configured gateway, an allowed destination and confirmation. For calls and answering use your SIP client.
