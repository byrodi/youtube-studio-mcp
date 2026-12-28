import table from "../operations.json" with { type: "json" };
import type { Access } from "../auth/store.ts";
import { singleTargetId } from "../schemas/common.ts";
export const operations: Record<
  string,
  {
    access: string;
    method: string;
    path: string;
    params: string[];
    required: string[];
    tool: string;
    body?: string;
    fields?: string[];
  }
> = table;
export function available(mode: Access) {
  return Object.keys(operations).filter(
    (id) =>
      mode === "full" ||
      operations[id]?.access === "read" ||
      operations[id]?.access === mode,
  );
}
export function prepare(
  id: string,
  mode: Access,
  query: Record<string, string>,
  resource?: Record<string, unknown>,
  catalog?: typeof operations,
) {
  const routes = catalog ?? operations;
  const route = Object.hasOwn(routes, id) ? routes[id] : undefined;
  if (
    !route ||
    (mode !== "full" && route.access !== "read" && route.access !== mode) ||
    (!catalog && route.tool !== "channel_operation")
  )
    throw new Error(
      "Unsupported operation for this profile. See describe_operation.",
    );
  const { method, params, required, path } = route;
  if (!!resource !== !!route.body)
    throw new Error(
      route.body
        ? "Supply a " + route.body + " resource."
        : "This method takes no resource.",
    );
  for (const k of required)
    if (!query[k]) throw new Error("Missing parameter " + k);
  const host = id.startsWith("reporting.")
    ? "youtubereporting"
    : id.startsWith("analytics.")
      ? "youtubeanalytics"
      : "youtube";
  const url = new URL(
    "https://" +
      host +
      ".googleapis.com/" +
      path.replace(/\{(\w+)\}/g, (_, name) => {
        const value = query[name];
        if (!value || !/^[-\w]{1,250}$/.test(value))
          throw new Error("Invalid path ID.");
        return value;
      }),
  );
  for (const [k, v] of Object.entries(query)) {
    if (!params.includes(k))
      throw new Error("Unsupported query parameter " + k);
    if (!path.includes("{" + k + "}")) url.searchParams.set(k, v);
  }
  if (id === "commentThreads.list") {
    if (
      query.moderationStatus &&
      !["published", "heldForReview"].includes(query.moderationStatus)
    )
      throw new Error("Use heldForReview for suspected spam.");
    if (
      query.order === "relevance" &&
      (query.allThreadsRelatedToChannelId ||
        query.searchTerms ||
        query.moderationStatus === "heldForReview")
    )
      throw new Error("Use time order for this comment query.");
  }
  if (method === "DELETE") singleTargetId.parse(query.id ?? query.jobId);
  switch (id) {
    case "watermarks.unset":
      singleTargetId.parse(query.channelId);
      break;
    case "liveChatBans.insert":
      singleTargetId.parse(
        (resource?.snippet as { bannedUserDetails?: { channelId?: string } })
          ?.bannedUserDetails?.channelId,
      );
      break;
    case "videos.reportAbuse":
      singleTargetId.parse(resource?.videoId);
      break;
    case "abuseReports.insert":
      singleTargetId.parse((resource?.subject as { id?: string })?.id);
      break;
    case "comments.setModerationStatus":
    case "liveBroadcasts.transition":
    case "liveChatMessages.transition":
      singleTargetId.parse(query.id);
  }
  return { url, method };
}
export function downloadUrl(raw: string) {
  const url = new URL(raw);
  if (
    url.origin !== "https://youtubereporting.googleapis.com" ||
    url.username ||
    url.password ||
    url.hash ||
    !/^\/(?:download\/)?v1\/media\/[-A-Za-z0-9_/.~=%:]+$/.test(url.pathname)
  )
    throw new Error("Unexpected report destination.");
  url.searchParams.set("alt", "media");
  return url;
}
export async function request(
  url: URL,
  method: string,
  bearer: string,
  signal: AbortSignal,
  resource?: Record<string, unknown>,
) {
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: "Bearer " + bearer,
      "Content-Type": "application/json",
    },
    body: resource ? JSON.stringify(resource) : undefined,
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
  });
  return checkedResponse(res, url);
}
export async function checkedResponse(res: Response, url: URL) {
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {
      error?: {
        errors?: { reason?: string }[];
        details?: { reason?: string }[];
      };
    };
    const reason =
      data?.error?.details?.find((d) => d.reason)?.reason ??
      data?.error?.errors?.[0]?.reason;
    if (reason === "SERVICE_DISABLED")
      throw new Error(
        "Enable " +
          url.host +
          " in the Google Cloud project for this OAuth client.",
      );
    if (reason === "quotaExceeded" || reason === "dailyLimitExceeded")
      throw Error(
        "Google project quota exhausted. Check YouTube API quotas in Google Cloud.",
      );
    if (reason === "uploadLimitExceeded")
      throw Error(
        "This channel has reached its upload limit. Wait before retrying.",
      );
    if (res.status === 403 && url.pathname.includes("/posts"))
      throw Error(
        "YouTube denied post access. Posts require an approved Google Cloud project and channel permissions.",
      );
    if (reason === "liveStreamingNotEnabled")
      throw new Error(
        "Live streaming is disabled for this channel. Check feature eligibility in YouTube Studio.",
      );
    throw new Error(
      "YouTube HTTP " +
        res.status +
        (reason && /^[\w.-]+$/.test(reason) ? " (" + reason + ")" : ""),
    );
  }
  return res;
}
export async function jsonResult(res: Response) {
  const text = await res.text();
  if (!text.trim()) return { ok: true };
  const scrub = (key: string, value: unknown) =>
    ["ingestionInfo", "streamName", "downloadUrl", "linkingToken"].includes(key)
      ? undefined
      : value;
  try {
    return JSON.parse(text, scrub);
  } catch {
    return text
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line, scrub));
  }
}
