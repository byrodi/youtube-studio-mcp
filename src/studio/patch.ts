import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { digest, locked } from "../lib/checkpoint.ts";
import { studioRoot } from "../platform.ts";
import { z } from "zod";
import { jsonResult, prepare, request } from "../lib/operations.ts";
import type { Verified } from "./google.ts";
import { routes } from "./catalog.ts";

export type Resource = Record<string, unknown>;
export type Query = Record<string, string>;
export function record(value: unknown): Resource {
  if (typeof value !== "object" || !value || Array.isArray(value))
    throw Error("Expected an object for the resource or resource part.");
  return value as Resource;
}
function merge(before: Resource, patch: Resource): Resource {
  const result = { ...before };
  for (const [key, value] of Object.entries(patch)) {
    if (["__proto__", "prototype", "constructor"].includes(key))
      throw Error("Unsupported field.");
    if (value === null) delete result[key];
    else if (typeof value === "object" && !Array.isArray(value))
      result[key] = merge(record(result[key] ?? {}), record(value));
    else result[key] = value;
  }
  return result;
}
// Whitelist fields to copy back. In particular, never send output-only fields, stream keys or statistics.
const fields: Record<string, Record<string, string>> = {
  videos: {
    snippet:
      "title description tags categoryId defaultLanguage defaultAudioLanguage",
    status:
      "privacyStatus publishAt license embeddable publicStatsViewable selfDeclaredMadeForKids containsSyntheticMedia",
    recordingDetails: "recordingDate location locationDescription",
    paidProductPlacementDetails: "hasPaidProductPlacement",
    localizations: "*",
    brandPartner: "*",
  },
  channels: {
    brandingSettings: "channel",
    localizations: "*",
    status: "selfDeclaredMadeForKids",
  },
  playlists: {
    snippet: "title description defaultLanguage",
    status: "privacyStatus podcastStatus",
    localizations: "*",
  },
  playlistItems: {
    snippet: "playlistId resourceId position",
    contentDetails: "note",
  },
  channelSections: {
    snippet: "type title position",
    contentDetails: "playlists channels",
  },
  liveStreams: { snippet: "title description" },
  liveBroadcasts: {
    snippet: "title description scheduledStartTime scheduledEndTime categoryId",
    status: "privacyStatus",
    contentDetails:
      "monitorStream enableClosedCaptions closedCaptionsType projection",
    monetizationDetails: "adsMonetizationStatus cuepointSchedule",
  },
};
function pick(obj: Resource, keys: string) {
  return Object.fromEntries(
    Object.entries(obj).filter(
      ([k]) => keys === "*" || keys.split(" ").includes(k),
    ),
  );
}
export function mergeUpdate(kind: string, current: Resource, patch: Resource) {
  const rules = fields[kind]!;
  const parts = new Set(Object.keys(patch).filter((k) => k !== "id"));
  if (!parts.size) throw Error("Supply at least one resource part to change.");
  if (
    ["playlists", "playlistItems", "channelSections", "liveStreams"].includes(
      kind,
    )
  )
    parts.add("snippet");
  if (kind === "playlists" && current.localizations) parts.add("localizations");
  if (kind === "channelSections" && current.contentDetails)
    parts.add("contentDetails");
  if (kind === "channels" && parts.has("brandingSettings") && parts.size > 1)
    throw Error("Send brandingSettings in its own update.");
  const output: Resource = { id: current.id };
  for (const part of parts) {
    const keys = Object.hasOwn(rules, part) && rules[part];
    if (!keys) throw Error("Unsupported update part " + part);
    const previous = pick(record(current[part] ?? {}), keys);
    const delta = patch[part];
    if (delta === null && !["brandPartner", "localizations"].includes(part))
      throw Error("Clear individual fields instead of an entire part.");
    if (part === "brandingSettings") {
      previous.channel = pick(
        record(previous.channel ?? {}),
        "country defaultLanguage description keywords trackingAnalyticsAccountId unsubscribedTrailer",
      );
      if (!record(delta).channel)
        throw Error(
          "Supply brandingSettings.channel. Use set_channel_banner to upload an image.",
        );
    }
    if (part === "contentDetails" && previous.monitorStream)
      previous.monitorStream = pick(
        record(previous.monitorStream),
        "enableMonitorStream broadcastStreamDelayMs",
      );
    const updated = delta === null ? {} : merge(previous, record(delta ?? {}));
    if (kind === "videos" && part === "status") {
      const changes = record(delta);
      if (
        changes.privacyStatus &&
        changes.privacyStatus !== "private" &&
        !changes.publishAt
      )
        delete updated.publishAt;
      if (
        updated.publishAt &&
        (updated.privacyStatus !== "private" ||
          !z.iso.datetime({ offset: true }).safeParse(updated.publishAt)
            .success ||
          Date.parse(String(updated.publishAt)) <= Date.now())
      )
        throw Error(
          "Set privacyStatus to private and supply a future publishAt with a time zone.",
        );
    }
    output[part] = updated;
  }
  return output;
}
export async function currentItem(
  v: Verified,
  kind: string,
  id: unknown,
  parts: string[],
) {
  if (typeof id !== "string" || !/^[-\w=.]{1,250}$/.test(id))
    throw Error("Supply one resource ID.");
  const part = [...new Set(parts)].join(",");
  const { url } = prepare(
    kind + ".list",
    v.grant.access,
    { part, id },
    undefined,
    routes,
  );
  const data = await jsonResult(
    await request(url, "GET", await v.bearer(), v.signal),
  );
  const item = data?.items?.[0];
  if (!item || item.id !== id || data.items.length !== 1)
    throw Error("Target unavailable. Check the ID and channel access.");
  if (
    kind === "channels"
      ? id !== v.live.channelId
      : item.snippet?.channelId !== v.live.channelId
  )
    throw Error(
      "This resource belongs to another channel. No change was sent.",
    );
  return record(item);
}
// A successful videos.update can precede the new tags appearing in videos.list.
// A second read-modify-write must not restore the older snippet in that interval.
export type RecentEdit = { fingerprint: string; expires: number };
function fingerprint(snippet: Resource) {
  return digest(
    JSON.stringify([
      snippet.title,
      snippet.description ?? "",
      snippet.categoryId,
      [...z.array(z.string()).parse(snippet.tags ?? [])].sort(),
    ]),
  );
}
export async function editVideo<T>(
  v: Verified,
  videoId: unknown,
  send: (recent?: RecentEdit) => Promise<T>,
) {
  if (typeof videoId !== "string" || !/^[-\w]{1,250}$/.test(videoId))
    throw Error("Supply one video ID.");
  return locked<T, RecentEdit>(
    "snippet:" + v.live.channelId + ":" + videoId,
    v.key,
    async (store) => {
      const recent = store.load();
      const result = await send(
        recent && recent.expires > Date.now() ? recent : undefined,
      );
      const response = record(result);
      if (response.id === videoId && response.snippet) {
        store.save({
          fingerprint: fingerprint(record(response.snippet)),
          expires: Date.now() + 120000,
        });
      }
      return result;
    },
    join(studioRoot, "edits"),
    "An edit to this video is already in progress or the lock is unavailable. Retry later.",
  );
}
export async function readForEdit(
  read: () => Promise<Resource>,
  recent: RecentEdit | undefined,
  signal: AbortSignal,
  waits = [700, 1500, 3000, 6000, 10000, 15000],
) {
  for (const ms of [0, ...waits]) {
    if (ms) await delay(ms, undefined, { signal });
    signal.throwIfAborted();
    const live = await read();
    if (!recent || fingerprint(record(live.snippet)) === recent.fingerprint)
      return live;
  }
  throw Error(
    "The live video metadata still differs from the last saved edit. Check it again shortly. No update was sent.",
  );
}
export async function patchUpdate(
  v: Verified,
  id: string,
  body: Resource,
  query: Query,
  recent?: RecentEdit,
) {
  const kind = id.split(".")[0]!;
  if (!Object.hasOwn(fields, kind)) return body;
  const read = ["snippet", ...Object.keys(body).filter((k) => k !== "id")];
  if (kind === "playlists") read.push("localizations");
  if (kind === "channelSections") read.push("contentDetails");
  const current = await readForEdit(
    () => currentItem(v, kind, body.id, read),
    recent,
    v.signal,
  );
  const updated = mergeUpdate(kind, current, body);
  const parts = Object.keys(updated).filter((k) => k !== "id");
  // An extra writable part in the query alone can silently erase data.
  if (query.part?.split(",").some((p) => p !== "id" && !parts.includes(p)))
    throw Error("Only include changed parts in part, or omit part.");
  query.part = parts.join(",");
  return updated;
}
