# YouTube Studio MCP

Ask your AI assistant which videos bring in subscribers, upload a private cut for review or schedule a release. YouTube Studio MCP connects a local **stdio MCP client** to your channel on **macOS, Windows and Linux**.

![Which videos got the most views in the last 28 days? The get_top_videos sample returns Build a tiny synth with 18,420 views, Inside the studio with 12,760 and Make a drum loop with 8,310.](docs/images/studio.svg)

[Quick start](#quick-start) · [Connect a channel](#connect-a-channel) · [Client setup](#client-setup) · [Workflows](#workflows) · [API coverage](docs/api.md) · [Security](SECURITY.md)

## Quick start

Install Git and [Node.js 24 or later](https://nodejs.org/en/download) with npm. Try the sample channel without a Google account.

```sh
git clone https://github.com/byrodi/youtube-studio-mcp.git
cd youtube-studio-mcp
npm ci --ignore-scripts
npm run build
npm run demo
```

The [demo client](examples/channel.mjs) starts a local MCP server, calls `get_top_videos` over stdio and prints the three videos above. Only the Google responses are simulated. The process exits on its own.

To try the same question in your assistant, point a local MCP entry at `node` with the absolute path to `examples/channel.mjs` and `--serve` as arguments. This sample server offers one tool and never contacts YouTube.

## Connect a channel

Choose the smallest access level that fits your workflow. The server exposes tools based on the profile you authorize.

| Access | Tools | What the assistant can do |
| --- | ---: | --- |
| `read` · default | 15 | Inspect videos and playlists, query analytics and download available reports locally |
| `publish` | 17 | Also upload or schedule new videos and set video thumbnails |
| `full` | 38 | Also edit existing content, manage comments, captions, branding, playlists, live streams and report jobs, and request revenue and membership data |

**Full access includes video deletion.** The server has no operation to delete a channel. Selected destructive actions require a local dialog. Other writes, including public uploads and replies, can take effect immediately.

1. In your own [Google Cloud project](https://console.cloud.google.com/projectcreate), enable [YouTube Data API v3](https://console.cloud.google.com/apis/library/youtube.googleapis.com) and [YouTube Analytics API](https://console.cloud.google.com/apis/library/youtubeanalytics.googleapis.com). Enable [YouTube Reporting API](https://console.cloud.google.com/apis/library/youtubereporting.googleapis.com) for bulk CSV reports.
2. Configure [Google Auth Platform](https://console.cloud.google.com/auth/overview) with the [scopes for your access level](docs/setup.md#google-permissions). For personal testing, choose External, add your account as a test user and create a **Desktop app** OAuth client.
3. Save the downloaded JSON outside this repository. Replace the sample path below, authorize the intended channel in your browser and check its ID in the terminal.

```sh
npm run auth -- "/path/to/desktop-client.json" --access read
npm run status
```

To change permissions later, run `npm run auth -- --access publish` or `npm run auth -- --access full`. Restart your MCP client after each login. See [setup](docs/setup.md) for separate channels, headless hosts and expired grants.

## Client setup

Run one command in the project directory. Merge the output into your client's local configuration, keeping any existing server entries. These commands print absolute paths and profile settings. Credentials stay out of the generated text.

| Client | Generate configuration | Destination |
| --- | --- | --- |
| Codex | `node dist/youtube.cjs config codex` | `~/.codex/config.toml` |
| [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | `node dist/youtube.cjs config vscode` | User `mcp.json`, under `servers` |
| Claude Desktop, [Cursor](https://cursor.com/docs/context/mcp) and other `mcpServers` clients | `node dist/youtube.cjs config` | Client JSON, under `mcpServers` |

For other local clients, launch Node directly with the absolute path to `dist/youtube.cjs` followed by `serve`. The client owns the process and closes stdin to stop it. Give large uploads enough time to finish.

Open a new conversation and ask the assistant to **run `youtube_status` with `verify: true` and show the channel and access level**. This checks live permissions. The terminal status command reads the local profile.

## Workflows

| Ask your assistant | Useful tools |
| --- | --- |
| Which videos gained the most subscribers over the last 28 days? | `get_top_videos`, `get_video_performance` |
| Compare search and suggested traffic for those videos. | `get_traffic_sources`, `query_analytics_raw` |
| Draft replies to held comments and wait for my review. | `list_comment_threads`, `list_comment_replies` |
| Add French subtitles and translate the title without removing other languages. | `upload_caption`, `update_caption`, `set_localizations` |
| Set a square cover and mark the playlist as a podcast. | `set_playlist_image`, `update_playlist` |
| List upcoming broadcasts and check live chat. | `describe_operation`, `channel_operation` |
| Save the latest available daily activity report as CSV. | `channel_operation`, `download_report` |

### Upload a video

Use `publish` or `full`. Create the `inbox` directory shown by `npm run status` and put a regular video file directly inside it. The default is `~/Movies/YouTube` on macOS and `~/Videos/YouTube` on Windows and Linux.

> Upload synth.mp4 as “Build a tiny synth” to the verified channel. Keep it private. This video is not made for kids. Leave subscriber notifications off and give me the video ID.

This sends the file to YouTube. Choose the correct audience for your video. `upload_video` requires an explicit `madeForKids` value and defaults to private visibility with notifications off. To schedule a release, include a future `publishAt` timestamp with a time zone and use private visibility. Check processing with `get_video_details` and `includeProcessing: true`.

If the transfer stops, repeat the same request with the unchanged file. The server asks YouTube where to resume. After success, repeating the request returns the saved video ID. Run `npm run demo:resume` to test interruption and recovery with a temporary file and simulated responses.

## API coverage

[Explore the method table](docs/api.md) for YouTube Data v3, including Live Streaming, Analytics v2 and Reporting v1. The server maps **93 of 99 methods** in the checked catalogs. Six exclusions are documented there. Channel eligibility, [quotas](https://developers.google.com/youtube/data/determine_quota_cost) and Google permissions still apply. Some Studio features have no public creator API.

Use `describe_operation` to find the appropriate tool. For example, inspect `liveBroadcasts.list` before sending these arguments to `channel_operation`.

```json
{
  "operation": "liveBroadcasts.list",
  "query": { "part": "id,snippet,status", "broadcastStatus": "upcoming" }
}
```

## Development

Run `npm run build` and `npm test` for the local suite. Run `npm run api:check` to compare the bundled method table with Google's current Discovery documents. [Setup and troubleshooting](docs/setup.md) covers storage and platform requirements.

[Issues](https://github.com/byrodi/youtube-studio-mcp/issues) · [Report a vulnerability privately](SECURITY.md) · [MIT license](LICENSE)

Maintained by [byrodi](https://github.com/byrodi).
