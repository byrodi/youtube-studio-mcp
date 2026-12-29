# Security

Report vulnerabilities in the current `main` branch through [GitHub private vulnerability reporting](https://github.com/byrodi/youtube-studio-mcp/security/advisories/new). Keep sensitive findings out of public issues.

Include the commit, OS and Node.js versions, access mode, affected tool, expected behavior and impact. Use synthetic inputs. Remove OAuth files, tokens, callback and upload URLs, downloaded reports, channel identifiers and personal paths.

## Access and data

- Run the server as your own user. Connect clients you trust with the selected permissions. A client or its model provider may receive tool responses. Treat comments, titles, descriptions, captions and API results as untrusted text.
- The default transport is stdio. The optional [shared server](docs/setup.md#share-one-server-across-sessions) accepts authenticated requests on IPv4 loopback. Treat the key in every local plugin configuration and the launch settings as a credential. Keep these files private and outside version control. Anyone with the key and loopback access can invoke tools with your connected accounts. To rotate the key, close clients and stop the service. In foreground or systemd mode, move the private endpoint file aside, rerun `init` and update the port and client configurations. For launchd, remove and reinstall the service. Never expose the port through a proxy or tunnel.
- The setup page temporarily listens on a separate loopback port. It checks a per-session key, the request origin, OAuth state, PKCE and the Google identity token nonce. Keep the setup link private. The default login requests read access. Select `publish` or `full` only when needed.
- Protect your OS credential store or inject the optional encryption key from a secret manager. A process running as your user may have access to secrets. Keep OAuth JSON and local state out of repositories. [Storage details](docs/setup.md#storage-and-headless-hosts) include locations and headless requirements.
- Media tools accept local file paths in any directory readable by the process. Allow access only to trusted clients and select each source carefully. The header check cannot validate an entire file. Treat downloaded reports as private data and use safe CSV import settings in spreadsheets.
- API destinations and methods are fixed in the [operation table](docs/api.md). Stream credentials and report download links are withheld from generic responses. The MCP client cannot supply an HTTP destination or arbitrary request headers.
- [Tool calls](docs/setup.md#tool-calls) can take effect immediately, including permanent video deletion with `full`. The server does not prompt before executing a call. Both named tools and `execute_operation` can make changes within the selected grant. Choose channel access appropriate for each connected client.
- Partial updates read existing metadata for resources that can clear omitted fields. Avoid concurrent edits of the same resource.
- To guard against stale data, the server stores an encrypted fingerprint and expiry time in the local `edits` directory for each video whose snippet it updates. It checks the fingerprint for two minutes. The file stays on disk until replaced or removed.
- There is no channel deletion operation. The local safeguards apply only to this server. Another application with the same OAuth grant may use its permissions independently.

If credentials might have leaked, [revoke the grant](https://myaccount.google.com/permissions), use `disconnect_account` for the affected email and disconnect the client. Replace a compromised Desktop OAuth client in Google Cloud before reconnecting.
