import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  readFile,
  rm,
  writeFile,
  mkdtemp,
} from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import manifest from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };

const cache = resolve("dist/release-cache");
const out = resolve("dist/release");
const platforms = { darwin: "macos", linux: "linux", win32: "windows" };
const host = platforms[process.platform] + "-" + process.arch;
const target = process.argv[2] ?? host;
const hashes = (await readFile("scripts/runtime.sha256", "utf8"))
  .trim()
  .split(/\r?\n/)
  .map((line) => line.split(/\s+/));
const all = Object.values(platforms).flatMap((name) =>
  ["arm64", "x64"].map((arch) => name + "-" + arch),
);
if (!all.includes(target) && target !== "--all")
  throw Error("Unsupported platform " + target);
const tar = process.env.BSDTAR || "tar";
const pack = (args, cwd = process.cwd()) =>
  execFileSync(tar, args, {
    cwd,
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdio: "inherit",
  });
await mkdir(cache, { recursive: true });
await mkdir(out, { recursive: true });

async function fetchVerified(url, name, hash, algorithm = "sha256") {
  const file = join(cache, name);
  const bytes = await readFile(file).catch(async (e) => {
    if (e.code !== "ENOENT") throw e;
    const r = await fetch(url, { signal: AbortSignal.timeout(240000) });
    if (!r.ok) throw Error("HTTP " + r.status + " for " + name);
    return Buffer.from(await r.arrayBuffer());
  });
  const result = createHash(algorithm)
    .update(bytes)
    .digest(algorithm === "sha256" ? "hex" : "base64");
  if (result !== hash) throw Error("Checksum mismatch for " + name);
  await writeFile(file, bytes);
  return file;
}
async function bundle(label) {
  const [os, arch] = label.split("-");
  const win = os === "windows";
  const triplet =
    (win ? "win" : os === "macos" ? "darwin" : "linux") + "-" + arch;
  const [hash, filename] = hashes.find(([, file]) =>
    file.endsWith(triplet + (win ? ".zip" : ".tar.gz")),
  );
  const version = filename.split("-")[1];
  const runtime = await fetchVerified(
    "https://nodejs.org/dist/" + version + "/" + filename,
    filename,
    hash,
  );
  const prefix = "node-" + version + "-" + triplet;
  const tmp = await mkdtemp(resolve("dist/standalone-"));
  const root = join(tmp, manifest.name);
  const dest = join(root, "node_modules/@napi-rs");
  const executable = win ? "node.exe" : "bin/node";
  const binding =
    "keyring-" +
    (win
      ? "win32-" + arch + "-msvc"
      : os === "linux"
        ? triplet + "-gnu"
        : triplet);
  try {
    await mkdir(dest, { recursive: true });
    await mkdir(join(root, "bin"));
    pack([
      "-xf",
      runtime,
      "-C",
      tmp,
      prefix + "/" + executable,
      prefix + "/LICENSE",
    ]);
    await copyFile(
      join(tmp, prefix, executable),
      join(root, "bin", win ? "node.exe" : "node"),
    );
    if (!win) await chmod(join(root, "bin/node"), 0o755);
    await copyFile(join(tmp, prefix, "LICENSE"), join(root, "NODE_LICENSE"));
    await cp("node_modules/@napi-rs/keyring", join(dest, "keyring"), {
      recursive: true,
    });
    const dep = lock.packages["node_modules/@napi-rs/" + binding];
    if (
      !dep.resolved.startsWith("https://registry.npmjs.org/") ||
      !dep.integrity.startsWith("sha512-")
    )
      throw Error("Unexpected native dependency");
    const native = await fetchVerified(
      dep.resolved,
      binding + "-" + dep.version + ".tgz",
      dep.integrity.slice(7),
      "sha512",
    );
    const nativeDir = join(dest, binding);
    await mkdir(nativeDir);
    pack(["-xzf", native, "-C", nativeDir, "--strip-components=1"]);
    for (const f of [
      "LICENSE",
      "THIRD_PARTY_NOTICES",
      "SECURITY.md",
      "README.md",
      "docs/INSTALL.md",
      "docs/channels.md",
      "docs/api.md",
      "docs/setup.md",
      "docs/images/avatar.svg",
      "docs/images/studio.svg",
      "dist/youtube.cjs",
      "dist/youtube-shared.cjs",
      ...(os === "macos" ? ["scripts/shared-macos.mjs"] : []),
    ]) {
      const path = join(root, f);
      await mkdir(dirname(path), { recursive: true });
      await copyFile(f, path);
    }
    await writeFile(join(root, "VERSION"), manifest.version + "\n");
    if (win) {
      await writeFile(
        join(root, "youtube-studio-mcp.cmd"),
        '@echo off\r\n"%~dp0bin\\node.exe" "%~dp0dist\\youtube.cjs" %*\r\n',
      );
      await writeFile(
        join(root, "Connect.cmd"),
        '@echo off\r\ncall "%~dp0youtube-studio-mcp.cmd" setup\r\n',
      );
    } else {
      const header =
        '#!/bin/sh\nset -eu\nroot=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)\nexec "$root/bin/node" "$root/dist/youtube.cjs" ';
      await writeFile(join(root, "youtube-studio-mcp"), header + '"$@"\n', {
        mode: 0o755,
      });
      await writeFile(
        join(root, os === "macos" ? "Connect.command" : "Connect.sh"),
        header + "setup\n",
        { mode: 0o755 },
      );
    }
    const filenameOut =
      manifest.name +
      "-v" +
      manifest.version +
      "-" +
      label +
      (win ? ".zip" : ".tar.gz");
    const archive = join(out, filenameOut);
    await rm(archive, { force: true });
    pack([win ? "-acf" : "-czf", archive, manifest.name], tmp);
    const sum =
      createHash("sha256")
        .update(await readFile(archive))
        .digest("hex") +
      "  " +
      filenameOut +
      "\n";
    await writeFile(archive + ".sha256", sum);
    console.log("Packaged", filenameOut);
    if (host === label)
      execFileSync(process.execPath, ["scripts/smoke.mjs", archive], {
        stdio: "inherit",
      });
    return sum;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
const sums = [];
for (const label of target === "--all" ? all : [target])
  sums.push(await bundle(label));
if (target === "--all") await writeFile(join(out, "SHA256SUMS"), sums.join(""));
