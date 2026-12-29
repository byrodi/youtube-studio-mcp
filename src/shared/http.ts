import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  createMcpHandler,
  readRequestBody,
  Server,
  type InitializeResult,
  type ListToolsResult,
  type McpServer,
} from "@modelcontextprotocol/server";
import type { KeepAlive } from "../studio/server.ts";

export type Catalog = {
  identity: InitializeResult;
  listing: ListToolsResult;
};

export type Dispatch = (request: Request, body: unknown) => Promise<Response>;

type Options = {
  portable?: (keepAlive: KeepAlive) => {
    dispatch: Dispatch;
    unload: () => void;
  };
  secret: string;
  catalog: Catalog;
  idleMs?: number;
  discoveryMs?: number;
  load?: (keepAlive: KeepAlive) => Promise<McpServer>;
};

// A cold launch can serve the complete catalog without initializing Studio,
// its credential backend, or any of the YouTube clients.
async function loadStudio(keepAlive: KeepAlive) {
  const { studioServer } = await import("../studio/server.ts");
  return studioServer(keepAlive);
}

export function sharedServer({
  secret,
  catalog,
  portable,
  idleMs = 300_000,
  discoveryMs = 1_000,
  load = loadStudio,
}: Options) {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw Error("Invalid local MCP key.");
  for (const ms of [idleMs, discoveryMs])
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2_147_483_647)
      throw Error("Invalid idle timeout.");

  const key = Buffer.from(secret);
  const discovery = createMcpHandler(() => {
    const { serverInfo, capabilities, instructions } = catalog.identity;
    const server = new Server(serverInfo, {
      capabilities,
      instructions: instructions + " Supply absolute paths for local media.",
    });
    server.setRequestHandler("tools/list", () => catalog.listing);
    return server;
  });
  // Each HTTP exchange gets independent protocol state, including request
  // IDs and cancellation. The runtime and loaded modules stay in one PID.
  const runtime = portable?.(keepAlive);
  const calls = createMcpHandler(() => load(keepAlive));
  let timer: NodeJS.Timeout;
  let active = 0;
  let deadline = 0;
  function schedule() {
    if (active || !listener.listening || (runtime && !deadline)) return;
    const delay = deadline ? Math.max(0, deadline - Date.now()) : discoveryMs;
    timer = setTimeout(() => {
      if (!runtime) return listener.close();
      deadline = 0;
      runtime.unload();
    }, delay);
  }
  function acquire() {
    clearTimeout(timer);
    active++;
  }
  function release(used: boolean) {
    active--;
    if (used) deadline = Date.now() + idleMs;
    schedule();
  }
  function keepAlive(work: Promise<unknown>) {
    acquire();
    const done = () => release(true);
    void work.then(done, done);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader("Connection", "close");
    res.setHeader("Cache-Control", "no-store");
    const host = "127.0.0.1:" + req.socket.localPort;
    const supplied = Buffer.from(req.headers["x-studio-key"]?.toString() ?? "");
    if (
      req.socket.remoteAddress !== "127.0.0.1" ||
      req.headers.host !== host ||
      req.headers.origin !== undefined ||
      supplied.length !== key.length ||
      !timingSafeEqual(supplied, key)
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.url !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405, { Allow: "POST" }).end();
      return;
    }

    acquire();
    let used = false;
    const controller = new AbortController();
    res.once("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    try {
      const headers = new Headers();
      for (const [name, values] of Object.entries(req.headersDistinct)) {
        if (name === "x-studio-key") continue;
        for (const v of values ?? []) headers.append(name, v);
      }
      const init = {
        method: "POST",
        headers,
        body: Readable.toWeb(req) as ReadableStream<Uint8Array>,
        duplex: "half" as const,
        signal: controller.signal,
      };
      const request = new Request("http://" + host + req.url, init);
      const body = await readRequestBody(request);
      if (body.tooLarge) {
        res.writeHead(413).end();
        return;
      }
      let parsedBody;
      try {
        parsedBody = JSON.parse(body.text);
      } catch {
        res.writeHead(400).end();
        return;
      }
      if (
        !parsedBody ||
        typeof parsedBody !== "object" ||
        Array.isArray(parsedBody)
      ) {
        res.writeHead(400).end();
        return;
      }
      used = parsedBody.method === "tools/call";
      const result =
        used && runtime
          ? await runtime.dispatch(request, parsedBody)
          : await (used ? calls : discovery).fetch(request, { parsedBody });
      res.writeHead(result.status, Object.fromEntries(result.headers));
      if (result.body) await pipeline(result.body, res);
      else res.end();
    } finally {
      release(used);
    }
  }

  const listener = createServer(
    {
      requestTimeout: 15_000,
      headersTimeout: 10_000,
      connectionsCheckingInterval: 1000,
    },
    (req, res) => {
      void handle(req, res).catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
        else res.destroy();
      });
    },
  );
  listener.once("listening", schedule);
  listener.once("close", () => {
    clearTimeout(timer);
    runtime?.unload();
    void discovery.close();
    void calls.close();
  });
  return listener;
}
