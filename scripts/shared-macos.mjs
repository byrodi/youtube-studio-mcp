// Install the optional, per-user socket-activated endpoint for a local checkout.
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin")
  throw Error("This installer requires macOS.");
const root = fileURLToPath(new URL("../", import.meta.url));
const name = "youtube-studio-mcp";
const label = "com.byrodi." + name;
const domain = "gui/" + process.getuid();
const library = join(homedir(), "Library");
const agents = join(library, "LaunchAgents");
const storage = join(library, "Application Support", name, "shared");
const plist = join(agents, label + ".plist");
const settings = join(storage, "launchd.json");
const bundle = join(root, "dist/youtube-shared.cjs");
const [action, ...paths] = process.argv.slice(2);
const json = (obj) => JSON.stringify(obj, null, 2) + "\n";
const read = (file) => readFileSync(file, "utf8");
const create = (file, data) =>
  writeFileSync(file, data, { mode: 0o600, flag: "wx" });
function replace(file, data) {
  const temp = file + "." + randomUUID();
  create(temp, data);
  renameSync(temp, file);
}
function service(command, ...args) {
  return execFileSync("/bin/launchctl", [command, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}
function assertPrivate(file) {
  const stat = lstatSync(file);
  if (stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error("Check owner and private permissions for " + file);
}
function entry(file) {
  const original = read(file);
  const config = JSON.parse(original);
  const server = config.mcpServers?.[name];
  if (
    !lstatSync(file).isFile() ||
    !server ||
    server.args?.length !== 2 ||
    server.args[1] !== "serve" ||
    realpathSync(server.args[0]) !==
      realpathSync(join(root, "dist/youtube.cjs")) ||
    realpathSync(server.command) !== realpathSync(process.execPath) ||
    Object.keys(server).some(
      (k) => !["args", "command", "tool_timeout_sec"].includes(k),
    )
  )
    throw Error(
      "Expected a plain Studio stdio entry for this checkout in " + file,
    );
  return { file, original };
}
async function install() {
  if (existsSync(plist) || existsSync(settings))
    throw Error("Shared installation exists. Use status or remove first.");
  if (!existsSync(bundle)) throw Error("Run npm run build first.");
  if (
    [
      "YOUTUBE_STUDIO_KEY",
      "YOUTUBE_STUDIO_PROFILE",
      "YOUTUBE_STUDIO_HOME",
    ].some((k) => process.env[k] !== undefined)
  )
    throw Error(
      "The shared service requires the default Studio store and OS keychain.",
    );
  const originals = [...new Set(paths.map((p) => resolve(p)))].map(entry);
  const command = JSON.parse(originals[0].original).mcpServers[name].command;
  mkdirSync(agents, { recursive: true, mode: 0o700 });
  mkdirSync(storage, { recursive: true, mode: 0o700 });
  assertPrivate(storage);
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  const secret = randomBytes(32).toString("hex");
  const url = "http://127.0.0.1:" + port + "/mcp";
  const xml = execFileSync(
    "/usr/bin/plutil",
    ["-convert", "xml1", "-o", "-", "--", "-"],
    {
      input: JSON.stringify({
        Label: label,
        ProgramArguments: [command, bundle, settings],
        Sockets: {
          Listeners: {
            SockFamily: "IPv4",
            SockNodeName: "127.0.0.1",
            SockServiceName: String(port),
            SockType: "stream",
          },
        },
        inetdCompatibility: { Wait: true },
        ThrottleInterval: 1,
      }),
    },
  );
  const changed = [];
  create(settings, json({ secret, idleMs: 300000, url, originals }));
  let written = false,
    loaded = false;
  try {
    create(plist, xml);
    written = true;
    service("bootstrap", domain, plist);
    loaded = true;
    const headers = { "X-Studio-Key": secret };
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok || !(await response.text()).includes('"list_accounts"'))
      throw Error("MCP discovery failed.");
    for (const { file, original } of originals) {
      if (read(file) !== original)
        throw Error("Plugin changed during installation.");
      const config = JSON.parse(original);
      const timeout = config.mcpServers[name].tool_timeout_sec;
      config.mcpServers[name] = {
        type: "http",
        url,
        http_headers: headers,
        tool_timeout_sec: timeout,
      };
      replace(file, json(config));
      changed.push({ file, original });
    }
    console.log("Installed", label, url);
  } catch (error) {
    for (const { file, original } of changed) replace(file, original);
    if (loaded) service("bootout", domain + "/" + label);
    if (written) unlinkSync(plist);
    unlinkSync(settings);
    throw error;
  }
}
function remove() {
  assertPrivate(settings);
  const { originals, url, secret } = JSON.parse(read(settings));
  const restore = originals.filter(({ file, original }) => {
    if (!existsSync(file) || read(file) === original) return false;
    const current = JSON.parse(read(file));
    const endpoint = current.mcpServers?.[name];
    if (
      endpoint?.url !== url ||
      endpoint?.http_headers?.["X-Studio-Key"] !== secret
    )
      throw Error("Check modified plugin before removing: " + file);
    const previous = JSON.parse(original);
    previous.mcpServers[name] = {
      type: "http",
      url,
      http_headers: { "X-Studio-Key": secret },
      tool_timeout_sec: previous.mcpServers[name].tool_timeout_sec,
    };
    if (JSON.stringify(previous) !== JSON.stringify(current))
      throw Error("Preserve other plugin edits before removing.");
    return true;
  });
  const state = service("print", domain + "/" + label);
  if (/^\s*pid = /m.test(state))
    throw Error("Wait for the server to go idle before removing.");
  for (const { file, original } of restore) replace(file, original);
  service("bootout", domain + "/" + label);
  unlinkSync(plist);
  unlinkSync(settings);
  console.log("Restored stdio.");
}
if (action === "install" && paths.length) await install();
else if (action === "remove" && !paths.length) remove();
else if (action === "status" && !paths.length) {
  const state = service("print", domain + "/" + label);
  const pid = state.match(/^\s*pid = (\d+)/m)?.[1];
  console.log(pid ? "PID " + pid : "Waiting for a connection");
} else
  throw Error(
    "Usage: node scripts/shared-macos.mjs install <.mcp.json> [...] | status | remove",
  );
