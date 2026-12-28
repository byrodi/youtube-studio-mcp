import test from "node:test";
import { spawn, execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
test(
  "legacy bundled stdio handshake, tools and disconnected operation",
  { timeout: 8000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "studio-mcp-"));
    const child = spawn(process.execPath, ["dist/youtube.cjs"], {
      env: {
        HOME: home,
        YOUTUBE_STUDIO_PROFILE: "default",
        USERPROFILE: home,
        LOCALAPPDATA: home,
        XDG_STATE_HOME: home,
        SystemRoot: process.env.SystemRoot,
      },
      stdio: ["pipe", "pipe", "inherit"],
    });
    t.after(async () => {
      child.kill();
      await rm(home, { recursive: true, force: true });
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    let id = 0;
    async function send(method, params, notify = false) {
      child.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: notify ? undefined : ++id,
          method,
          params,
        }) + "\n",
      );
      if (!notify) {
        const msg = JSON.parse((await lines.next()).value);
        return msg.result ?? { isError: !!msg.error };
      }
    }
    const init = await send("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    assert.doesNotMatch(
      init.instructions,
      /approval|ask once|full access mode/i,
    );
    await send("notifications/initialized", {}, true);
    const { tools } = await send("tools/list", {});
    assert.ok(
      tools.every(
        (t) => t.annotations?.readOnlyHint || t.name === "download_report",
      ),
    );
    assert.ok(tools.every((t) => t.name !== "delete_channel"));
    const call = (name, args = {}) =>
      send("tools/call", { name, arguments: args });
    assert.equal(
      JSON.parse((await call("youtube_status")).content[0].text).configured,
      false,
    );
    assert.ok((await call("get_my_channel")).isError);
    assert.ok(
      (await call("channel_operation", { operation: "channels.delete" }))
        .isError,
    );
    assert.ok(
      (
        await call("upload_video", {
          fileUrl: "https://example.org",
          title: "x",
          madeForKids: false,
        })
      ).isError,
    );
    child.stdin.end();
  },
);

test("client configuration uses absolute paths, unique names and omits secrets", () => {
  const secret = "ff".repeat(32);
  const config = (format) => {
    const value = execFileSync(
      process.execPath,
      ["dist/youtube.cjs", "config", format],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          YOUTUBE_STUDIO_KEY: secret,
          YOUTUBE_STUDIO_PROFILE: "sample",
          YOUTUBE_STUDIO_MEDIA_DIR: join(tmpdir(), "media files"),
        },
      },
    );
    assert.ok(!value.includes(secret));
    assert.doesNotMatch(
      value,
      /approval_mode|approval_policy|autoApprove|alwaysAllow/i,
    );
    return value;
  };
  const id = "youtube-studio-sample";
  const entry = JSON.parse(config("json")).mcpServers[id];
  assert.equal(entry.command, process.execPath);
  assert.deepEqual(entry.args, [
    join(process.cwd(), "dist", "youtube.cjs"),
    "serve",
  ]);
  assert.equal(entry.env.YOUTUBE_STUDIO_PROFILE, "sample");
  assert.deepEqual(JSON.parse(config("vscode")).servers[id], {
    type: "stdio",
    ...entry,
  });
  const codex = config("codex");
  assert.ok(codex.includes("[mcp_servers.youtube-studio-sample]"));
  assert.ok(codex.includes('env_vars = ["YOUTUBE_STUDIO_KEY"]'));
});
