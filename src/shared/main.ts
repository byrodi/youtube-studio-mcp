import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  fstatSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { isMainThread, parentPort } from "node:worker_threads";
import { studioRoot, windows } from "../platform.ts";
import { sharedServer, type Catalog } from "./http.ts";
import { portableRuntime, serveWorker } from "./runtime.ts";

declare const STUDIO_CATALOG: Catalog;
const dir = join(studioRoot, "shared-http");
const settings = join(dir, "endpoint.json");

function check(path: string, directory = false) {
  const stat = lstatSync(path);
  if (
    !(directory ? stat.isDirectory() : stat.isFile()) ||
    (!windows && (stat.uid !== process.getuid?.() || stat.mode & 0o077))
  )
    throw Error("Use a private, user-owned settings directory and files.");
}

async function setup() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  check(dir, true);
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  if (!address || typeof address === "string")
    throw Error("No local TCP port.");
  const { port } = address;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  const secret = randomBytes(32).toString("hex");
  const url = "http://127.0.0.1:" + port + "/mcp";
  const config = {
    mcpServers: {
      "youtube-studio-mcp": {
        type: "http",
        url,
        http_headers: { "X-Studio-Key": secret },
        tool_timeout_sec: 14400,
      },
    },
  };
  writeFileSync(settings, JSON.stringify(config, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log("Created private MCP configuration at", settings);
  console.log("Local endpoint", url);
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (!action || args.length || action === "--help") {
    console.log("youtube-shared.cjs init | listen | systemd");
    return;
  }
  if (process.env.YOUTUBE_STUDIO_PROFILE !== undefined)
    throw Error("Shared serving requires a v2 installation.");
  if (action === "init") return setup();
  const supervised = action === "systemd";
  const portable = action === "listen";
  let secret: string, idleMs: number | undefined, url: string;
  if (supervised || portable) {
    check(dir, true);
    check(settings);
    const entry = JSON.parse(readFileSync(settings, "utf8")).mcpServers[
      "youtube-studio-mcp"
    ];
    secret = entry.http_headers["X-Studio-Key"];
    url = entry.url;
    if (process.env.YOUTUBE_STUDIO_IDLE_MS)
      idleMs = Number(process.env.YOUTUBE_STUDIO_IDLE_MS);
  } else {
    // Older launchd installations pass the private settings path as argv[2].
    if (process.platform !== "darwin" || !fstatSync(0).isSocket())
      throw Error("Expected init, listen or systemd.");
    check(action);
    ({ secret, idleMs, url } = JSON.parse(readFileSync(action, "utf8")));
  }
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/mcp$/.test(url))
    throw Error("Expected a loopback endpoint.");
  const port = Number(new URL(url).port);
  const server = sharedServer({
    secret,
    idleMs,
    catalog: STUDIO_CATALOG,
    portable: portable ? portableRuntime : undefined,
  });
  server.prependOnceListener("listening", () => {
    const address = server.address();
    if (
      !address ||
      typeof address === "string" ||
      address.address !== "127.0.0.1" ||
      address.port !== port
    )
      throw Error("Unexpected listening socket.");
  });
  if (portable) {
    server.listen({ host: "127.0.0.1", port, exclusive: true });
    await once(server, "listening");
    console.log("Listening on", url);
    return;
  }
  if (
    supervised &&
    (process.platform !== "linux" ||
      process.env.LISTEN_PID !== String(process.pid) ||
      process.env.LISTEN_FDS !== "1")
  )
    throw Error("Expected a systemd socket.");
  server.listen({ fd: supervised ? 3 : 0 });
}
(isMainThread ? main() : serveWorker(parentPort!)).catch((error) => {
  console.error(
    error?.code === "EEXIST"
      ? "Private configuration already exists."
      : error?.code === "EADDRINUSE"
        ? "Loopback port is in use. Check for an existing listener."
        : error?.code === "ENOENT"
          ? "Run init before listening."
          : "Cannot start the shared server. Check the settings and launch mode.",
  );
  process.exitCode = 1;
});
