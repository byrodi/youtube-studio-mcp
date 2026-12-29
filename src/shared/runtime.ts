import {
  type Transferable,
  MessageChannel,
  type MessagePort,
  Worker,
} from "node:worker_threads";
import { transferableAbortSignal } from "node:util";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { KeepAlive } from "../studio/server.ts";
import type { Dispatch } from "./http.ts";

// Clients with no socket supervisor need a listener between calls. Keep the
// tool runtime in one worker thread so idle expiry can release its whole heap.
export function portableRuntime(keepAlive: KeepAlive) {
  let worker: Worker | undefined;
  function start() {
    const next = new Worker(__filename);
    let release: (() => void) | undefined;
    next.once("online", () => console.error("Studio worker online."));
    next.on("message", (busy: boolean) => {
      if (busy) {
        keepAlive(
          new Promise<void>((resolve) => {
            release = resolve;
          }),
        );
      } else {
        release?.();
        release = undefined;
      }
    });
    next.on("error", () => {
      /* An interrupted exchange fails through its port. */
    });
    next.on("exit", () => {
      release?.();
      if (worker === next) worker = undefined;
      console.error("Studio worker stopped.");
    });
    return next;
  }

  const dispatch: Dispatch = async (request, body) => {
    const { port1, port2 } = new MessageChannel();
    const signal = transferableAbortSignal(request.signal);
    const headers = Object.fromEntries(request.headers);
    worker ??= start();
    return new Promise<Response>((resolve, reject) => {
      port1.once("close", () => reject(Error("Studio worker closed.")));
      port1.once("message", (reply) => {
        port1.close();
        if (!reply) return reject(Error("Studio request failed."));
        resolve(
          new Response(reply.body, {
            status: reply.status,
            headers: reply.headers,
          }),
        );
      });
      worker!.postMessage(
        { url: request.url, headers, body, signal, port: port2 },
        [port2, signal],
      );
    });
  };
  return {
    dispatch,
    unload() {
      const current = worker;
      worker = undefined;
      if (current) void current.terminate();
    },
  };
}

type Exchange = {
  port: MessagePort;
  url: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  body: unknown;
};

export async function serveWorker(parent: MessagePort) {
  const { studioServer } = await import("../studio/server.ts");
  let active = 0;
  function done() {
    if (--active === 0) parent.postMessage(false);
  }
  const handler = createMcpHandler(() =>
    studioServer((work) => {
      if (++active === 1) parent.postMessage(true);
      void work.then(done, done);
    }),
  );
  parent.on(
    "message",
    async ({ port, url, headers, signal, body }: Exchange) => {
      try {
        const request = new Request(url, { method: "POST", headers, signal });
        const result = await handler.fetch(request, { parsedBody: body });
        port.postMessage(
          {
            status: result.status,
            headers: Object.fromEntries(result.headers),
            body: result.body,
          },
          result.body ? [result.body as unknown as Transferable] : [],
        );
      } catch {
        port.postMessage(null);
      } finally {
        port.close();
      }
    },
  );
}
