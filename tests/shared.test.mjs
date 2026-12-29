import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/server";
import { studioCatalog } from "../scripts/shared-catalog.mjs";
import { sharedServer } from "../src/shared/http.ts";

const catalog = JSON.parse(JSON.stringify(await studioCatalog()));
const secret = randomBytes(32).toString("hex");
const initialize = {
  protocolVersion: "2025-11-25",
  clientInfo: { name: "shared-test", version: "1" },
  capabilities: {},
};
async function start(t, options) {
  const server = sharedServer({ secret, catalog, ...options });
  t.after(() => {
    if (server.listening) server.close();
    server.closeAllConnections();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/mcp";
  const closed = once(server, "close");
  function post(message, overrides = {}, signal) {
    return fetch(url, {
      method: "POST",
      signal,
      body: JSON.stringify(message),
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "x-studio-key": secret,
        ...overrides,
      },
    });
  }
  async function rpc(method, params = {}) {
    // Independent clients are free to reuse the same request ID.
    const response = await post({ jsonrpc: "2.0", id: 1, method, params });
    assert.equal(response.status, 200);
    const text = await response.text();
    const data = text.split("\n").findLast((line) => line.startsWith("data: "));
    const message = JSON.parse(data ? data.slice(6) : text);
    assert.equal(message.id, 1);
    assert.equal(message.error, undefined);
    return message.result;
  }
  return { server, post, rpc, closed, url };
}

test(
  "discovery is independent of the Studio runtime and shuts down promptly",
  { timeout: 5000 },
  async (t) => {
    let loads = 0;
    const { rpc, closed, post } = await start(t, {
      discoveryMs: 200,
      load: () => {
        loads++;
        throw Error("Unexpected worker startup");
      },
    });
    const result = await rpc("initialize", initialize);
    assert.deepEqual(result.serverInfo, catalog.identity.serverInfo);
    assert.deepEqual(result.capabilities, catalog.identity.capabilities);
    assert.equal(
      (await post({ jsonrpc: "2.0", method: "notifications/initialized" }))
        .status,
      202,
    );
    assert.deepEqual((await rpc("tools/list")).tools, catalog.listing.tools);
    assert.deepEqual(await rpc("ping"), {});
    await closed;
    assert.equal(loads, 0);
  },
);

test("reject unauthorized, browser and oversized requests before running tools", async (t) => {
  let loads = 0;
  const { post, url } = await start(t, {
    load: () => {
      loads++;
      throw Error("Unexpected call");
    },
  });
  const call = {
    jsonrpc: "2.0",
    method: "tools/call",
    id: 1,
    params: { name: "list_operations" },
  };
  for (const headers of [
    { "x-studio-key": "" },
    { "x-studio-key": "a".repeat(64) },
    { origin: "http://localhost" },
  ]) {
    assert.equal((await post(call, headers)).status, 403);
  }
  for (const [headers, expected] of [
    [{ "Content-Length": 4 * 1024 * 1024 + 1 }, 413],
    [{ Host: "example.com" }, 403],
  ]) {
    const req = request(url, {
      method: "POST",
      headers: { "x-studio-key": secret, ...headers },
    });
    req.flushHeaders();
    const [res] = await once(req, "response");
    assert.equal(res.statusCode, expected);
    res.resume();
    req.end();
  }
  assert.equal(loads, 0);
  assert.throws(() => sharedServer({ secret: "", catalog }));
  assert.throws(() => sharedServer({ secret, catalog, idleMs: 0 }));
});

test(
  "independent concurrent calls and absolute media paths",
  { timeout: 10000 },
  async (t) => {
    const { rpc, closed } = await start(t, { idleMs: 150 });
    const ops = [
      "videos.update",
      "channels.list",
      "playlists.insert",
      "videos.insert",
    ];
    const results = await Promise.all(
      ops.map((operation) =>
        rpc("tools/call", {
          name: "describe_operation",
          arguments: { operation },
        }),
      ),
    );
    assert.deepEqual(
      results.map((r) => JSON.parse(r.content[0].text).tool),
      ["update_video", "get_channel", "create_playlist", "upload_video"],
    );
    const relative = await rpc("tools/call", {
      name: "upload_video",
      arguments: {
        title: "test",
        madeForKids: false,
        filePath: "relative.mp4",
      },
    });
    assert.equal(relative.isError, true);
    assert.match(relative.content[0].text, /absolute filePath/);
    await closed;
  },
);

test(
  "a transfer and then a pending login protect the worker beyond idle",
  { timeout: 5000 },
  async (t) => {
    const login = Promise.withResolvers();
    const transfer = Promise.withResolvers();
    const started = Promise.withResolvers();
    const { server, rpc, closed } = await start(t, {
      idleMs: 75,
      load: async (hold) => {
        const mcp = new McpServer({ name: "fake", version: "1" });
        mcp.registerTool("slow", { description: "wait" }, async () => {
          started.resolve();
          await transfer.promise;
          hold(login.promise);
          return { content: [] };
        });
        return mcp;
      },
    });
    const result = rpc("tools/call", { name: "slow", arguments: {} });
    await started.promise;
    await sleep(175);
    assert(server.listening);
    transfer.resolve();
    await result;
    await sleep(175);
    assert(server.listening);
    login.resolve();
    await closed;
  },
);

test(
  "aborting one call only cancels that exchange",
  { timeout: 5000 },
  async (t) => {
    const started = Promise.withResolvers();
    const stopped = Promise.withResolvers();
    const { post, rpc, closed } = await start(t, {
      idleMs: 120,
      load: async () => {
        const mcp = new McpServer({ name: "test", version: "1" });
        mcp.registerTool(
          "wait_for_abort",
          { description: "wait" },
          async (ctx) => {
            started.resolve();
            await once(ctx.mcpReq.signal, "abort");
            stopped.resolve();
            return { content: [] };
          },
        );
        mcp.registerTool("quick", { description: "return" }, async () => ({
          content: [],
        }));
        return mcp;
      },
    });
    const control = new AbortController();
    const pending = post(
      {
        jsonrpc: "2.0",
        method: "tools/call",
        id: 1,
        params: { name: "wait_for_abort", arguments: {} },
      },
      {},
      control.signal,
    )
      .then((res) => res.text())
      .catch((err) => err.name);
    await started.promise;
    const other = rpc("tools/call", { name: "quick", arguments: {} });
    control.abort();
    await Promise.all([pending, stopped.promise]);
    assert.deepEqual((await other).content, []);
    await closed;
  },
);
