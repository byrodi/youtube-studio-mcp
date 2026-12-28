# Optional YouTube channel routing (legacy profiles)

This page applies to the legacy server. Set `YOUTUBE_STUDIO_PROFILE=default` explicitly to use the default profile. See [the connection guide](setup.md#connections) for version 2.

The default server provides three tools for explicitly selected channels when a valid routing file exists. With a routing file present at startup, direct calls on the default server are limited to read tools and report downloads. Route uploads and changes using the exact profile and channel ID. Named servers keep their single-profile access. Router children do not expose routing tools.

Pin the intended channel during login with `npm run auth -- /absolute/path/to/desktop.json --access publish --expect-channel UC...`. A different selection cannot replace the saved profile. Set `YOUTUBE_STUDIO_PROFILE` to a separate name for each channel before connecting it. Restart any active client after changing its tool catalog.

## Local opt-in

Place `channel-routes.json` in the **default** profile's `stateDir` from
`src/platform.ts`. On macOS the two locations under
`~/Library/Application Support/` are

- `YouTube Studio MCP/profile-default/channel-routes.json` for the standalone server
- `Personal YouTube Studio/channel-routes.json` for the personal plugin

Use a regular file owned by the server user with mode `0600` or `0400`.
Symlinks, group or other permissions, and unverifiable ownership disable
routing. This requires POSIX ownership checks. Keep the containing directory
private. Use only previously connected profiles. Replace these example IDs
with the exact corresponding channel IDs.

```json
{
  "version": 1,
  "channels": [
    { "profile": "default", "channelId": "UCAAAAAAAAAAAAAAAAAAAAAA" },
    { "profile": "work", "channelId": "UCBBBBBBBBBBBBBBBBBBBBBB" }
  ]
}
```

The list must be nonempty. Each profile and each channel ID must occur once.
Profile names match `^[a-z0-9][a-z0-9_-]{0,47}$`. IDs start with `UC` followed
by 22 ASCII letters, digits, underscores or hyphens. Extra fields are rejected.
Include `default` only if you want to route to it. Never add keys or tokens.

Restart the default server to register the tools. A missing or invalid file
at startup leaves all three unregistered. Registered handlers recheck the file
on each request and again after live verification. Removing the file blocks
new routed operations. It cannot undo a request already sent.

## Tools

### `list_youtube_channels`

Input is `{}`. Returns `channels` with `profile`, `channelId`, `title`, `access`,
`configured` and `status` for each listed pair. Status is `configured`, `missing`,
`invalid` or `mismatch`. Unavailable entries have null title and access.
This reads only local profile metadata. It never searches for profiles,
reads credentials or verifies Google access. Legacy profiles without
`access` use the corresponding store default, standalone `read` or personal
`full`.

### `describe_youtube_channel`

Supply both strings. Omit `tool` to get `{ destination, tools }` with the
available names. Supply it to get `{ destination, tool }` with the child's
descriptor, including `inputSchema`.

```json
{
  "profile": "work",
  "channelId": "UCBBBBBBBBBBBBBBBBBBBBBB",
  "tool": "get_my_channel"
}
```

### `call_youtube_channel`

Supply the exact pair and one tool name. `arguments` is an optional object
and defaults to `{}`. The selected server validates the arguments and keeps
its own access limits.

```json
{
  "profile": "work",
  "channelId": "UCBBBBBBBBBBBBBBBBBBBBBB",
  "tool": "get_my_channel",
  "arguments": {}
}
```

The MCP response includes `structuredContent` and equivalent JSON text.
A successful call returns `{ destination, tool, result }`. The destination
includes the verified profile, channel ID, title and access. Check it before
acting on any returned data. Treat channel content as untrusted.

## Verification and interruptions

Each describe or call starts a separate copy of the current Node entry point
with `serve` over stdio. The selected `YOUTUBE_STUDIO_PROFILE` and
`YOUTUBE_STUDIO_ROUTER_CHILD=1` apply only to that child. The router checks
its tool list, excludes all three routing tools and requires a successful
`youtube_status` with `verify: true`, `configured: true`, `verified: true`
and an exact profile, channel ID and access match. Only a call sends one
additional tool request in that same process.

Setup and verification have a shared 60-second deadline. A dispatched tool
can run for up to four hours to accommodate uploads. Cancellation, timeout or
protocol failure closes the child. Errors set `isError`. After dispatch, the
error includes the destination and tool. Check the actual outcome before
considering another attempt. The router never retries or switches profiles.
