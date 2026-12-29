import { checkShared } from "./smoke-shared.mjs";
// Exercise a fresh copy using only its runtime and files, outside this checkout.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import manifest from "../package.json" with { type: "json" };
const temp = await mkdtemp(join(tmpdir(), "studio package "));
const archive = process.argv[2];
const env = {
  ...process.env,
  YOUTUBE_STUDIO_KEY: randomBytes(32).toString("hex"),
  YOUTUBE_STUDIO_HOME: join(temp, "Empty connection store"),
};
for (const key of [
  "YOUTUBE_STUDIO_PROFILE",
  "NODE_PATH",
  "NODE_OPTIONS",
  "YOUTUBE_STUDIO_MEDIA_DIR",
  "NAPI_RS_NATIVE_LIBRARY_PATH",
])
  delete env[key];
const options = { cwd: temp, env, encoding: "utf8", timeout: 20000 };
let child;
try {
  if (archive) execFileSync("tar", ["-xf", resolve(archive), "-C", temp]);
  const root = archive ? join(temp, manifest.name) : process.cwd();
  const executable = archive
    ? join(root, "bin", process.platform === "win32" ? "node.exe" : "node")
    : process.execPath;
  const cli = join(root, "dist", "youtube.cjs");
  await checkShared(executable, root, manifest.version);
  const run = (...args) => execFileSync(executable, [cli, ...args], options);
  assert.equal(run("--version").trim(), manifest.version);
  assert.equal(JSON.parse(run("status")).configured, false);
  const entry = JSON.parse(run("config")).mcpServers[manifest.name];
  assert.deepEqual(entry.args, [cli, "serve"]);
  assert.ok(!JSON.stringify(entry).includes(env.YOUTUBE_STUDIO_KEY));
  for (const format of ["codex", "json", "vscode"]) {
    assert.doesNotMatch(
      run("config", format),
      /approval_mode|approval_policy|autoApprove|alwaysAllow/i,
    );
  }
  child = spawn(entry.command, entry.args, {
    ...options,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exit = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  let n = 0;
  async function send(method, params, notify = false) {
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: notify ? undefined : ++n,
        method,
        params,
      }) + "\n",
    );
    if (notify) return;
    const { value } = await lines.next();
    const m = JSON.parse(value);
    assert.equal(m.id, n);
    assert.ok(!m.error, m.error?.message);
    return m.result;
  }
  const init = await send("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "smoke-test", version: "1" },
  });
  assert.equal(init.serverInfo.version, manifest.version);
  assert.doesNotMatch(init.instructions, /approval|ask once|full access mode/i);
  const avatar = await readFile(join(root, "docs/images/avatar.svg"), "base64");
  assert.equal(
    init.serverInfo.icons?.[0]?.src,
    "data:image/svg+xml;base64," + avatar,
  );
  await send("notifications/initialized", {}, true);
  const { tools } = await send("tools/list", {});
  const names = new Set(tools.map((t) => t.name));
  assert.equal(names.size, tools.length);
  for (const name of [
    "delete_video",
    "execute_operation",
    "revoke_access",
    "remove_watermark",
  ]) {
    const tool = tools.find((t) => t.name === name);
    assert.equal(tool?.annotations?.readOnlyHint, false, name);
    assert.equal(tool?.annotations?.destructiveHint, true, name);
  }
  assert.equal(
    tools.find((t) => t.name === "get_video")?.annotations?.readOnlyHint,
    true,
  );
  assert(!names.has("delete_channel") && !names.has("switch_channel"));
  for (const name of [
    "list_accounts",
    "connect_channel",
    "query_analytics",
    "update_video",
    "upload_video",
    "list_videos",
    "list_posts",
    "execute_operation",
  ])
    assert(names.has(name), name);
  const call = (name, args = {}) =>
    send("tools/call", { name, arguments: args });
  const parse = async (name, args) =>
    JSON.parse((await call(name, args)).content[0].text);
  const operations = await parse("list_operations");
  assert.equal(operations.length, 98);
  assert(operations.every((o) => names.has(o.tool)));
  assert.equal(
    (await parse("describe_operation", { operation: "videos.update" })).tool,
    "update_video",
  );
  assert.deepEqual(await parse("list_accounts"), []);
  assert.equal((await parse("youtube_status")).configured, false);
  assert.match(
    (await call("get_channel")).content[0].text,
    /No channels connected/,
  );
  assert(
    (await call("execute_operation", { operation: "channels.delete" })).isError,
  );
  child.stdin.end();
  assert.equal((await exit)[0], 0);
  console.log(
    manifest.name,
    manifest.version,
    process.platform,
    process.arch,
    tools.length,
    "tools,",
    operations.length,
    "operations, empty setup OK",
  );
} finally {
  if (child && child.exitCode === null) child.kill();
  await rm(temp, { recursive: true, force: true });
}
