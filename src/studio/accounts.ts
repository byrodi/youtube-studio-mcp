import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { studioRoot, windows } from "../platform.ts";
import { atomicWrite, entry, modes, privateDir } from "../auth/store.ts";
import { digest } from "../lib/checkpoint.ts";

export const channelId = z.string().regex(/^UC[\w-]{22}$/);
export const email = z.email().max(254).toLowerCase();
export const desktopSchema = z.object({
  clientId: z.string().regex(/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/),
  clientSecret: z.string().min(1).max(2048),
  projectId: z
    .string()
    .regex(/^[a-zA-Z0-9._:-]+$/)
    .optional(),
});
export type Desktop = z.infer<typeof desktopSchema>;
export function parseDesktop(text: string): Desktop {
  try {
    const obj = JSON.parse(text.trim()).installed;
    return desktopSchema.parse({
      clientId: obj.client_id,
      clientSecret: obj.client_secret,
      projectId: obj.project_id,
    });
  } catch {
    throw new Error(
      "Choose the unmodified JSON downloaded for a Google Desktop app. Web clients and service accounts cannot be used.",
    );
  }
}

const grantSchema = z.strictObject({
  id: z.uuid(),
  account: email,
  subject: z.string().min(1).max(255),
  channelId,
  title: z.string().max(512),
  handle: z.string().max(512).optional(),
  access: modes,
  memberships: z.boolean().default(false),
});
export type Grant = z.infer<typeof grantSchema>;
export type Connection = Omit<Grant, "id">;
const recordSchema = z.strictObject({
  version: z.literal(2),
  desktop: z.uuid().optional(),
  channels: z.array(grantSchema),
});
type Registry = z.infer<typeof recordSchema>;
const sealedSchema = z.object({
  grant: grantSchema,
  refresh: z.string().min(1),
  key: z.string().regex(/^[a-f0-9]{64}$/),
});
const file = join(studioRoot, "accounts.json");
const prefix = "com.byrodi.studio.v2." + digest(studioRoot).slice(0, 16) + ".";
const storedDesktop = desktopSchema.extend({
  uploadKey: z.string().regex(/^[a-f0-9]{64}$/),
});
const desktopVault = (id: string) =>
  entry(prefix + "app." + id, storedDesktop, studioRoot, "studio");
const tokenVault = (id: string) =>
  entry(prefix + id, sealedSchema, studioRoot, "studio");
export function registry(): Registry {
  try {
    const stat = lstatSync(file);
    if (
      !stat.isFile() ||
      !lstatSync(studioRoot).isDirectory() ||
      stat.size > 4_194_304 ||
      (!windows && (stat.uid !== process.getuid?.() || stat.mode & 0o077))
    )
      throw Error();
    const data = recordSchema.parse(JSON.parse(readFileSync(file, "utf8")));
    if (
      (data.channels.length && !data.desktop) ||
      new Set(data.channels.map((g) => g.id)).size !== data.channels.length ||
      new Set(data.channels.map((g) => g.account + "/" + g.channelId)).size !==
        data.channels.length
    )
      throw Error();
    return data;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT")
      return { version: 2, channels: [] };
    throw new Error(
      "Cannot safely open accounts.json. Check the file, permissions and ownership.",
    );
  }
}

// Serialize only catalog commits. Browser consent, network I/O and transfers never hold this lock.
function change<T>(fn: (state: Registry, commit: () => void) => T) {
  privateDir(studioRoot);
  const db = new DatabaseSync(join(studioRoot, "accounts.lock"));
  try {
    db.exec("PRAGMA busy_timeout=5000; BEGIN EXCLUSIVE");
    const state = registry();
    return fn(state, () =>
      atomicWrite(
        file,
        JSON.stringify(recordSchema.parse(state), null, 2) + "\n",
      ),
    );
  } finally {
    db.close();
  }
}
export function application(state = registry()) {
  return state.desktop
    ? desktopSchema.parse(desktopVault(state.desktop).load())
    : undefined;
}
export function display(g: Grant) {
  return {
    account: g.account,
    channelId: g.channelId,
    title: g.title,
    handle: g.handle,
    access: g.access,
    memberships: g.memberships,
  };
}
export function listAccounts(channels = registry().channels) {
  return [...new Set(channels.map((c) => c.account))].sort().map((account) => ({
    account,
    channels: channels.filter((c) => c.account === account).map(display),
  }));
}
export function login(grant: Grant) {
  const token = tokenVault(grant.id).load();
  if (JSON.stringify(token.grant) !== JSON.stringify(grant))
    throw Error("Stored channel details changed. Reconnect this channel.");
  return token;
}
export function ensureCurrent(grant: Grant) {
  if (
    !registry().channels.some(
      (g) => g.id === grant.id && JSON.stringify(g) === JSON.stringify(grant),
    )
  )
    throw new Error(
      "Channel changed or disconnected. List channels and select again.",
    );
}

export function saveGrant(
  client: Desktop,
  details: Connection,
  refresh: string,
  expectedId?: string,
) {
  return change((state, commit) => {
    const app = application(state);
    if (
      app &&
      (app.clientId !== client.clientId ||
        app.clientSecret !== client.clientSecret)
    )
      throw Error("Another Desktop app is already registered. Restart setup.");
    const grant = grantSchema.parse({ ...details, id: randomUUID() });
    const old = state.channels.find(
      (g) => g.account === grant.account && g.channelId === grant.channelId,
    );
    if (old?.id !== expectedId)
      throw Error(
        "This connection already exists or changed during setup. Use reconnect_channel.",
      );
    if (
      state.channels.some(
        (g) => (grant.subject === g.subject) !== (grant.account === g.account),
      )
    )
      throw Error(
        "Google account identity changed. Check the existing connection before continuing.",
      );
    // Keep channel receipts usable after the last connection is removed and later added again.
    const uploadKey = state.desktop
      ? desktopVault(state.desktop).load().uploadKey
      : randomBytes(32).toString("hex");
    const key = createHmac("sha256", Buffer.from(uploadKey, "hex"))
      .update(grant.channelId)
      .digest("hex");
    const token = tokenVault(grant.id);
    try {
      if (!state.desktop) {
        state.desktop = randomUUID();
        desktopVault(state.desktop).save({ ...client, uploadKey });
      }
      token.save({ grant, key, refresh });
      state.channels = state.channels.filter((g) => g.id !== old?.id);
      state.channels.push(grant);
      commit();
    } catch (error) {
      try {
        token.remove();
      } catch {}
      if (!app && state.desktop) {
        try {
          desktopVault(state.desktop).remove();
        } catch {}
      }
      throw error;
    }
    if (old) tokenVault(old.id).remove();
    return grant;
  });
}
export function forget(grants: Grant[]) {
  return change((state, commit) => {
    const ids = new Set(grants.map((g) => g.id));
    if (
      !ids.size ||
      state.channels.filter((c) => ids.has(c.id)).length !== ids.size
    )
      throw Error("Connections changed. Check the channel list.");
    state.channels = state.channels.filter((g) => !ids.has(g.id));
    commit();
    let failed = false;
    for (const id of ids) {
      try {
        tokenVault(id).remove();
      } catch {
        failed = true;
      }
    }
    if (failed)
      throw Error(
        "Disconnected locally, but the system store could not remove all credentials.",
      );
    return { disconnected: grants.map(display) };
  });
}
export const selectors = {
  channel: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .optional()
    .describe(
      "Connected @handle, channel ID, YouTube channel URL or unique title. Required with multiple connections.",
    ),
  account: email
    .optional()
    .describe(
      "Google account email. Required if the same channel has multiple grants.",
    ),
};
export type Selector = { channel?: string; account?: string };
function canonical(s: string) {
  try {
    return decodeURIComponent(s).normalize("NFC").toLowerCase();
  } catch {
    return s.normalize("NFC").toLowerCase();
  }
}
function selector(value: string) {
  if (!/^(?:https?:\/\/|(?:www\.|m\.)?youtube\.com\/)/i.test(value))
    return value;
  const url = new URL(/^https?:/i.test(value) ? value : "https://" + value);
  if (
    ![
      "youtube.com",
      "www.youtube.com",
      "m.youtube.com",
      "studio.youtube.com",
    ].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error("Use a YouTube channel URL.");
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0]?.startsWith("@")) return parts[0];
  if (
    parts[0] === "channel" &&
    parts[1] &&
    channelId.safeParse(parts[1]).success
  )
    return parts[1];
  throw Error("Use a channel URL containing @handle or /channel/UC…");
}
export function resolveChannel(
  { channel, account }: Selector,
  all = registry().channels,
): Grant {
  if (!all.length)
    throw Error(
      "No channels connected. Use connect_account to start local setup.",
    );
  if (!channel && all.length !== 1)
    throw Error(
      "Specify channel. Use list_channels to see connected IDs and handles.",
    );
  const key = channel ? selector(channel) : undefined;
  const candidates = all.filter((g) => {
    if (account && account.toLowerCase() !== g.account) return false;
    if (!key) return true;
    if (channelId.safeParse(key).success) return key === g.channelId;
    if (key.startsWith("@"))
      return !!g.handle && canonical(key) === canonical(g.handle);
    return canonical(key) === canonical(g.title);
  });
  if (!candidates.length)
    throw Error("No connected channel matches. Use list_channels.");
  if (candidates.length > 1)
    throw Error(
      new Set(candidates.map((g) => g.channelId)).size === 1
        ? "This channel has multiple connections. Specify account email."
        : "Ambiguous channel. Use an exact channel ID or @handle.",
    );
  return candidates[0]!;
}
