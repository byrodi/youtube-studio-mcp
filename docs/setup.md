# Setup and troubleshooting

Start with the [quick start](../README.md#quick-start). Run all commands in the cloned project. Each developer uses their own Google Cloud project, Desktop app and channel.

## Google permissions

In [Data Access](https://console.cloud.google.com/auth/scopes), add the scopes for your selected mode. Pick the matching mode during login. Google can offer individual checkboxes on the consent screen. Approve all requested scopes for that mode or choose a smaller mode.

**Read** requests two scopes.

```text
https://www.googleapis.com/auth/youtube.readonly
https://www.googleapis.com/auth/yt-analytics.readonly
```

**Publish** uses both read scopes and adds one.

```text
https://www.googleapis.com/auth/youtube.upload
```

**Full** uses all three above and adds four.

```text
https://www.googleapis.com/auth/youtube
https://www.googleapis.com/auth/youtube.force-ssl
https://www.googleapis.com/auth/youtube.channel-memberships.creator
https://www.googleapis.com/auth/yt-analytics-monetary.readonly
```

Google's scopes can allow more actions than the tools in your selected profile. See [the scope checks](../src/auth/oauth.ts). Comment tools use the full profile because the authenticated comments methods request `youtube.force-ssl`. Revenue and membership data require both permission and an eligible channel.

## Multiple channels

Set `YOUTUBE_STUDIO_PROFILE` before login, status, configuration or logout. Names start with a lowercase ASCII letter or digit and accept lowercase letters, digits, underscores and hyphens up to 48 characters. Each named profile gets separate credentials, upload records, report storage and an MCP server name. By default profiles share a media directory. Set `YOUTUBE_STUDIO_MEDIA_DIR` to a separate absolute directory for each if needed.

**macOS or Linux**

```sh
export YOUTUBE_STUDIO_PROFILE=studio
export YOUTUBE_STUDIO_MEDIA_DIR="$HOME/Videos/Studio"
mkdir -p "$YOUTUBE_STUDIO_MEDIA_DIR"
npm run auth -- "$HOME/Downloads/desktop-client.json" --access publish
node dist/youtube.cjs config
```

**Windows PowerShell**

```powershell
$env:YOUTUBE_STUDIO_PROFILE = "studio"
$env:YOUTUBE_STUDIO_MEDIA_DIR = "$HOME\Videos\Studio"
New-Item -ItemType Directory -Force -Path $env:YOUTUBE_STUDIO_MEDIA_DIR
npm run auth -- "$HOME\Downloads\desktop-client.json" --access publish
node dist/youtube.cjs config
```

Merge each generated entry into your [client configuration](../README.md#client-setup). Restart the client and verify the channel ID with `youtube_status` before each write. Generate the configuration again after moving the repository or changing the Node executable.

## Storage and headless hosts

| Platform | Default credential store | State directory |
| --- | --- | --- |
| macOS | Keychain | `~/Library/Application Support/YouTube Studio MCP` |
| Windows | Credential Manager | `%LOCALAPPDATA%\YouTube Studio MCP` |
| Linux | Secret Service in your desktop session | `$XDG_STATE_HOME/YouTube Studio MCP` or `~/.local/state/YouTube Studio MCP` |

Profiles live in `profile-<name>`. The server stores channel metadata locally and encrypts resumable upload records. Downloaded CSV reports in `reports/` contain readable channel data. On Linux, unlock your keyring and install `xdg-open` for browser launch and `zenity` for confirmation dialogs. macOS uses the system dialog and Windows uses Windows PowerShell with Windows Forms.

For SSH, containers or sessions without a working credential store, inject `YOUTUBE_STUDIO_KEY` from a secret manager **before the first login**. Use 32 random bytes encoded as 64 hexadecimal characters. Provide the same key to the login process, tests of that profile and the MCP server. The server uses this key to encrypt credential files with AES-256-GCM. It never switches to plaintext automatically. Keep the key separate from the state directory and client configuration. Changing storage backends does not migrate credentials.

Set `YOUTUBE_STUDIO_NO_BROWSER=1` to print the one-time authorization URL locally. The browser must reach the same host's loopback callback within three minutes. Keep the URL private. Actions that require confirmation fail if a desktop dialog is unavailable.

## Media

Place ordinary files directly inside the configured folder. Avoid subfolders, symlinks, hard links and network URLs. The server checks extensions and headers. YouTube validates the actual media and determines channel eligibility.

| Asset | Input |
| --- | --- |
| Video | MP4, MOV, M4V or WebM, up to 256 GiB |
| Video thumbnail | JPEG or PNG up to 50 MiB, 2 MiB for Movies. Wait for processing to finish on Shorts. |
| Playlist cover | Square JPEG or PNG up to 50 MiB. Supply `playlistId` for a new cover or `imageId` for a replacement. |
| Channel art | JPEG or PNG, up to 6 MiB for banners and 1 MiB for square watermarks |
| Caption | Timed SRT, VTT or SBV file up to 20 MiB. New tracks also accept inline text. |

## Common problems

- **Login expired.** Run `npm run auth` and restart the client. External apps in Testing can have [seven-day refresh tokens](https://developers.google.com/identity/protocols/oauth2#expiration).
- **Permissions differ.** Check the profile and consent selections. If Google retained a wider grant, [review or revoke it](https://myaccount.google.com/permissions) before authorizing again. Revocation can affect other profiles using the same Google project.
- **No tools or startup fails.** Run `npm ci --ignore-scripts` and `npm run build` on the target OS. Keep optional native dependencies installed. Check the generated paths, Node version and permissions. A manually started `serve` process waits on stdin until you stop it with Ctrl+C.
- **Upload timed out.** Increase the client's tool timeout. Repeat the exact request with the original file and profile. If the session has expired or you lost the key, check Studio for duplicates before starting with a new copy.
- **No CSV data.** Enable Reporting API. List `reporting.reportTypes.list` and `reporting.jobs.list` first. In full mode create a job only when requested. Use `reporting.jobs.reports.list` and pass the job and report IDs to `download_report` when data becomes available. [Google's reporting guide](https://developers.google.com/youtube/reporting/v1/reports) explains delivery and retention.
- **Live streaming disabled.** Check feature eligibility in YouTube Studio. The server can manage broadcasts and chat for channels with access. Use an encoder to send the video stream.

To disconnect, stop the client and remove its server entry. Run `node dist/youtube.cjs logout` for the intended profile. This removes the local OAuth login and upload encryption key. The Desktop client registration, downloaded CSVs and encrypted records remain. Revoke the grant at Google separately and remove unneeded local files.

[Back to the README](../README.md) · [API coverage](api.md) · [Security](../SECURITY.md)
