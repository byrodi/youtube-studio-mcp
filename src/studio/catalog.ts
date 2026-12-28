import { operations } from "../lib/operations.ts";
import type { Grant } from "./accounts.ts";

type Route = (typeof operations)[string];
// Stable public names, independent of Google's pluralization and the legacy tool surface.
const names: Record<string, string> = {
  "abuseReports.insert": "report_abuse",
  "activities.list": "list_activities",
  "analytics.groupItems.delete": "delete_group_item",
  "analytics.groupItems.insert": "add_group_item",
  "analytics.groupItems.list": "list_group_items",
  "analytics.groups.delete": "delete_group",
  "analytics.groups.insert": "create_group",
  "analytics.groups.list": "list_groups",
  "analytics.groups.update": "update_group",
  "analytics.reports.query": "query_analytics",
  "captions.delete": "delete_caption",
  "captions.download": "download_caption",
  "captions.insert": "upload_caption",
  "captions.list": "list_captions",
  "captions.update": "update_caption",
  "channelBanners.insert": "set_channel_banner",
  "channelSections.delete": "delete_channel_section",
  "channelSections.insert": "create_channel_section",
  "channelSections.list": "list_channel_sections",
  "channelSections.update": "update_channel_section",
  "channels.list": "get_channel",
  "channels.update": "update_channel",
  "commentThreads.insert": "create_comment",
  "commentThreads.list": "list_comment_threads",
  "comments.delete": "delete_comment",
  "comments.insert": "reply_to_comment",
  "comments.list": "list_comments",
  "comments.setModerationStatus": "moderate_comment",
  "comments.update": "update_comment",
  "i18nLanguages.list": "list_languages",
  "i18nRegions.list": "list_regions",
  "liveBroadcasts.bind": "bind_broadcast",
  "liveBroadcasts.delete": "delete_broadcast",
  "liveBroadcasts.insert": "create_broadcast",
  "liveBroadcasts.insertCuepoint": "insert_cuepoint",
  "liveBroadcasts.list": "list_broadcasts",
  "liveBroadcasts.transition": "transition_broadcast",
  "liveBroadcasts.update": "update_broadcast",
  "liveChatBans.delete": "unban_chat_user",
  "liveChatBans.insert": "ban_chat_user",
  "liveChatMessages.delete": "delete_chat_message",
  "liveChatMessages.insert": "send_chat_message",
  "liveChatMessages.list": "list_chat_messages",
  "liveChatMessages.streamList": "stream_chat_messages",
  "liveChatMessages.transition": "transition_chat_message",
  "liveChatModerators.delete": "remove_chat_moderator",
  "liveChatModerators.insert": "add_chat_moderator",
  "liveChatModerators.list": "list_chat_moderators",
  "liveStreams.delete": "delete_stream",
  "liveStreams.insert": "create_stream",
  "liveStreams.list": "list_streams",
  "liveStreams.update": "update_stream",
  "members.list": "list_members",
  "membershipsLevels.list": "list_membership_levels",
  "playlistImages.delete": "delete_playlist_image",
  "playlistImages.insert": "upload_playlist_image",
  "playlistImages.list": "list_playlist_images",
  "playlistImages.update": "update_playlist_image",
  "playlistItems.delete": "delete_playlist_item",
  "playlistItems.insert": "add_playlist_item",
  "playlistItems.list": "list_playlist_items",
  "playlistItems.update": "update_playlist_item",
  "playlists.delete": "delete_playlist",
  "playlists.insert": "create_playlist",
  "playlists.list": "list_playlists",
  "playlists.update": "update_playlist",
  "reporting.jobs.create": "create_reporting_job",
  "reporting.jobs.delete": "delete_reporting_job",
  "reporting.jobs.get": "get_reporting_job",
  "reporting.jobs.list": "list_reporting_jobs",
  "reporting.jobs.reports.get": "get_report",
  "reporting.jobs.reports.list": "list_reports",
  "reporting.media.download": "download_report",
  "reporting.reportTypes.list": "list_report_types",
  "search.list": "search_youtube",
  "subscriptions.delete": "unsubscribe",
  "subscriptions.insert": "subscribe",
  "subscriptions.list": "list_subscriptions",
  "superChatEvents.list": "list_super_chats",
  "thumbnails.set": "set_thumbnail",
  "videoAbuseReportReasons.list": "list_report_reasons",
  "videoCategories.list": "list_video_categories",
  "videoTrainability.get": "get_video_trainability",
  "videos.batchGetStats": "get_video_stats",
  "videos.delete": "delete_video",
  "videos.getRating": "get_video_rating",
  "videos.insert": "upload_video",
  "videos.list": "get_video",
  "videos.rate": "rate_video",
  "videos.reportAbuse": "report_video",
  "videos.update": "update_video",
  "watermarks.set": "set_watermark",
  "watermarks.unset": "remove_watermark",
  "posts.list": "list_posts",
  "posts.insert": "create_post",
  "posts.imageUpload": "upload_post_image",
  "posts.update": "update_post",
  "posts.delete": "delete_post",
};
function post(
  method: string,
  required: string[],
  optional: string[] = [],
  fields?: string[],
): Route {
  return {
    method,
    required,
    params: [...required, ...optional],
    access: method === "GET" ? "read" : "full",
    path: "youtube/v3/posts",
    tool: "",
    ...(fields ? { fields, body: "Post" } : {}),
  };
}
// Documented REST pilot methods aren't in the Data API discovery file yet.
export const routes: Record<string, Route> = {
  ...operations,
  "channelBanners.insert": {
    ...operations["channelBanners.insert"]!,
    body: undefined,
    fields: undefined,
  },
  "videos.insert": {
    ...operations["videos.insert"]!,
    params: ["notifySubscribers", "part"],
  },
  "commentThreads.list": {
    ...operations["commentThreads.list"]!,
    params: [
      ...new Set([...operations["commentThreads.list"]!.params, "postId"]),
    ],
  },
  "reporting.media.download": {
    ...operations["reporting.media.download"]!,
    params: ["jobId", "reportId"],
    required: ["jobId", "reportId"],
  },
  "posts.list": post(
    "GET",
    ["part"],
    ["postId", "channelId", "maxResults", "pageToken"],
  ),
  "posts.insert": post("POST", ["part"], [], ["snippet", "attachments"]),
  "posts.update": post("PUT", ["part"], [], ["id", "snippet"]),
  "posts.delete": post("DELETE", ["id"]),
  "posts.imageUpload": {
    ...post("POST", ["channelId"]),
    path: "youtube/v3/posts/image",
  },
};
for (const [id, route] of Object.entries(routes)) {
  const tool = names[id];
  if (!tool) throw Error("Missing tool name for " + id);
  routes[id] = { ...route, tool };
}
export function lookup(id: string) {
  const route = Object.hasOwn(routes, id) ? routes[id] : undefined;
  if (!route) throw Error("Unsupported operation. See list_operations.");
  return route;
}
export function allowed(id: string, g: Pick<Grant, "access" | "memberships">) {
  const { access } = lookup(id);
  if (id === "members.list" || id === "membershipsLevels.list")
    return g.access === "full" && g.memberships;
  return access === "read" || access === g.access || g.access === "full";
}
export const files: Record<
  string,
  "video" | "image" | "banner" | "caption" | "playlist" | "watermark" | "post"
> = {
  "videos.insert": "video",
  "thumbnails.set": "image",
  "channelBanners.insert": "banner",
  "captions.insert": "caption",
  "captions.update": "caption",
  "playlistImages.insert": "playlist",
  "playlistImages.update": "playlist",
  "watermarks.set": "watermark",
  "posts.imageUpload": "post",
};
const notes: Record<string, string> = {
  "analytics.groups.insert": "Create a group with snippet.title.",
  "analytics.groupItems.insert":
    "Supply groupId and resource.kind and resource.id in the GroupItem.",
  "channelBanners.insert":
    "Apply a local 16:9 channel banner directly to the connected channel.",
  "channelSections.insert":
    "Specify snippet.type and the required contentDetails for that section type.",
  "captions.insert":
    "Provide a timed filePath and snippet.videoId, snippet.language and snippet.name.",
  "commentThreads.insert":
    "Write a top-level comment. Include snippet.channelId, the video or post ID and snippet.topLevelComment.snippet.textOriginal.",
  "comments.insert": "Reply with snippet.parentId and snippet.textOriginal.",
  "comments.list": "Supply parentId for replies or id for specific comments.",
  "comments.update": "Edit your own comment with id and snippet.textOriginal.",
  "liveChatMessages.insert":
    "Set snippet.liveChatId, snippet.type and the details for that message type.",
  "liveBroadcasts.insert":
    "Set snippet.title, snippet.scheduledStartTime and status.privacyStatus.",
  "liveBroadcasts.transition":
    "Set broadcastStatus to testing, live or complete. Can start or end a live broadcast.",
  "playlistItems.insert":
    "Set snippet.playlistId and snippet.resourceId with kind youtube#video and videoId. Optional snippet.position.",
  "playlistItems.update":
    "Use the playlist item id, plus changed fields such as snippet.position.",
  "playlists.insert":
    "Set snippet.title and optionally snippet.description, status.privacyStatus and localizations.",
  "playlists.update":
    "Supply id and changed fields. Existing translations and other metadata are preserved.",
  "reporting.jobs.create":
    "Create a report subscription with name and reportTypeId.",
  "subscriptions.insert":
    "Set snippet.resourceId.kind to youtube#channel and snippet.resourceId.channelId to the target.",
  "videos.batchGetStats":
    "Supply up to 50 comma-separated video IDs in id. Defaults to statistics.",
  "videos.delete":
    "Permanently delete one video by id from the selected channel.",
  "videos.rate": "Supply id and a rating of like, dislike or none.",
  "videos.insert":
    "Upload or resume a local video. Specify madeForKids. Defaults to private. Repeat the same arguments after interruption.",
  "videos.list":
    "Retrieve videos by comma-separated id, chart or rating. Use list_videos for channel uploads.",
  "videos.update":
    "Patch a video by id. Pass only changes in resource, e.g. snippet.title or status.publishAt. Use null to clear a field. Recent edits can take time to appear. A follow-up snippet update waits for consistent data.",
  "channels.list":
    "Get YouTube channel data. Defaults to the authorized channel.",
  "channels.update":
    "Patch channel settings. Send brandingSettings separately. Use set_channel_banner for artwork.",
  "thumbnails.set": "Upload a local JPEG or PNG thumbnail for videoId.",
  "analytics.reports.query":
    "Query daily or aggregated Analytics. Supply ISO startDate, endDate and comma-separated metrics. Defaults to channel==MINE.",
  "reporting.media.download":
    "Save a CSV under the private reports directory. Use jobId and reportId.",
  "liveChatMessages.streamList":
    "Receive a short chat stream. Resume with its final nextPageToken.",
  "commentThreads.list":
    "Filter by videoId, postId (pilot), id or allThreadsRelatedToChannelId. Defaults to the connected channel.",
  "comments.setModerationStatus":
    "Set one comment to published, heldForReview or rejected. Only rejection accepts banAuthor=true.",
  "captions.update":
    "Use resource.id, optional snippet.isDraft and an optional replacement filePath.",
  "watermarks.set":
    "Upload a local watermark. Set resource.timing for its position in time.",
  "playlistImages.insert":
    "Use resource.snippet.playlistId and snippet.type=hero with a square image.",
  "playlistImages.update": "Use resource.id and a square image.",
  "posts.insert":
    "Publish immediately and publicly. Use snippet.textDisplay or attachments.imageAttachments with uploadToken.",
  "posts.imageUpload":
    "Use the returned imageUploadToken once as an attachment for this channel.",
  "posts.update": "Only snippet.textDisplay can change. Include id.",
  "members.list": "Requires membership access and an eligible channel.",
  "membershipsLevels.list":
    "Requires membership access and an eligible channel.",
};
export function describe(id: string) {
  const r = lookup(id);
  return {
    operation: id,
    ...r,
    required: r.required.filter(
      (k) => !["part", "ids", "channelId"].includes(k),
    ),
    filePath: files[id]
      ? id === "captions.update"
        ? "optional"
        : "required"
      : undefined,
    description: [
      id + " (" + r.access + ").",
      id.startsWith("posts.") ? "Google pilot approval required." : "",
      notes[id] ?? "",
      r.body && id !== "videos.insert" ? "Use a " + r.body + " resource." : "",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
