import type { z } from "zod";
import { jsonResult, prepare, request } from "../lib/operations.ts";
import type { uploadSchema } from "../tools/videos/upload-video.ts";
import {
  display,
  ensureCurrent,
  resolveChannel,
  type Selector,
} from "./accounts.ts";
import { allowed, files, lookup, routes } from "./catalog.ts";
import { verify, type Verified } from "./google.ts";
import {
  currentItem,
  editVideo,
  type RecentEdit,
  patchUpdate,
  record,
  type Query,
  type Resource,
} from "./patch.ts";
import { report, upload, video, videoArgs } from "./transfer.ts";

export type Call = {
  query?: Record<string, string | boolean | number>;
  resource?: Resource;
  filePath?: string;
  upload?: z.infer<typeof uploadSchema>;
};
const defaultMine: Record<string, string[]> = {
  "channels.list": [
    "id",
    "forHandle",
    "forUsername",
    "managedByMe",
    "mySubscribers",
    "categoryId",
  ],
  "analytics.groups.list": ["id"],
  "activities.list": ["channelId", "home"],
  "channelSections.list": ["id", "channelId"],
  "playlists.list": ["id", "channelId"],
  "liveStreams.list": ["id"],
  "liveBroadcasts.list": ["id", "broadcastStatus"],
  "subscriptions.list": [
    "id",
    "channelId",
    "mySubscribers",
    "myRecentSubscribers",
  ],
};
export function defaults(id: string, q: Query, v: Verified, body?: Resource) {
  const route = lookup(id);
  const channel = v.live.channelId;
  if (route.required.includes("part") && !q.part) {
    const parts =
      body &&
      Object.keys(body)
        .filter((k) => k !== "id")
        .join(",");
    q.part =
      parts ||
      (id === "videos.batchGetStats"
        ? "statistics"
        : id === "videos.list"
          ? "snippet,status,statistics,contentDetails"
          : id === "channels.list"
            ? "snippet,statistics,contentDetails"
            : id === "captions.update"
              ? "id"
              : "snippet");
  }
  if (defaultMine[id] && !defaultMine[id]!.some((k) => q[k])) q.mine ??= "true";
  if (id === "analytics.reports.query") {
    if (
      v.grant.access !== "full" &&
      /revenue|cpm|monetizedplaybacks|adimpressions|redpartner/i.test(
        [q.metrics, q.sort].join(","),
      )
    )
      throw Error("Monetary analytics require full access.");
    q.ids ??= "channel==MINE";
    if (!["channel==MINE", "channel==" + channel].includes(q.ids))
      throw Error("Analytics must target the connected channel.");
  }
  if (id === "posts.list" && !q.postId) q.channelId ??= channel;
  if (
    id === "commentThreads.list" &&
    !q.videoId &&
    !q.postId &&
    !q.id &&
    !q.channelId
  )
    q.allThreadsRelatedToChannelId ??= channel;
  if (
    [
      "watermarks.set",
      "watermarks.unset",
      "channelBanners.insert",
      "posts.imageUpload",
    ].includes(id)
  ) {
    q.channelId ??= channel;
    if (q.channelId !== channel)
      throw Error("channelId does not match the authorized channel.");
  }
  if (body && id === "posts.insert") {
    const snippet = record(body.snippet ?? {});
    if (snippet.channelId !== undefined && snippet.channelId !== channel)
      throw Error("Post channel mismatch.");
    body.snippet = { ...snippet, channelId: channel };
    if (!q.part?.split(",").includes("snippet")) q.part = "snippet," + q.part;
  }
  if (body && id === "channels.update") {
    body.id ??= channel;
    if (body.id !== channel) throw Error("Channel mismatch.");
  }
}
function validateModeration(q: Query) {
  if (
    !["published", "heldForReview", "rejected"].includes(
      q.moderationStatus ?? "",
    ) ||
    (q.banAuthor !== undefined && !["true", "false"].includes(q.banAuthor)) ||
    (q.banAuthor === "true" && q.moderationStatus !== "rejected")
  )
    throw Error(
      "Use published, heldForReview or rejected. Banning an author requires rejected.",
    );
}

export async function perform(v: Verified, id: string, args: Call) {
  if (!allowed(id, v.grant)) throw Error("Insufficient channel permissions.");
  if (
    id === "videos.update" &&
    args.resource &&
    Object.hasOwn(args.resource, "snippet")
  )
    return editVideo(v, args.resource.id, (recent) =>
      dispatch(v, id, args, recent),
    );
  return dispatch(v, id, args);
}

async function dispatch(
  v: Verified,
  id: string,
  args: Call,
  recent?: RecentEdit,
) {
  const route = lookup(id);
  const query: Query = Object.fromEntries(
    Object.entries(args.query ?? {}).map(([k, x]) => [k, String(x)]),
  );
  let body = args.resource ? structuredClone(args.resource) : undefined;
  const filePath = args.filePath ?? args.upload?.filePath;
  if (files[id] && !filePath && id !== "captions.update")
    throw Error("Provide filePath for local media.");
  if (!files[id] && filePath) throw Error("This operation takes no file.");
  if (id === "videos.insert")
    return video(v, args.upload ?? videoArgs(record(body), filePath!, query));
  if (id === "reporting.media.download") {
    if (body) throw Error("Use jobId and reportId only.");
    return report(v, query);
  }
  if (body && route.fields)
    for (const key of Object.keys(body)) {
      if (!route.fields.includes(key))
        throw Error("Unknown " + route.body + " field " + key);
    }
  if (route.method === "PUT" && body) {
    if (id === "channels.update") body.id ??= v.live.channelId;
    body = await patchUpdate(v, id, body, query, recent);
  }
  defaults(id, query, v, body);
  const plan = prepare(id, v.grant.access, query, body, routes);
  if (id === "videos.delete" || id === "thumbnails.set")
    await currentItem(v, "videos", query.id ?? query.videoId, ["snippet"]);
  if (
    id === "liveBroadcasts.transition" &&
    !["live", "testing", "complete"].includes(query.broadcastStatus ?? "")
  )
    throw Error("Use live, testing or complete.");
  if (id === "liveChatMessages.transition" && query.status !== "closed")
    throw Error("Use closed to end an active poll.");
  if (id === "comments.setModerationStatus") validateModeration(query);
  if (filePath) return upload(v, id, plan.url, plan.method, filePath, body);
  if (id === "captions.download") plan.url.searchParams.set("alt", "media");
  const bearer = await v.bearer();
  ensureCurrent(v.grant);
  const response = await request(plan.url, plan.method, bearer, v.signal, body);
  return id === "captions.download"
    ? { text: await response.text() }
    : jsonResult(response);
}

export async function execute(
  selector: Selector,
  id: string,
  args: Call,
  signal: AbortSignal,
) {
  const own = id === "uploads.list";
  const op = own ? "playlistItems.list" : id;
  const route = lookup(op);
  const grant = resolveChannel(selector);
  if (!allowed(op, grant))
    throw Error(
      "Requires " +
        route.access +
        (op.startsWith("members") ? " with channel memberships" : "") +
        ". Use reconnect_channel.",
    );
  const v = await verify(grant, signal);
  if (selector.channel) {
    resolveChannel(selector, [
      { ...grant, handle: v.live.handle, title: v.live.title },
    ]);
  }
  if (own) {
    if (!v.live.uploads)
      throw Error("No uploads playlist is available for this channel.");
    args = {
      query: {
        part: "snippet,contentDetails,status",
        ...args.query,
        playlistId: v.live.uploads,
      },
    };
  }
  const result = await perform(v, op, args);
  return {
    connection: display({
      ...grant,
      handle: v.live.handle,
      title: v.live.title,
    }),
    result,
  };
}
