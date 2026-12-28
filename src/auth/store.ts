import { join } from "node:path";
import {
  mkdirSync,
  lstatSync,
  readFileSync,
  renameSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import {
  randomUUID,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
import { Entry } from "@napi-rs/keyring";
import { z } from "zod";
import { profileName, stateDir, windows } from "../platform.ts";
export { stateDir };

const profileFile = join(stateDir, "profile.json");
export const modes = z.enum(["read", "publish", "full"]);
export type Access = z.infer<typeof modes>;
const profile = z.object({
  id: z.uuid(),
  channelId: z.string().regex(/^UC[\w-]{22}$/),
  title: z.string(),
  access: modes.default("read"),
});
export type Profile = z.infer<typeof profile>;
const secret = z.object({
  profile,
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refresh: z.string().min(1),
  key: z.string().regex(/^[a-f0-9]{64}$/),
});
export type Credentials = z.infer<typeof secret>;

export function privateDir(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  if (
    !st.isDirectory() ||
    (!windows && (st.uid !== process.getuid?.() || st.mode & 0o077))
  )
    throw new Error("Use a private state directory owned by the current user.");
}
export function atomicWrite(file: string, value: string) {
  const temp = file + "." + randomUUID();
  writeFileSync(temp, value, { flag: "wx", mode: 0o600, flush: true });
  renameSync(temp, file);
}
export function readProfile(): Profile | undefined {
  try {
    return profile.parse(JSON.parse(readFileSync(profileFile, "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw new Error("Invalid local profile. Run auth again.");
  }
}

export function encryptedFile(dir: string, id: string, hex: string) {
  if (!/^[a-f0-9]{64}$/i.test(hex))
    throw new Error(
      "YOUTUBE_STUDIO_KEY must be 32 random bytes encoded as hex.",
    );
  const key = Buffer.from(hex, "hex"),
    path = join(dir, id + ".enc"),
    aad = Buffer.from(profileName + "/" + id);
  return {
    getSecret() {
      const buf = Buffer.from(readFileSync(path, "utf8"), "base64");
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        buf.subarray(0, 12),
      );
      decipher.setAAD(aad);
      decipher.setAuthTag(buf.subarray(12, 28));
      return Buffer.concat([
        decipher.update(buf.subarray(28)),
        decipher.final(),
      ]);
    },
    setSecret(bytes: Uint8Array) {
      privateDir(dir);
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(aad);
      const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
      atomicWrite(
        path,
        Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64"),
      );
    },
    deleteCredential() {
      rmSync(path, { force: true });
    },
  };
}

export function entry<T>(
  service: string,
  schema: z.ZodType<T>,
  directory = stateDir,
  account = "desktop-" + profileName,
) {
  if (!/^[a-zA-Z0-9.-]{1,120}$/.test(service))
    throw new Error("Invalid service label.");
  function backend() {
    const key = process.env.YOUTUBE_STUDIO_KEY;
    if (key !== undefined) return encryptedFile(directory, service, key);
    return new Entry(service, account, {
      linux: { store: "secret-service" },
    });
  }
  function load() {
    try {
      const bytes = backend().getSecret();
      if (bytes)
        return schema.parse(JSON.parse(Buffer.from(bytes).toString("utf8")));
    } catch {
      /* Do not leak credentials in decoder or platform errors. */
    }
    throw new Error(
      "Cannot read credentials. Unlock the system store or check your profile and secret key, then run auth.",
    );
  }
  return {
    load,
    save(data: T) {
      const value = JSON.stringify(schema.parse(data));
      try {
        backend().setSecret(Buffer.from(value));
        if (JSON.stringify(load()) === value) return;
      } catch {
        /* No plaintext fallback. */
      }
      throw new Error(
        "Credential storage unavailable. Unlock the OS vault or configure YOUTUBE_STUDIO_KEY for a headless host.",
      );
    },
    remove() {
      backend().deleteCredential();
    },
  };
}
export const keychain = (service: string) => entry(service, secret);
export const desktopClient = entry(
  "com.github.byrodi.youtube-studio-mcp.client",
  z.string().min(1),
);
const vault = keychain("com.github.byrodi.youtube-studio-mcp.oauth");
export function saveLogin(data: Credentials) {
  privateDir(stateDir);
  vault.save(data);
  atomicWrite(profileFile, JSON.stringify(data.profile));
}
export function logout() {
  vault.remove();
  rmSync(profileFile, { force: true });
}
export function credentials(p?: Profile) {
  if (!p)
    throw new Error(
      "Connect a channel with the auth command and restart your MCP client.",
    );
  const data = vault.load();
  if (JSON.stringify(p) !== JSON.stringify(data.profile))
    throw new Error(
      "The active YouTube login changed. Restart your MCP client.",
    );
  return data;
}
