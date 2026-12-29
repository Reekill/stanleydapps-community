# Security model

Community is for one operator on a trusted device and private network. Do not expose it directly to the internet. No independent audit has been performed.

The owner bearer key is generated on first boot. Anyone with access to the volume or container management can obtain it. Browser session storage holds the key while signed in. Use a dedicated browser profile, sign out when done and avoid untrusted extensions. Protect local files and backups. SQLite stores labels, notes, history, checklists and file names in plaintext. Files are not vault-encrypted.

The browser encrypts the vault with Web Crypto AES-256-GCM, a fresh 96-bit nonce per save and a PBKDF2-SHA256 key derived with a random 128-bit salt and 600,000 iterations. The entire encrypted vault is limited to 180,000 Base64 characters. It locks on navigation away from Secrets or after two minutes of inactivity while timers are running. Suspended tabs can delay the lock. Use explicit Lock. No protection is claimed against a compromised server delivering modified JavaScript, a compromised browser or loss of the passphrase. Use a separate reviewed password manager for production credentials.

Keep owner, device, probe, monitoring and management grants separate. A compromised probe can falsify status and receipts. A management key can use every granted operation, including deletion and opt-in service control. The confirmed flag indicates client intent and cannot authenticate a human. Treat content returned to a model as untrusted and require tool approval in the host. [Probe controls and limits](docs/OPERATIONS.md#management-keys). Native Integrations accepts separate gateway tokens. A token can authorize every operation enabled by that gateway, including callbacks or service restarts. See [gateway isolation and risks](docs/gateways.md). Never place credentials in work notes, reports, names, URLs, uploads or sequences.

Use private vulnerability reporting on the repository when available. Avoid posting sensitive reports in public issues. Do not include secrets, customer data or private deployment details.
