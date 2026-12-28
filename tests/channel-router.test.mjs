import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

const list = "list_youtube_channels";
const describe = "describe_youtube_channel";
const call = "call_youtube_channel";
const home = { profile: "default", channelId: "UC" + "A".repeat(22) };
const work = { profile: "work", channelId: "UC" + "B".repeat(22) };
const input = { ...work, tool: "get_my_channel", arguments: { id: "123" } };
const json = (value) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
let serial = 0;

// Substitute only this import's dependencies. No changes to the host's
// filesystem, environment, subprocess functions or credential store.
async function fixture({
  personal = false,
  profile = "default",
  child = false,
} = {}) {
  const stateDir = personal
    ? "/fixture/personal"
    : "/fixture/standalone/profile-default";
  const config = join(stateDir, "channel-routes.json");
  const named = join(
    personal ? stateDir : "/fixture/standalone",
    "profile-work",
    "profile.json",
  );
  const files = new Map();
  const stat = {
    mode: 0o600,
    uid: 42,
    size: 100,
    ino: 1,
    dev: 2,
    isFile: () => true,
  };
  const env = { YOUTUBE_STUDIO_PROFILE: profile };
  if (child) env.YOUTUBE_STUDIO_ROUTER_CHILD = "1";
  const f = {
    env,
    files,
    config,
    named,
    stat,
    opened: [],
    spawned: [],
    requests: [],
    tools: new Map(),
    status: {
      ...work,
      configured: true,
      verified: true,
      access: "publish",
      inbox: "SECRET",
    },
    names: ["youtube_status", "get_my_channel", list, describe, call],
    result: json({ views: 10 }),
    setRoutes(channels = [home, work]) {
      files.set(config, JSON.stringify({ version: 1, channels }));
    },
    setProfile(target, access) {
      files.set(
        target === work ? named : join(stateDir, "profile.json"),
        JSON.stringify({
          id: "71fa058c-5f74-494d-81ab-33f48e78febb",
          channelId: target.channelId,
          title: target.profile + " title",
          access,
          refresh: "SECRET",
        }),
      );
    },
    register() {
      f.registerChannelRouter({
        registerTool(name, { inputSchema }, handler) {
          f.tools.set(name, (args, signal = new AbortController().signal) =>
            handler(inputSchema.parse(args), { mcpReq: { signal } }),
          );
        },
      });
      return f;
    },
    invoke(name, args, signal) {
      return f.tools.get(name)(args, signal);
    },
    calls() {
      return f.requests
        .filter((r) => r.method === "tools/call")
        .map((r) => r.params);
    },
  };
  f.setRoutes();
  f.setProfile(home);
  f.setProfile(work, "publish");

  const mock = {
    profileName: profile,
    stateDir,
    process: {
      env,
      argv: ["node", "/mock studio/main.cjs"],
      execPath: "/mock node",
      getuid: () => 42,
    },
    constants: { O_RDONLY: 0, O_NOFOLLOW: 1, O_NONBLOCK: 2 },
    lstatSync(path) {
      if (path === stateDir || path === join(named, ".."))
        return { isDirectory: () => true };
      if (!files.has(path))
        throw Object.assign(new Error("SECRET"), { code: "ENOENT" });
      return path === config ? stat : { ...stat, isFile: () => true };
    },
    openSync(path, flags) {
      assert.equal(flags, 3);
      f.opened.push(path);
      return path;
    },
    fstatSync(path) {
      return path === config ? { ...stat, ...f.afterOpen } : stat;
    },
    readFileSync(path) {
      return files.get(path);
    },
    closeSync() {},
    spawn(exe, args, options) {
      const proc = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        exitCode: null,
        signalCode: null,
        kill(signal) {
          this.signalCode = signal;
        },
      });
      f.spawned.push({ exe, args, options, proc });
      if (f.spawnError) throw new Error("SECRET");
      if (f.serve) {
        f.serve(proc);
        return proc;
      }
      proc.stdin.on("data", (chunk) => {
        const req = JSON.parse(chunk.toString());
        f.requests.push(req);
        if (!("id" in req)) return;
        queueMicrotask(() => {
          if (f.intercept?.(req, proc)) return;
          let result;
          if (req.method === "initialize") {
            result = {
              protocolVersion: req.params.protocolVersion,
              capabilities: { tools: {} },
            };
          } else if (req.method === "tools/list") {
            const names =
              f.paginate && !req.params.cursor
                ? ["youtube_status"]
                : f.names.filter((n) => !f.paginate || n !== "youtube_status");
            result = {
              tools: names.map((name) => ({
                name,
                description: "Test",
                inputSchema: { type: "object" },
              })),
            };
            if (f.paginate && !req.params.cursor) result.nextCursor = "next";
          } else if (req.method === "tools/call") {
            result =
              req.params.name === "youtube_status" ? json(f.status) : f.result;
          } else assert.fail("Unexpected method");
          const line =
            JSON.stringify({ jsonrpc: "2.0", id: req.id, result }) + "\n";
          proc.stdout.write(line.slice(0, 7));
          proc.stdout.write(line.slice(7));
        });
      });
      return proc;
    },
  };
  const key = "studioMock" + ++serial;
  const url = new URL("../src/channel-router.ts?" + key, import.meta.url).href;
  const source = `const mock = globalThis.${key};
    export default mock.process;
    export const { profileName, stateDir, spawn, constants, lstatSync, openSync,
      fstatSync, readFileSync, closeSync } = mock;`;
  const replacements = new Set([
    "./platform.ts",
    "node:child_process",
    "node:fs",
    "node:process",
  ]);
  const intercepted = new Set();
  globalThis[key] = mock;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL !== url || !replacements.has(specifier))
        return next(specifier, context);
      intercepted.add(specifier);
      return {
        shortCircuit: true,
        url: "data:text/javascript," + encodeURIComponent(source),
      };
    },
  });
  try {
    f.registerChannelRouter = (await import(url)).registerChannelRouter;
    assert.deepEqual(intercepted, replacements);
  } finally {
    hooks.deregister();
    delete globalThis[key];
  }
  return f;
}

function failed(result) {
  assert.equal(result.isError, true);
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
}

test("no tools or file access in child and named servers", async () => {
  for (const options of [{ child: true }, { profile: "work" }]) {
    const f = (await fixture(options)).register();
    assert.equal(f.tools.size, 0);
    assert.deepEqual(f.opened, []);
  }
});

test("missing, unsafe, ambiguous, malformed or non-strict allowlist disables registration", async () => {
  const f = await fixture();
  f.files.delete(f.config);
  assert.equal(f.register().tools.size, 0);
  for (const config of [
    "{",
    "null",
    '{"version":1,"channels":[]}',
    `{"version":2,"version":1,"channels":[${JSON.stringify(work)}]}`,
    JSON.stringify({ version: 2, channels: [work] }),
    JSON.stringify({ version: 1, channels: [work], extra: 1 }),
  ]) {
    f.files.set(f.config, config);
    assert.equal(f.register().tools.size, 0);
  }
  for (const routes of [
    [work, work],
    [work, { ...home, profile: "work" }],
    [home, { ...work, channelId: home.channelId }],
    [{ ...work, profile: "../bad" }],
    [{ ...work, channelId: "UCshort" }],
    [{ ...work, access: "full" }],
  ]) {
    f.setRoutes(routes);
    assert.equal(f.register().tools.size, 0);
  }
  f.setRoutes();
  for (const stat of [
    { uid: 43 },
    { mode: 0o640 },
    { ino: 3 },
    { isFile: () => false },
  ]) {
    f.afterOpen = stat;
    assert.equal(f.register().tools.size, 0);
  }
  f.afterOpen = {};
  f.stat.isFile = () => false;
  const opens = f.opened.length;
  assert.equal(f.register().tools.size, 0);
  assert.equal(f.opened.length, opens);
});

test("list uses only allowed metadata and both stores' legacy modes", async () => {
  for (const personal of [false, true]) {
    const f = (await fixture({ personal })).register();
    assert.deepEqual([...f.tools.keys()], [list, describe, call]);
    const result = await f.invoke(list, {});
    assert.doesNotMatch(JSON.stringify(result), /SECRET|71fa058c/);
    assert.deepEqual(result.structuredContent.channels, [
      {
        ...home,
        title: "default title",
        access: personal ? "full" : "read",
        configured: true,
        status: "configured",
      },
      {
        ...work,
        title: "work title",
        access: "publish",
        configured: true,
        status: "configured",
      },
    ]);
    f.setRoutes([work]);
    f.files.delete(f.named);
    assert.equal(
      (await f.invoke(list, {})).structuredContent.channels[0].status,
      "missing",
    );
    f.files.set(f.named, "{}");
    assert.equal(
      (await f.invoke(list, {})).structuredContent.channels[0].status,
      "invalid",
    );
    f.setProfile(work, "read");
    f.files.set(
      f.named,
      f.files.get(f.named).replace(work.channelId, home.channelId),
    );
    const mismatch = (await f.invoke(list, {})).structuredContent.channels[0];
    assert.equal(mismatch.status, "mismatch");
    assert.equal(mismatch.title, null);
    failed(await f.invoke(call, input));
    assert.equal(f.spawned.length, 0);
  }
});

test("strict pair, no recursion, no fallback on removal or corruption", async () => {
  const f = (await fixture()).register();
  for (const name of [describe, call]) {
    assert.throws(() =>
      f.invoke(name, { profile: work.profile, tool: input.tool }),
    );
    assert.throws(() =>
      f.invoke(name, { channelId: work.channelId, tool: input.tool }),
    );
    failed(
      await f.invoke(name, {
        ...work,
        channelId: home.channelId,
        tool: input.tool,
      }),
    );
    for (const tool of [list, describe, call])
      failed(await f.invoke(name, { ...work, tool }));
  }
  f.files.delete(f.config);
  failed(await f.invoke(list, {}));
  failed(await f.invoke(call, input));
  f.files.set(f.config, "{");
  failed(await f.invoke(describe, work));
  assert.equal(f.spawned.length, 0);
});

test("describe checks live, follows pagination and returns only real child tools", async () => {
  const f = (await fixture()).register();
  f.paginate = true;
  const result = await f.invoke(describe, work);
  assert.deepEqual(result.structuredContent.tools, [
    "youtube_status",
    input.tool,
  ]);
  assert.doesNotMatch(JSON.stringify(result), /SECRET/);
  assert.deepEqual(f.calls(), [
    { name: "youtube_status", arguments: { verify: true } },
  ]);
  const schema = await f.invoke(describe, { ...work, tool: input.tool });
  assert.deepEqual(schema.structuredContent.tool.inputSchema, {
    type: "object",
  });
  failed(await f.invoke(call, { ...input, tool: "unavailable" }));
  assert.equal(f.calls().length, 2);
});

test("same child verifies then dispatches exactly once, including explicit default", async () => {
  for (const target of [work, home]) {
    const f = (await fixture()).register();
    const before = { ...f.env };
    Object.assign(f.status, target, {
      access: target === home ? "read" : "publish",
    });
    const result = await f.invoke(call, { ...input, ...target });
    assert.equal(result.isError, false);
    assert.deepEqual(result.structuredContent.result, { views: 10 });
    assert.equal(
      result.structuredContent.destination.channelId,
      target.channelId,
    );
    assert.equal(result.structuredContent.destination.verified, true);
    assert.equal(f.spawned.length, 1);
    const [{ exe, args, options, proc }] = f.spawned;
    assert.equal(exe, "/mock node");
    assert.deepEqual(args, ["/mock studio/main.cjs", "serve"]);
    assert.equal(options.shell, false);
    assert.deepEqual(options.stdio, ["pipe", "pipe", "ignore"]);
    assert.deepEqual(options.env, {
      YOUTUBE_STUDIO_PROFILE: target.profile,
      YOUTUBE_STUDIO_ROUTER_CHILD: "1",
    });
    assert.deepEqual(f.env, before);
    assert.ok(proc.signalCode);
    assert.deepEqual(
      f.requests.map((r) => r.method),
      [
        "initialize",
        "notifications/initialized",
        "tools/list",
        "tools/call",
        "tools/call",
      ],
    );
    assert.deepEqual(f.calls(), [
      { name: "youtube_status", arguments: { verify: true } },
      { name: input.tool, arguments: input.arguments },
    ]);
  }
});

test("verification must match all fields, including configured mode, and remain allowed", async () => {
  for (const bad of [
    { configured: false },
    { verified: "true" },
    { verified: false },
    { profile: "default" },
    { channelId: home.channelId },
    { access: "full" },
    { access: undefined },
  ]) {
    const f = (await fixture()).register();
    Object.assign(f.status, bad);
    failed(await f.invoke(call, input));
    assert.equal(f.calls().length, 1);
  }
  for (const revoke of [
    (f) => f.setRoutes([home]),
    (f) => f.setProfile(work, "full"),
  ]) {
    const f = (await fixture()).register();
    f.intercept = (req) => {
      if (req.params.name === "youtube_status") revoke(f);
    };
    failed(await f.invoke(call, input));
    assert.equal(f.calls().length, 1);
  }
});

test("child errors, broken frames and lost responses cannot trigger retries or leak raw errors", async () => {
  for (const fail of [
    (proc) => proc.emit("error", new Error("SECRET")),
    (proc) => proc.stdout.end(),
    (proc) => proc.stdout.write("SECRET\n"),
    (proc) => proc.stdout.write('{"jsonrpc":"2.0","id":999,"result":{}}\n'),
    (proc) => proc.stdin.emit("error", new Error("SECRET")),
  ]) {
    const f = (await fixture()).register();
    f.intercept = (req, proc) => {
      if (req.params.name !== input.tool) return;
      fail(proc);
      return true;
    };
    const result = await f.invoke(call, input);
    failed(result);
    assert.equal(result.structuredContent.destination.profile, work.profile);
    assert.equal(f.spawned.length, 1);
    assert.equal(f.calls().length, 2);
    assert.ok(f.spawned[0].proc.signalCode);
  }
  const f = (await fixture()).register();
  f.result = { ...json("SECRET"), isError: true };
  failed(await f.invoke(call, input));
  f.spawnError = true;
  failed(await f.invoke(call, input));
  assert.equal(f.spawned.length, 2);
});

test("cancellation and both deadlines close the pipe and stop the child", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const stage of ["before", "abort", "verify", "operation"]) {
    const f = (await fixture()).register();
    const controller = new AbortController();
    if (stage === "before") controller.abort();
    f.intercept = (req) =>
      req.params.name ===
      (stage === "operation" ? input.tool : "youtube_status");
    const result = f.invoke(call, input, controller.signal);
    await new Promise((resolve) => setImmediate(resolve));
    if (stage === "abort") controller.abort();
    if (stage === "verify") t.mock.timers.tick(60_000);
    if (stage === "operation") t.mock.timers.tick(14_400_000);
    failed(await result);
    if (stage === "before") assert.equal(f.spawned.length, 0);
    else {
      assert.ok(f.spawned[0].proc.signalCode);
      assert.ok(f.spawned[0].proc.stdin.destroyed);
      assert.equal(f.calls().length, stage === "operation" ? 2 : 1);
    }
  }
});

test("in-memory SDK peer receives default arguments and returns a structured result", async () => {
  const { McpServer } = await import("@modelcontextprotocol/server");
  const { StdioServerTransport } =
    await import("@modelcontextprotocol/server/stdio");
  const { z } = await import("zod");
  const f = (await fixture()).register();
  const server = new McpServer({ name: "fixture", version: "1.0.0" });
  const calls = [];
  server.registerTool(
    "youtube_status",
    { inputSchema: z.strictObject({ verify: z.literal(true) }) },
    async (args) => {
      calls.push(args);
      return json(f.status);
    },
  );
  server.registerTool(
    input.tool,
    { inputSchema: z.strictObject({}) },
    async (args) => {
      calls.push(args);
      return { content: [], structuredContent: { views: 12 } };
    },
  );
  let connected;
  f.serve = (proc) => {
    connected = server.connect(
      new StdioServerTransport(proc.stdin, proc.stdout),
    );
  };
  try {
    const result = await f.invoke(call, { ...work, tool: input.tool });
    await connected;
    assert.deepEqual(calls, [{ verify: true }, {}]);
    assert.deepEqual(result.structuredContent.result, { views: 12 });
  } finally {
    await server.close();
  }
});
