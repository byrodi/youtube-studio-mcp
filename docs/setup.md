# Setup and troubleshooting

[Installation and client configuration](INSTALL.md) · [Supported methods](api.md)

## Google Cloud

Create one project and one OAuth Desktop app for this installation. The project identifies the application to Google, enables the APIs and owns the shared API quotas. Your local computer runs the MCP server. You do not deploy an application to Google Cloud.

1. Select a [project](https://console.cloud.google.com/projectcreate). Enable [Data v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com), [Analytics](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com) and [Reporting](https://console.cloud.google.com/apis/library/youtubereporting.googleapis.com).
2. In [Branding](https://console.cloud.google.com/auth/branding) configure your OAuth app. For multiple accounts choose External. In [Audience](https://console.cloud.google.com/auth/audience), add every Google email as a test user while in Testing. Google issues [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration) for External testing apps using YouTube scopes.
3. In [Data Access](https://console.cloud.google.com/auth/scopes) add the permissions you plan to use. The wizard supplies a copyable list. Add further scopes before increasing access.
4. Create a [Desktop app OAuth client](https://console.cloud.google.com/auth/clients/create) and download the JSON immediately. Keep it private. A web client, API key or service account cannot replace the Desktop client. Select the file in the local setup page.
5. Choose the access level, authorize one channel and confirm the result. Add other channels with `connect_channel`. Each channel has its own refresh token and access level. Every new Google account needs to be a test user if the app is in Testing.

Google may return a technical identity for a Brand Account. The wizard can request a second Google sign-in to identify the managing email. Confirm that relationship yourself. The separate sign-in verifies the email. Google verifies the channel through its own access token. A YouTube Studio invitation alone may not grant API access.

## Google permissions

Google sign-in requests `openid` and `email`. API scopes below use the prefix `https://www.googleapis.com/auth/`.

| Mode | Additional scopes |
| --- | --- |
| `read` | `youtube.readonly` and `yt-analytics.readonly` |
| `publish` | `youtube.upload` |
| `full` | `youtube`, `youtube.force-ssl` and `yt-analytics-monetary.readonly` |
| Optional with `full` | `youtube.channel-memberships.creator` for eligible projects and channels |

Access is cumulative. Google may retain previous grants. The server still enforces the mode on each connection. Approve all requested permissions or select a smaller mode. Use `reconnect_channel` to renew access or change modes. It checks the original email and channel ID before replacing credentials.

## Connections

- `youtube_status` reads the local catalog. Add `verify: true` and the channel selector to refresh credentials, inspect granted scopes and check the current channel with Google.
- `list_accounts` and `list_channels` read saved metadata. If a handle changed, use the stable channel ID, then reconnect to refresh the saved name.
- `disconnect_channel` and `disconnect_account` forget local connections. The Desktop app remains available. Local disconnection does not revoke a Google grant.
- `revoke_access` requests [revocation at Google](https://developers.google.com/identity/protocols/oauth2/native-app#tokenrevoke) and removes the listed connections for the selected email. This can affect other grants in the project. Review [Google account permissions](https://myaccount.google.com/permissions) for additional Brand Account grants.
- The previous version's [profile router](channels.md) remains available when `YOUTUBE_STUDIO_PROFILE` is set explicitly. Keep it unset for version 2. No previous login is imported automatically.

## Tool calls

The server runs valid tool calls without an extra confirmation step. It leaves the client's existing settings in place across all supported clients. The browser wizard handles Google sign-in and channel selection when connecting an account.

Standard [MCP tool annotations](https://modelcontextprotocol.io/specification/2025-11-25/schema#toolannotations) describe what each tool can do. For example, `get_video` reads metadata, `download_report` writes a local file and `execute_operation` can read or change content. A client may use these hints to decide which calls to allow, review or block.

YouTube access still depends on the selected channel and its grant (`read`, `publish` or `full`). A direct stdio caller can invoke any operation available to that connection.

When editing a video's title, description, tags or category in quick succession, the server checks that YouTube has returned the previous saved values. For two minutes after a successful edit it can retry a read for about 36 seconds. If the values still differ, it stops before sending the next update. Review the current video and try again later. Other videos can be edited independently.

## Storage and headless hosts

| System | Default state directory | Credential store |
| --- | --- | --- |
| macOS | `~/Library/Application Support/youtube-studio-mcp/v2` | Keychain |
| Windows | `%LOCALAPPDATA%\youtube-studio-mcp\v2` | Credential Manager |
| Linux | `$XDG_STATE_HOME/youtube-studio-mcp/v2` or `~/.local/state/youtube-studio-mcp/v2` | Secret Service |

`YOUTUBE_STUDIO_HOME` can set a different absolute directory before setup. Use the same directory for setup and serving. Protect it from other users. `accounts.json` contains emails, Google subject IDs, channel metadata, modes and local references. The Desktop client and refresh tokens live in separate credential records. Upload checkpoints are encrypted. The reports directory contains readable CSV files.

For encrypted files, inject `YOUTUBE_STUDIO_KEY` as 32 random bytes encoded in 64 hexadecimal characters through a secret manager. Set it before connecting and use the same value for every server and setup process. Keep the key separate from local state, client configurations and chat. Files use AES-256-GCM. Changing the key or storage backend does not migrate credentials. There is no plaintext fallback.

Setup listens on a random loopback port for up to 30 minutes. Use `setup --no-browser` in a private local terminal to show the one-time setup link if automatic launch is unavailable. The browser must reach the same loopback address. For headless use, provide a private tunnel to that exact port. Do not expose the wizard to the network.

## Share one server across sessions

The optional shared endpoint uses Streamable HTTP on IPv4 loopback. Several clients can use the same local account store at once. The endpoint serves the catalog built from the stdio tool definitions. A tool call loads the Studio runtime. Transfers and pending browser sign-ins keep it alive. After five idle minutes the runtime unloads. Discovery requests leave that deadline unchanged.

| Mode | Platforms | What stays idle |
| --- | --- | --- |
| Foreground listener | Windows, macOS, Linux | One listener process. Its Studio worker thread exits. |
| Socket activation | macOS with launchd, Linux with a systemd user manager | The OS holds the socket. The entire Studio process exits. |
| Original stdio | All builds | The client owns the process lifetime. |

Use absolute media paths in shared mode. The local header key permits access to the same tools as stdio. Keep the entire client configuration private. Avoid forwarding the port, synchronizing these files or sharing them in a repository. Use a single registration for this server in each client.

### Foreground listener

Use Node from the extracted archive or a local Node.js 24+ installation in a source checkout. Replace `NODE` below with the path to the executable. Run these commands from the package root.

```text
NODE dist/youtube-shared.cjs init
NODE dist/youtube-shared.cjs listen
```

Run `init` once. It writes a private `shared-http/endpoint.json` inside the [Studio data directory](#storage-and-headless-hosts) and prints its path and the loopback address. Start `listen` once per user before opening your clients. Keep the terminal open. Stop it with Ctrl+C after active calls finish. A second listener on the same address fails safely.

For a Codex plugin, merge the entry from `endpoint.json` into the private `.mcp.json` and refresh the installed copy. For a direct Codex registration, set `url`, `http_headers` and `tool_timeout_sec` from that entry under `[mcp_servers.youtube-studio-mcp]`. Remove the old `command` and `args` for that entry. Other clients need Streamable HTTP and custom headers. Restart clients that have cached the old transport. Check `youtube_status` without live verification. Keep your original configuration for rollback.

### macOS socket activation

For a private local plugin using the default account store and macOS Keychain, run the installer with the paths to its source and installed configurations. Each must contain a plain `youtube-studio-mcp` stdio entry for this copy of `dist/youtube.cjs serve` and the same Node executable. Use your actual marketplace paths and version. This mode handles registration directly and needs no foreground listener.

```sh
bin/node scripts/shared-macos.mjs install /path/to/plugin/.mcp.json /path/to/installed/.mcp.json
bin/node scripts/shared-macos.mjs status
```

In a checkout, use `node` in place of `bin/node` after building. The per-user LaunchAgent is named `com.byrodi.youtube-studio-mcp`. Its settings and configuration backups are in `~/Library/Application Support/youtube-studio-mcp/shared/launchd.json`. Keep the installation in place. To restore stdio, wait until status shows `Waiting for a connection` and run `bin/node scripts/shared-macos.mjs remove`.

### Linux socket activation

Run `init` once as above and register the resulting client entry. Leave the foreground listener stopped. Create two files in `~/.config/systemd/user`. Use the actual numeric port from `endpoint.json` and the permanent absolute executable and script paths. Set the same storage options in both environments if you customized the data directory or credential backend.

`youtube-studio-mcp.socket`

```ini
[Socket]
ListenStream=127.0.0.1:PORT

[Install]
WantedBy=sockets.target
```

`youtube-studio-mcp.service`

```ini
[Service]
ExecStart="/absolute/path/bin/node" "/absolute/path/dist/youtube-shared.cjs" systemd
```

Run `systemctl --user daemon-reload` and `systemctl --user enable --now youtube-studio-mcp.socket`. To roll back, restore the client configuration and run `systemctl --user disable --now youtube-studio-mcp.socket` after the service goes idle. With either socket supervisor, a catalog check can wake the handler briefly. It exits after one second of inactivity when no tool ran.

## Media

Use an absolute local path in any folder readable by the server. With stdio you can also use paths relative to the server's working directory. Supply regular files. URLs, UNC paths, symlinks, hard links and inline media are rejected. YouTube validates the actual media and determines channel eligibility.

| Asset | Supported input |
| --- | --- |
| Video | MP4, MOV, M4V or WebM, up to 256 GiB |
| Video thumbnail and playlist cover | JPEG or PNG up to 50 MiB. Playlist covers must be square. |
| Channel banner | JPEG or PNG up to 6 MiB, at least 2048 × 1152, 16∶9 |
| Watermark | Square JPEG or PNG up to 1 MiB |
| Caption | Timed SRT, VTT or SBV file up to 20 MiB |
| Post image | JPEG, PNG, GIF or WebP up to 16 MiB. Requires pilot access. |

## Common problems

- **Wrong channel or missing permissions.** List channels, use the ID, verify the account and renew using `reconnect_channel`. For the same channel under two emails supply both arguments.
- **A new Google account cannot sign in.** Add that email to the correct project's test users and check the enabled APIs. The wizard can open again without restarting MCP.
- **A video stays private.** Google can restrict uploads from unaudited projects. Review the [upload rules](https://developers.google.com/youtube/v3/docs/videos/insert) and the video's processing status. A successful upload is separate from publication.
- **An upload timed out.** Repeat the exact request. If the Google upload session expired or the file changed, check Studio before creating a new upload. File identity uses filesystem metadata, not content hashing.
- **No CSV data.** List report types and reporting jobs, then request existing reports by job ID. Use `download_report` with job ID and report ID. [Reporting guide](https://developers.google.com/youtube/reporting/v1/reports).
- **Live streaming unavailable.** Check channel eligibility in Studio. An external encoder sends the video signal. The server omits stream keys from responses.
- **Posts unavailable.** The [Posts API](https://developers.google.com/youtube/data/reference/rest/v3/posts/insert) requires an approved Cloud project. API posts are public immediately. For post comments pass `postId` explicitly.
- **Tool limit in the client.** Use `list_operations`, `describe_operation` and `execute_operation` for any supported method. Each request still requires one connection.

[Back to the README](../README.md)
