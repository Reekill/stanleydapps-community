# Community communications gateway

This optional Node 24 service provides one shared mailbox and an internal phone line for trusted devices in one workspace. Run separate instances with separate tokens, database files and credentials for separate teams. Every valid token has full access to that instance, including sending. Tokens do not confer access to the main Community API, files or VPS controls.

## Set up

1. Install with `npm ci --ignore-scripts` in this directory. Run `npm test` before connecting any providers. The tests use loopback, temporary data, synthetic audio samples and mail transport doubles.
2. Create a dedicated unprivileged service user. Put its writable data directory on an encrypted volume outside the checkout and outside the web root. Restrict permissions to that user. Back up the SQLite database with the SQLite online backup mechanism. SQLite stores the mailbox, attachments and call history without application-level encryption. Call audio is relayed live and is not recorded by this service.
3. Generate a separate random device credential for each trusted person, e.g. with `openssl rand -hex 32`. Provision secrets through the service manager. Set COMM_TOKENS to a comma-separated list of credentials and COMM_FILE to an absolute database path. Start with `node server.mjs`. To revoke a token, remove it and restart the service to close live connections.
4. The service listens on 127.0.0.1 and COMM_PORT (default 8789). Use a dedicated HTTPS hostname. Proxy only /api/admin/mail-center/* and /api/admin/phone/* to that loopback address. Forward Authorization and WebSocket upgrades on /api/admin/phone/live. Allow uploads through 14 MiB and idle connections longer than 80 seconds. Do not log authorization headers, bodies or query strings. Rate-limit requests at the reverse proxy. A browser session cookie alone is never accepted.
5. Select Communications in the app header. Enter the HTTPS origin without a path, plus the token. Opt into notifications if desired. Enter a different token on the second device. Both devices should appear under Calls with the Team project. Try an internal call before enabling external services. Disconnect under Setup.

## Optional mail

Configure MAIL_ADDRESS, MAIL_USER (defaults to the address), MAIL_PASSWORD, IMAP_HOST and SMTP_HOST. Use a dedicated app password and a mailbox with password authentication enabled. The two connections share credentials. IMAP uses TLS on IMAP_PORT (993). SMTP uses TLS on SMTP_PORT (465), with required STARTTLS on alternative ports. Web clients never receive the mailbox credentials.

The gateway imports up to the latest 100 INBOX entries per sync every 45 seconds. It only requests read-only access to INBOX. Local folders, read flags, drafts and sent copies stay in SQLite. The service does not backfill older mail, mirror deletions or modify IMAP folders. It skips messages larger than 18 MiB and limits imported attachments to 15 files and 12 MiB total per message. Check lastSync on the authenticated list response and server logs for import problems. To avoid duplicates, inspect an uncertain send before creating a replacement.

## Optional external telephony

By default there is no carrier or SMS provider. Direct audio between online clients uses 16 kHz mono signed PCM16 over WSS. An owner can instead set PHONE_ORIGIN to a compatible Phone Center HTTPS origin and PHONE_DEVICE_TOKEN to a paired device token. The gateway then relays the state, voicemail, seen, SMS and live call endpoints to that service. The upstream service supplies the lines, callback webhooks, carrier restrictions and SMS policies. Use a dedicated upstream tenant for this workspace. Never reuse a personal owner's device credential across customers.

### Starting a conversation

Open **SMS → New SMS** with a connected outgoing line. Choose a project contact or enter a plus sign and the destination number including the country code (7–15 digits). Open the conversation, type up to 320 characters, and check the displayed recipient before confirming. Selecting a recipient alone sends nothing. The upstream must support new outgoing conversations on its authenticated SMS endpoint. A reply-only upstream will still reject first messages until updated. The gateway does not provide a carrier subscription or bypass recipient opt-outs, local policy, operator permissions or rate limits. Charges can apply. When delivery is uncertain, check the history before sending again.

The dial pad stays fixed. Go to **Phone → Contacts → Devices** to call another connected client.

### Forwarding files

In Mail, select a message and choose **Forward**. Check the recipient and the original files shown below the editor. Remove individual files with the cross or add new ones. Saving a draft or sending creates an independent copy of each selected file using the authenticated mail API. The client stops before submitting if it cannot retrieve the complete contents of an attachment. Up to 15 files totalling 12 MiB are supported.


## Receive with the window closed

Select **Receive when the window is closed** when connecting and allow notifications. This is optional. The microphone is only used after starting or answering a call. Mail is checked every 45 seconds while connected. Initial history does not trigger alerts. Phone state changes can also trigger SMS alerts if the upstream provides them.

- **Android** runs a foreground service in a separate process. Closing the activity or dismissing it from Recents leaves the service connected. A persistent notification lets you stop reception. Open the incoming-call notification to answer in the app, or decline directly. The connection credential is encrypted with an Android Keystore key and excluded from backups. Disconnect or use **Stop** in the service notification to remove the saved credential.
- **Windows** keeps the native connection in the notification area. Closing the window during a call hides it until you reopen it. When idle, closing the window releases the WebView. An incoming call reopens the window. You can also use the tray menu or start the same executable again. Quit from the tray to stop reception. For sessions without sign-in startup the token stays in memory.

Keep network access enabled. Delivery can be delayed by sleep, network changes and device battery policies. Android's system Stop, Force stop, signing out of Windows or terminating the receiver interrupt the native connection. After restart, automatic reconnection requires the separate setting below. For store distribution review the special-use foreground service declaration and notification requirements.

### Test on a private gateway

Start two clients using separate test tokens. Close one window and verify its UI process is gone on Android or its tray icon remains on Windows. Call that device from the other client. Check the alert, decline, then repeat and answer. Verify microphone access ends when either party hangs up. Deliver new mail to a sandbox mailbox and wait for both gateway sync and client polling. Check that stopping reception prevents the next alert. On Windows the ignored Rust test background_window_cycle exercises WebView teardown and recreation using a synthetic incoming event.

## Restore reception after a restart

Use **Resume after reboot** on Android or **Resume at Windows sign-in** on Windows when connecting. Both options enable background reception. Disconnect to remove the saved connection and sign-in startup. Android receives BOOT_COMPLETED after unlock and MY_PACKAGE_REPLACED after updates. The separate receiver opens no microphone. Windows uses a per-user Run entry with only the program path and --receive. The token is kept in Windows Credential Manager. Closing the application from the tray stops the receiver for the current session.

## Optional browser delivery

Set WAKE_SUBJECT to a valid mailto: contact for the administrator. Serve the complete phone API under HTTPS, including /api/admin/phone/wake/ and its worker and scripts. Forward the Authorization and Origin headers. Keep the database on a private persistent volume. It contains automatically generated VAPID keys and browser subscriptions. Never publish or log this database. Without WAKE_SUBJECT the Web Push routes return 503 and local reception continues.

1. Connect the native client with background reception enabled. In Setup select **Link browser**. Follow the link in the default browser, allow notifications within two minutes and return to Setup. For safety use a dedicated browser profile when sharing a workstation. The one-time capability is carried in the URL fragment and removed when the page opens. It never grants access to messages or calls.
2. Keep browser background processing enabled. A server-side notification uses an encrypted Web Push payload containing the event category, language, edition, expiry, creation time and a random receipt. The gateway retries unconfirmed alerts. A compatible Android receiver acknowledges native notifications and replays pending events on reconnect. Opening it leads to a page with an explicit button to open the app. A caller must still be ringing for an answer to succeed. A sleeping Community peer appears as a Push target and can join during the 30-second ringing window. Cloud delivery is suppressed while the corresponding native receiver is connected.
3. Use **Unlink browser** to revoke a subscription. If the server is unreachable, remove notification permission at the browser site as well. Active 30-day subscriptions renew automatically in the last week while the grant remains valid. An already expired grant must be linked again. The browser may also expire a subscription earlier. Providers returning 404 or 410 trigger deletion.
4. A compatible external telephone server must notify this gateway of incoming calls and SMS while clients are offline. Configure a distinct shared WAKE_EVENT_TOKEN of at least 32 random characters on the gateway. On the dedicated upstream configure WAKE_RELAY_URL with the full HTTPS URL ending in /api/admin/phone/wake/event and WAKE_RELAY_TOKEN with that same token. This is only for a single trusted workspace. The upstream must hold incoming calls open for reconnect. Regular mail ingestion and direct gateway calls need no relay.

Web Push is independent of the native process. It requires a supported browser and an active OS notification provider. A fully stopped browser, offline device, power restrictions or policy may prevent or delay delivery. This integration does not bypass Android Force stop. No browser provider credentials are included in the applications.

## Pair with an existing communications server

If your provider supports device pairing, request a one-time code from the owner in **Communications → Settings → Link device**. In Community, enter the provider's HTTPS origin and the ten digits under **Device code or token**. Use the code within three minutes. Verify the origin before entering the code and use a different code for each device. The linked device can read and send mail, make calls and use SMS. Carrier charges can apply. Revoke lost devices from the provider's device list.

This option requires a compatible server with a communications grant on `POST /api/admin/phone/pair`. The bundled gateway uses the long individual device tokens from the setup steps above. A phone-only token does not grant mailbox access on servers with separate permissions.
