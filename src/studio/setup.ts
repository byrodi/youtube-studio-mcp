import { createServer, type IncomingMessage } from "node:http";
import { execFile } from "node:child_process";
import { z } from "zod";
import { modes, type Access } from "../auth/store.ts";
import { windows, mac } from "../platform.ts";
import {
  application,
  display,
  email,
  parseDesktop,
  registry,
  saveGrant,
  type Grant,
  type Desktop,
  type Connection,
} from "./accounts.ts";
import { begin, nonce } from "./google.ts";
import { html } from "./view.ts";

type Intent = { account?: string; access?: Access; expected?: Grant };
type Pending = {
  channel: Omit<Connection, "subject" | "account">;
  refresh: string;
};
const form = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("client"), json: z.string().max(24576) }),
  z.strictObject({ action: z.literal("reset") }),
  z.strictObject({
    action: z.literal("signin"),
    access: modes,
    memberships: z.boolean(),
  }),
  z.strictObject({ action: z.literal("identity") }),
  z.strictObject({ action: z.literal("confirm") }),
]);
async function readForm(req: IncomingMessage) {
  let body = "";
  for await (const part of req.setEncoding("utf8")) {
    body += part;
    if (body.length > 32000)
      throw Error("Choose a Desktop client JSON smaller than 24 KB.");
  }
  try {
    return form.parse(JSON.parse(body));
  } catch {
    throw Error("Invalid setup input. Select a Desktop client JSON.");
  }
}
function safe(error: unknown) {
  if (
    error instanceof Error &&
    error.constructor === Error &&
    !error.message.includes("http") &&
    !/(secret|token[:=]|ya29|1\/\/|client_id|code[=:])/i.test(error.message)
  )
    return error.message.slice(0, 320);
  return "Could not finish this step. Check your connection, Google permissions and system credential store.";
}
export async function setup(
  options: Intent = {},
  start = begin,
  ttl = 30 * 60_000,
) {
  const key = nonce();
  let origin = "",
    app: Desktop | undefined = application(),
    locked = !!app;
  let consent: Awaited<ReturnType<typeof begin>> | undefined;
  let pending: Pending | undefined,
    identity: { account: string; subject: string } | undefined;
  let access = options.access ?? options.expected?.access ?? "read",
    memberships = options.expected?.memberships ?? false;
  let error = "",
    busy = false,
    finished = false;
  const expected = options.expected;
  const account = email.optional().parse(options.account ?? expected?.account);
  function stage() {
    return !app
      ? "client"
      : pending
        ? identity
          ? "confirm"
          : "identity"
        : "signin";
  }
  const server = createServer(
    { requestTimeout: 12000, headersTimeout: 8000 },
    async (req, res) => {
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(value));
      };
      const fail = (status = 403) =>
        send(status, { error: "Invalid or expired setup request." });
      res.setHeader("Cache-Control", "no-store");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      if ("http://" + req.headers.host !== origin || finished) return fail();
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(html);
      }
      if (req.method === "GET" && req.url?.startsWith("/?")) {
        const q = new URL(req.url, origin).searchParams;
        if (
          busy ||
          !consent ||
          q.getAll("state").length !== 1 ||
          q.get("state") !== consent.state
        )
          return fail();
        busy = true;
        const active = consent;
        consent = undefined;
        try {
          if (q.has("error"))
            throw Error(
              "Access was declined. Your saved connections are unchanged.",
            );
          if (q.getAll("code").length !== 1 || !q.get("code"))
            throw Error("No authorization code was received.");
          const result = await active.finish(q.get("code")!);
          if (result.identity && account && result.identity.account !== account)
            throw Error(
              "Different Google account selected. Choose the requested account.",
            );
          if (result.channel && result.refresh) {
            if (expected && expected.channelId !== result.channel.channelId)
              throw Error(
                "Different channel selected. The existing connection has not changed.",
              );
            pending = { channel: result.channel, refresh: result.refresh };
          }
          identity = result.identity;
        } catch (e) {
          error = safe(e);
        } finally {
          busy = false;
        }
        res.writeHead(303, { Location: origin + "/#" + key });
        return res.end();
      }
      if (
        req.method !== "POST" ||
        req.url !== "/setup" ||
        req.headers.origin !== origin ||
        req.headers["x-setup-key"] !== key ||
        req.headers["content-type"] !== "application/json"
      )
        return fail();
      if (busy) return fail(409);
      busy = true;
      try {
        const data = await readForm(req);
        if (data.action === "client") {
          if (locked) throw Error("A Desktop client is already registered.");
          app = parseDesktop(data.json);
          pending = identity = consent = undefined;
        }
        if (data.action === "reset") {
          pending = identity = consent = undefined;
          error = "";
          if (!locked && !app) access = "read";
        }
        if (data.action === "signin" || data.action === "identity") {
          const identityOnly = data.action === "identity";
          if (!app || identityOnly !== !!pending || (identityOnly && identity))
            throw Error("Reload the setup page and continue.");
          if (data.action === "signin") {
            access = data.access;
            memberships = access === "full" && data.memberships;
          }
          consent = await start(app, origin + "/", {
            access,
            memberships,
            identityOnly,
          });
          return send(200, { location: consent.location });
        }
        if (data.action === "confirm") {
          if (!app || !pending || !identity || finished || consent)
            throw Error("Sign in first.");
          const connected = saveGrant(
            app,
            { ...identity, ...pending.channel },
            pending.refresh,
            expected?.id,
          );
          finished = true;
          pending = identity = app = consent = undefined;
          send(200, { stage: "done", channel: display(connected) });
          setTimeout(close, 750).unref();
          return;
        }
        const existing =
          pending &&
          identity &&
          registry().channels.some(
            (g) =>
              g.channelId === pending?.channel.channelId &&
              g.account === identity?.account,
          );
        send(200, {
          stage: stage(),
          access,
          memberships,
          projectId: app?.projectId,
          locked,
          account,
          expected: expected?.channelId,
          channel: pending?.channel,
          identity: identity?.account,
          duplicate: !!existing && !expected,
          error,
        });
        error = "";
      } catch (e) {
        send(400, { error: safe(e) });
      } finally {
        busy = false;
      }
    },
  );
  const done = new Promise<void>((resolve) =>
    server.once("close", () => resolve()),
  );
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => ok());
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("Cannot start local sign-in.");
  origin = "http://127.0.0.1:" + address.port;
  const timer = setTimeout(close, ttl);
  function close() {
    clearTimeout(timer);
    finished = true;
    app = consent = identity = pending = undefined;
    server.close();
    server.closeAllConnections();
  }
  return { url: origin + "/#" + key, close, done };
}

export async function launch(url: string) {
  const bin = mac ? "/usr/bin/open" : windows ? "rundll32.exe" : "xdg-open";
  return new Promise<boolean>((resolve) => {
    execFile(
      bin,
      windows ? ["url.dll,FileProtocolHandler", url] : [url],
      { windowsHide: true, timeout: 12000 },
      (err) => resolve(!err),
    ).unref();
  });
}
