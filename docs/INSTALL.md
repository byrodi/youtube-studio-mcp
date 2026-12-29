# Install youtube-studio-mcp

Give your assistant this repository and ask it to install the local MCP server for your client, verify the installation, then open the connection wizard. Only the Google Cloud and consent screens need your input. Keep the Desktop JSON and credentials out of chat.

## Instructions for the installer

Use the current user's local MCP client. Preserve unrelated settings, servers and credentials. Use the user's OS and CPU architecture, including Apple silicon on a translated terminal. The distribution includes its own Node.js runtime and native credential provider.

### 1. Get the correct package

Use a [GitHub release](https://github.com/byrodi/youtube-studio-mcp/releases) tagged v2 or newer. Download the matching archive and its sibling with the additional suffix `.sha256` from the **same release**. Skip source archives, draft releases and pre-releases unless the user selected one.

| System | x64 | ARM64 |
| --- | --- | --- |
| macOS | macos-x64.tar.gz | macos-arm64.tar.gz |
| Windows | windows-x64.zip | windows-arm64.zip |
| Linux with glibc | linux-x64.tar.gz | linux-arm64.tar.gz |

The filenames begin with youtube-studio-mcp-v followed by the release version and a hyphen. For example, `youtube-studio-mcp-v2.1.0-macos-arm64.tar.gz`.

Verify SHA-256 against the listed filename with `shasum -a 256` on macOS, `sha256sum` on Linux or `Get-FileHash -Algorithm SHA256` on Windows. Stop on a mismatch. A matching digest checks download integrity. It does not authenticate the publisher. Use only a trusted release and respect system security prompts.

Extract the entire archive under a permanent directory owned by the user. Keep bin, dist and node_modules together. Suggested locations include `~/Library/Application Support/youtube-studio-mcp/releases/VERSION` on macOS, `%LOCALAPPDATA%\youtube-studio-mcp\releases\VERSION` on Windows and `~/.local/opt/youtube-studio-mcp/VERSION` on Linux. Avoid temporary folders, the checkout and cloud-synced paths. Never replace a running installation in place.

### 2. Register a single local stdio server

Stdio is the default. For several sessions on one machine, you can instead [configure a shared local endpoint](setup.md#share-one-server-across-sessions) with the bundled runtime. Continue with step 3 after registering the endpoint.

ROOT below means the absolute extracted directory containing VERSION. NODE is `ROOT/bin/node` on macOS or Linux and `ROOT\bin\node.exe` on Windows. CLI is `ROOT/dist/youtube.cjs`. Use argument arrays so paths with spaces remain intact.

Run `NODE CLI --version` and `NODE CLI status`. The first run should show zero connections. If a catalog already exists, preserve it. Omit `YOUTUBE_STUDIO_PROFILE`, which explicitly opts into the legacy server.

| Client | Registration |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | Run `NODE CLI config codex` and merge the youtube-studio-mcp section into the user's Codex `config.toml`. Keep the long timeout for large uploads. Verify with `codex mcp get youtube-studio-mcp`. |
| [Claude Code](https://code.claude.com/docs/en/mcp) | Run `claude mcp add --transport stdio --scope user youtube-studio-mcp -- "NODE" "CLI" serve` with the actual absolute paths. Verify with `claude mcp get youtube-studio-mcp`. |
| Claude Desktop | Run `NODE CLI config`. Merge the returned `mcpServers` entry using Settings → Developer → Edit Config. Quit fully and reopen. |
| [Cursor](https://cursor.com/docs/context/mcp) | Merge `NODE CLI config` into the user's `~/.cursor/mcp.json` under `mcpServers`. |
| [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration) | For editor-managed MCP, merge `NODE CLI config vscode` into the user profile mcp.json under servers. For portable Copilot configuration use the `mcpServers` format. |
| Other stdio clients | Use the absolute NODE path as command, with the absolute CLI path and serve as two arguments. Keep stdin open. |

The generated configurations leave [tool calls](setup.md#tool-calls) under the client's existing settings. No additional permission rules are needed.

Use the output of the config command directly. A Desktop OAuth client belongs in the local wizard only. Keep credentials, upload URLs and sign-in links out of configuration and logs. Linux uses Secret Service for default credential storage and xdg-open for automatic browser launch. For the optional encrypted-file backend see [storage](setup.md#storage-and-headless-hosts).

### 3. Verify and hand off to the user

Reload MCP support or start a new conversation if needed. Confirm that `tools/list` includes `list_accounts`, `connect_account` and `execute_operation`. Call `youtube_status` and `list_accounts` without making any YouTube changes.

Call `connect_account` once. If the client hasn't reloaded, run `NODE CLI setup` locally and keep the process alive. The Connect launcher in the distribution also opens this wizard. The user completes Google Cloud setup, selects a Desktop JSON, signs in to Google, checks the channel ID and confirms. Never request login codes or file contents in chat. The setup server expires after 30 minutes. Start a new wizard if needed.

Verify the returned account and channel with `list_channels` and `youtube_status` using `verify=true`. A working stdio handshake alone says nothing about OAuth. Repeat `connect_channel` for each additional channel, including channels managed by the same email. There is no global active channel and no need for a server per account.

## Updates and rollback

Update on request. Check the installed version, verify the new release, extract into a new version directory, and test it before changing the server command and arguments. Keep the same data directory, user and credential backend. Reload the client and verify its channels. To roll back, restore the previous command and arguments and reload. Keep the previous directory until verification succeeds. Version 1 and personal plugins use separate storage and require no migration. Start fresh with version 2.

## From a trusted source checkout

Use this route if the requested v2 release has no assets yet or when developing. Use Node.js 24 or later with npm. From the repository root run

~~~sh
npm ci --ignore-scripts
npm run build
npm test
npm run smoke
npm run package
~~~

The last step builds a standalone archive for the host, verifies the pinned runtime and keyring package, and tests the extracted copy in a temporary directory. Install the archive as above. For development the local Node executable and absolute path to dist/youtube.cjs also work. The native dependency must match the host. Keep optional dependencies installed.

Maintainers can build all six packages with `npm run package -- --all` on a system with bsdtar and ZIP support. On Linux set BSDTAR to the executable name if needed. The manual packaging workflow runs the tests on each native architecture and uploads artifacts for review. Attach the archives and their checksums to a release only after approval.
