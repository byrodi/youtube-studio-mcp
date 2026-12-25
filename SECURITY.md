# Security

Report vulnerabilities in the current `main` branch through [GitHub private vulnerability reporting](https://github.com/byrodi/youtube-studio-mcp/security/advisories/new). Keep sensitive findings out of public issues.

Include the commit, OS and Node.js versions, access mode, affected tool, expected behavior and impact. Use synthetic inputs. Remove OAuth files, tokens, callback and upload URLs, downloaded reports, channel identifiers and personal paths.

## Access and data

- Run the server as your own user. Connect clients you trust with the selected permissions. A client or its model provider may receive tool responses. Treat comments, titles, descriptions, captions and API results as untrusted text.
- The server uses stdio. During login it briefly listens on loopback and checks OAuth state and PKCE. The default login requests read access. Select `publish` or `full` only when needed.
- Protect your OS credential store or inject the optional encryption key from a secret manager. A process running as your user may have access to secrets. Keep OAuth JSON and local state out of repositories. [Storage details](docs/setup.md#storage-and-headless-hosts) include locations and headless requirements.
- Media tools read files directly inside the configured directory. Choose a directory you control. The header check cannot validate an entire file. Treat downloaded reports as private data and use safe CSV import settings in spreadsheets.
- API destinations and methods are fixed in the [operation table](docs/api.md). Stream credentials and report download links are withheld from generic responses. The MCP client cannot supply an HTTP destination or arbitrary request headers.
- Local dialogs protect deletions, comment rejection, bans, abuse reports, watermark removal and live transitions. Publishing, metadata updates, comment replies and other changes can take effect without an extra dialog. For API updates, first read each affected resource part and preserve fields you want to keep. Missing writable fields can be cleared.
- There is no channel deletion operation. The local safeguards apply only to this server. Another application with the same OAuth grant may use its permissions independently.

If credentials might have leaked, [revoke the grant](https://myaccount.google.com/permissions), disconnect the client and run `node dist/youtube.cjs logout` for the affected profile. Replace a compromised Desktop OAuth client in Google Cloud before reconnecting.
