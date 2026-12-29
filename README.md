# <img src="docs/images/avatar.svg" width="40" height="40" align="absmiddle" alt=""> youtube-studio-mcp

Manage YouTube channels from a local MCP client on macOS, Windows or Linux. Connect several Google accounts to one server, ask for a channel by handle or ID, and make independent requests in parallel.

![Which videos got the most views in the last 28 days? In the sample channel, Build a tiny synth has 18,420 views, Inside the studio has 12,760 and Make a drum loop has 8,310.](docs/images/studio.svg)

[Install with your assistant](docs/INSTALL.md) · [API coverage](docs/api.md) · [Setup and troubleshooting](docs/setup.md) · [Security](SECURITY.md)

Use [one shared server](docs/setup.md#share-one-server-across-sessions) across sessions on Windows, macOS and Linux. It loads Studio on the first tool call and releases the runtime after five idle minutes.

## Connect your first channel

Ask your assistant to connect a YouTube channel. The local wizard walks you through creating your own Google Cloud project, enabling the APIs and choosing a Desktop app JSON file. If you already have that file, choose it directly. Keep credentials out of chat.

Choose the permissions, sign in with Google and check the email and channel before confirming. Reuse this Desktop app for every additional channel. Add each channel through Google consent, even when two channels share an email. The wizard closes after authorization.

| Access | What it allows |
| --- | --- |
| `read` | Read channel data, videos and playlists, query Analytics and download available reports. |
| `publish` | Also upload or schedule new videos and set thumbnails. |
| `full` | Also change existing content, manage comments, captions, posts, playlists, branding, broadcasts and report jobs, and request revenue data. Membership access is optional. |

The server uses your [client's existing settings](docs/setup.md#tool-calls). It has no confirmation step for tool calls. With a `full` channel grant, deleting a video can take effect immediately. There is no channel deletion operation.

## Choose a channel in each request

- “Show my connected channels grouped by Google account.”
- “Compare views for @north and @south in the last 28 days. Use separate queries.”
- “On @north, rename video abc12345678 to Spring Session. Keep the description and tags.”
- “Show the held comments on @south. Draft replies here for me to review.”

`list_accounts` groups connections by email. `list_channels` returns IDs, handles, titles and access levels. Use the `channel` argument with a channel ID, @handle, channel URL or unique title. With exactly one connection, omit it. Specify `account` as well if a channel is connected under two emails. There is no global selection. Use one call per destination.

## Tools

The [method table](docs/api.md) lists 98 API operations across Data v3, Live Streaming, Analytics v2 and Reporting v1, including five [Posts pilot methods](https://developers.google.com/youtube/data/reference/rest/v3/posts/list). Google project approval, channel eligibility and [quotas](https://developers.google.com/youtube/data/determine_quota_cost) still apply. Website-only Studio features and partner delegation are outside the creator API surface here.

Use `list_operations` to discover methods, `describe_operation` for the parameters and `execute_operation` for a direct call. Named tools take the same query parameters at the top level. Both paths check the same permissions and verify the live channel.

For example, call `query_analytics` with

```json
{
  "channel": "@north",
  "startDate": "2026-03-01",
  "endDate": "2026-03-31",
  "metrics": "views,estimatedMinutesWatched",
  "dimensions": "video",
  "sort": "-views",
  "maxResults": 10
}
```

To change only a title, call `update_video` with

```json
{
  "channel": "@north",
  "resource": { "id": "abc12345678", "snippet": { "title": "Spring Session" } }
}
```

The equivalent `execute_operation` input adds `"operation": "videos.update"`. Put URL parameters in `query`. The server reads existing writable fields before a partial update to avoid clearing unrelated metadata.

`upload_video` takes a local `filePath`, `title` and an explicit `madeForKids` boolean. Defaults are private visibility and no subscriber notifications. For scheduling, set a future `publishAt` timestamp with a time zone and use private visibility. Retry an interrupted transfer with the same file and arguments. Completed transfers return the saved receipt. A new copy of the file can start a new upload.

[Issues](https://github.com/byrodi/youtube-studio-mcp/issues) · [Report a vulnerability privately](SECURITY.md) · [MIT license](LICENSE)

Maintained by [byrodi](https://github.com/byrodi).
