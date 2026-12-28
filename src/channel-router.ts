import { spawn } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import {
  LATEST_PROTOCOL_VERSION,
  type CallToolResult,
  type McpServer,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { profileName, stateDir } from "./platform.ts";
import { toolError, toolJson } from "./lib/errors.ts";

const list = "list_youtube_channels";
const describe = "describe_youtube_channel";
const call = "call_youtube_channel";
const reserved = new Set([list, describe, call]);
const target = z.strictObject({
  profile: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/),
  channelId: z.string().regex(/^UC[\w-]{22}$/),
});
type Target = z.infer<typeof target>;
const routes = z.strictObject({
  version: z.literal(1),
  channels: z.array(target).min(1),
});
const toolName = z.string().regex(/^[a-zA-Z0-9_.-]{1,128}$/);
const inspectInput = target.extend({ tool: toolName.optional() });
const callInput = target.extend({
  tool: toolName,
  arguments: z.record(z.string(), z.unknown()).default({}),
});

// The standalone store uses sibling profiles. The personal store keeps
// named profiles under the default directory and predates access modes.
const standalone = basename(stateDir) === "profile-default";
const localProfile = z.object({
  id: z.uuid(),
  channelId: target.shape.channelId,
  title: z.string(),
  access: z
    .enum(["read", "publish", "full"])
    .default(standalone ? "read" : "full"),
});

function readLocal(dir: string, name: string, privateFile = false) {
  const file = join(dir, name);
  if (!lstatSync(dir).isDirectory()) throw new Error();
  const before = lstatSync(file);
  if (!before.isFile()) throw new Error();
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = fstatSync(fd);
    if (
      !st.isFile() ||
      st.dev !== before.dev ||
      st.ino !== before.ino ||
      st.size > 1024 * 1024 ||
      (privateFile &&
        (st.uid !== process.getuid?.() || (st.mode & 0o077) !== 0))
    )
      throw new Error();
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function allowlist() {
  if (
    profileName !== "default" ||
    process.env.YOUTUBE_STUDIO_ROUTER_CHILD !== undefined
  )
    return;
  try {
    const text = readLocal(stateDir, "channel-routes.json", true);
    const { channels } = routes.parse(JSON.parse(text));
    // JSON.parse collapses duplicate keys. No valid key or value in this
    // schema can contain a colon, so each colon must introduce one field.
    if (text.split(":").length - 1 !== 2 + 2 * channels.length) return;
    if (
      new Set(channels.map((c) => c.profile)).size !== channels.length ||
      new Set(channels.map((c) => c.channelId)).size !== channels.length
    )
      return;
    return channels;
  } catch {
    return;
  }
}

function local(route: Target) {
  const dir =
    route.profile === "default"
      ? stateDir
      : join(
          standalone ? dirname(stateDir) : stateDir,
          "profile-" + route.profile,
        );
  const unavailable = {
    ...route,
    configured: false,
    title: null,
    access: null,
  };
  try {
    const { title, channelId, access } = localProfile.parse(
      JSON.parse(readLocal(dir, "profile.json")),
    );
    if (channelId !== route.channelId)
      return { ...unavailable, status: "mismatch" };
    return { ...route, configured: true, title, access, status: "configured" };
  } catch (e) {
    return {
      ...unavailable,
      status:
        (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "invalid",
    };
  }
}

function selected(input: Target) {
  const route = allowlist()?.find(
    (c) => c.profile === input.profile && c.channelId === input.channelId,
  );
  if (!route) throw new Error();
  const channel = local(route);
  if (!channel.configured || !channel.access) throw new Error();
  return channel;
}

type Fields = Record<string, unknown>;
type Request = (
  method: string,
  params: Fields,
  operation?: boolean,
) => Promise<Fields>;

// A single sequential MCP exchange. Only the final operation can use the
// extended upload deadline. Neither protocol errors nor lost replies retry.
async function withChild<T>(
  profile: string,
  signal: AbortSignal,
  run: (request: Request) => Promise<T>,
) {
  signal.throwIfAborted();
  const entry = process.argv[1];
  if (!entry) throw new Error();
  const child = spawn(process.execPath, [entry, "serve"], {
    stdio: ["pipe", "pipe", "ignore"],
    shell: false,
    windowsHide: true,
    env: {
      ...process.env,
      YOUTUBE_STUDIO_PROFILE: profile,
      YOUTUBE_STUDIO_ROUTER_CHILD: "1",
    },
  });
  let id = 0;
  let pending:
    | { resolve: (value: Fields) => void; reject: (err: Error) => void }
    | undefined;
  let stopped = false;
  function stop() {
    stopped = true;
    pending?.reject(new Error());
    pending = undefined;
  }
  child.on("error", stop);
  child.on("close", stop);
  signal.addEventListener("abort", stop, { once: true });
  child.stdin.on("error", stop);
  child.stdout.on("error", stop).on("end", stop).on("close", stop);
  // Reject malformed lines immediately, even during long uploads. The SDK's
  // server-side reader silently skips non-JSON lines on stdin.
  let buffer = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    if (stopped) return;
    try {
      buffer += chunk;
      if (buffer.length > 10 * 1024 * 1024) return stop();
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const message = JSON.parse(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        if (message.jsonrpc !== "2.0") return stop();
        if (typeof message.method === "string" && !("id" in message)) continue;
        if (
          !pending ||
          message.id !== id ||
          "error" in message ||
          "method" in message ||
          !message.result ||
          typeof message.result !== "object" ||
          Array.isArray(message.result)
        )
          return stop();
        pending.resolve(message.result);
        pending = undefined;
      }
    } catch {
      stop();
    }
  });
  function send(message: Fields) {
    if (stopped || signal.aborted) throw new Error();
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  }
  let timer = setTimeout(stop, 60_000);
  const request: Request = (method, params, operation) =>
    new Promise((resolve, reject) => {
      if (stopped || signal.aborted || pending) throw new Error();
      if (operation) {
        clearTimeout(timer);
        timer = setTimeout(stop, 14_400_000);
      }
      pending = { resolve, reject };
      send({ id: ++id, method, params });
    });
  try {
    const init = await request("initialize", {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      clientInfo: { name: "youtube-studio-router", version: "1.0.0" },
      capabilities: {},
    });
    if (init.protocolVersion !== LATEST_PROTOCOL_VERSION) throw new Error();
    send({ method: "notifications/initialized" });
    return await run(request);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
    stop();
    child.stdin.destroy();
    child.stdout.destroy();
    if (child.exitCode === null && child.signalCode === null)
      child.kill("SIGKILL");
  }
}

const object = z.record(z.string(), z.unknown());
const page = z.object({
  tools: z.array(
    z.object({
      name: toolName,
      title: z.string().optional(),
      description: z.string().optional(),
      inputSchema: object,
      outputSchema: object.optional(),
      annotations: object.optional(),
    }),
  ),
  nextCursor: z.string().min(1).optional(),
});

async function catalog(request: Request) {
  const tools = new Map<string, z.infer<typeof page>["tools"][number]>();
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const result = page.parse(
      await request("tools/list", cursor ? { cursor } : {}),
    );
    for (const tool of result.tools) {
      if (reserved.has(tool.name)) continue;
      if (tools.has(tool.name)) throw new Error();
      tools.set(tool.name, tool);
    }
    cursor = result.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error();
    if (cursor) seen.add(cursor);
  } while (cursor);
  if (!tools.has("youtube_status")) throw new Error();
  return tools;
}

// Studio returns one JSON or plain text block. Preserve native structured
// results when supplied, but never relay protocol metadata or error payloads.
function payload(reply: Fields) {
  if (reply.isError !== undefined && reply.isError !== false) throw new Error();
  if (reply.structuredContent !== undefined)
    return object.parse(reply.structuredContent);
  const [{ text }] = z
    .tuple([z.object({ type: z.literal("text"), text: z.string() })])
    .parse(reply.content);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function output(value: Fields, isError = false): CallToolResult {
  return { ...toolJson(value), structuredContent: value, isError };
}

async function route(
  input: z.infer<typeof inspectInput>,
  signal: AbortSignal,
  args?: Fields,
): Promise<CallToolResult> {
  let dispatched: Fields | undefined;
  try {
    if (input.tool && reserved.has(input.tool)) throw new Error();
    const channel = selected(input);
    return await withChild(channel.profile, signal, async (request) => {
      const tools = await catalog(request);
      if (input.tool && !tools.has(input.tool)) throw new Error();
      const status = object.parse(
        payload(
          await request("tools/call", {
            name: "youtube_status",
            arguments: { verify: true },
          }),
        ),
      );
      if (
        status.configured !== true ||
        status.verified !== true ||
        status.profile !== channel.profile ||
        status.channelId !== channel.channelId ||
        status.access !== channel.access ||
        selected(input).access !== channel.access
      )
        throw new Error();

      const destination = { ...channel, verified: true };
      if (args === undefined)
        return output(
          input.tool
            ? { destination, tool: tools.get(input.tool) }
            : { destination, tools: [...tools.keys()] },
        );

      signal.throwIfAborted();
      dispatched = { destination, tool: input.tool };
      const reply = await request(
        "tools/call",
        {
          name: input.tool,
          arguments: args,
        },
        true,
      );
      return output({ ...dispatched, result: payload(reply) });
    });
  } catch {
    if (dispatched)
      return output(
        {
          ...dispatched,
          error:
            "Channel operation failed or was interrupted. Check the outcome before retrying.",
        },
        true,
      );
    return toolError(
      "Channel, tool or live verification unavailable. No operation sent.",
    );
  }
}

export function registerChannelRouter(server: McpServer) {
  if (!allowlist()) return;
  server.registerTool(
    list,
    {
      description:
        "List allowed YouTube channels and local configuration only. No live verification.",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const channels = allowlist();
      return channels
        ? output({ channels: channels.map(local) })
        : toolError("Channel routing disabled.");
    },
  );
  server.registerTool(
    describe,
    {
      description:
        "Verify the exact profile and channel live. List tools or inspect one tool's schema.",
      inputSchema: inspectInput,
      annotations: { readOnlyHint: true },
    },
    async (input, ctx) => route(input, ctx.mcpReq.signal),
  );
  server.registerTool(
    call,
    {
      description:
        "Verify the exact profile and channel live, then call one listed tool. The router sends each call once.",
      inputSchema: callInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    async (input, ctx) => route(input, ctx.mcpReq.signal, input.arguments),
  );
}
