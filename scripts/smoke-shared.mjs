import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export async function checkShared(executable, root, expected) {
  const temp = await mkdtemp(join(tmpdir(), "studio shared "));
  const env = {
    ...process.env,
    YOUTUBE_STUDIO_HOME: temp,
    YOUTUBE_STUDIO_IDLE_MS: "700",
    YOUTUBE_STUDIO_KEY: randomBytes(32).toString("hex"),
  };
  for (const k of [
    "YOUTUBE_STUDIO_PROFILE",
    "NODE_PATH",
    "NODE_OPTIONS",
    "NAPI_RS_NATIVE_LIBRARY_PATH",
  ])
    delete env[k];
  const entry = join(root, "dist/youtube-shared.cjs");
  const options = { env, cwd: temp, windowsHide: true };
  let child;
  try {
    execFileSync(executable, [entry, "init"], { ...options, timeout: 15000 });
    const file = join(temp, "shared-http", "endpoint.json");
    const config = JSON.parse(await readFile(file, "utf8")).mcpServers[
      "youtube-studio-mcp"
    ];
    assert.match(config.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    let starts = 0,
      stops = 0;
    child = spawn(executable, [entry, "listen"], {
      ...options,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stderr.setEncoding("utf8");
    let events = "";
    child.stderr.on("data", (chunk) => {
      events += chunk;
      starts = events.split("Studio worker online.").length - 1;
      stops = events.split("Studio worker stopped.").length - 1;
    });
    async function waitFor(check) {
      for (let i = 0; i < 180; i++) {
        if (check()) return;
        if (child.exitCode !== null) throw Error("Listener exited.");
        await sleep(50);
      }
      throw Error("Listener timeout.");
    }
    let ready = false;
    child.stdout.on("data", () => {
      ready = true;
    });
    await waitFor(() => ready);
    async function rpc(method, params = {}) {
      const response = await fetch(config.url, {
        method: "POST",
        headers: {
          ...config.http_headers,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({ method, params, jsonrpc: "2.0", id: 1 }),
        signal: AbortSignal.timeout(15000),
      });
      assert.equal(response.status, 200);
      const text = await response.text();
      const line = text.split("\n").findLast((l) => l.startsWith("data: "));
      const value = JSON.parse(line ? line.slice(6) : text);
      assert.equal(value.id, 1);
      assert(value.result && !value.result.isError);
      return value.result;
    }
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "shared-test", version: "1" },
    });
    assert.equal(init.serverInfo.version, expected);
    assert.equal((await rpc("tools/list")).tools.length, 111);
    assert.equal(starts, 0);
    const describe = async (operation) =>
      JSON.parse(
        (
          await rpc("tools/call", {
            name: "describe_operation",
            arguments: { operation },
          })
        ).content[0].text,
      ).tool;
    const results = await Promise.all(
      ["videos.update", "channels.list", "videos.insert"].map(describe),
    );
    assert.deepEqual(results, ["update_video", "get_channel", "upload_video"]);
    assert.equal(starts, 1);
    await waitFor(() => stops === 1);
    assert.equal(await describe("channels.list"), "get_channel");
    assert.equal(starts, 2);
    console.log(
      "Shared server",
      expected,
      process.platform,
      process.arch,
      "catalog, concurrent calls, idle and wake OK",
    );
  } finally {
    if (child && child.exitCode === null && child.pid) {
      const closed = once(child, "exit");
      child.kill();
      await closed;
    }
    await rm(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const root = resolve(process.argv[2] ?? ".");
  const version = (
    await readFile(join(root, "VERSION"), "utf8").catch(
      async () =>
        JSON.parse(await readFile(join(root, "package.json"), "utf8")).version,
    )
  ).trim();
  await checkShared(process.execPath, root, version);
}
