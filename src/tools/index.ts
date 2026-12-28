import type { McpServer } from "@modelcontextprotocol/server";
import type { ToolContext } from "./types.ts";

import { registerGetMyChannel } from "./channel/get-my-channel.ts";
import { registerUpdateChannelBranding } from "./channel/update-channel-branding.ts";
import { registerListChannelSections } from "./channel/list-channel-sections.ts";

import { registerListCommentThreads } from "./comments/list-comment-threads.ts";
import { registerListCommentReplies } from "./comments/list-comment-replies.ts";
import { registerReplyToComment } from "./comments/reply-to-comment.ts";
import { registerUpdateComment } from "./comments/update-comment.ts";
import { registerDeleteComment } from "./comments/delete-comment.ts";
import { registerModerateComment } from "./comments/moderate-comment.ts";

import { registerListMyPlaylists } from "./playlists/list-my-playlists.ts";
import { registerCreatePlaylist } from "./playlists/create-playlist.ts";
import { registerUpdatePlaylist } from "./playlists/update-playlist.ts";
import { registerManagePlaylistItems } from "./playlists/manage-playlist-items.ts";

import { registerGetChannelOverview } from "./analytics/get-channel-overview.ts";
import { registerGetTopVideos } from "./analytics/get-top-videos.ts";
import { registerGetVideoPerformance } from "./analytics/get-video-performance.ts";
import { registerGetAudienceDemographics } from "./analytics/get-audience-demographics.ts";
import { registerGetTrafficSources } from "./analytics/get-traffic-sources.ts";
import { registerGetRevenueBreakdown } from "./analytics/get-revenue-breakdown.ts";
import { registerQueryAnalyticsRaw } from "./analytics/query-analytics-raw.ts";

import { registerListMyVideos } from "./videos/list-my-videos.ts";
import { registerGetVideoDetails } from "./videos/get-video-details.ts";
import { registerUpdateVideoMetadata } from "./videos/update-video-metadata.ts";
import { registerUpdateVideoStatus } from "./videos/update-video-status.ts";
import { registerSetVideoThumbnail } from "./videos/set-video-thumbnail.ts";
import { registerDeleteVideo } from "./videos/delete-video.ts";
import { registerUploadVideo } from "./videos/upload-video.ts";
import { registerListCaptions } from "./videos/list-captions.ts";
import { registerDownloadCaption } from "./videos/download-caption.ts";
import { registerUploadCaption } from "./videos/upload-caption.ts";
import { registerSetLocalizations } from "./videos/set-localizations.ts";

const read = [
  registerGetMyChannel,
  registerListChannelSections,
  registerListMyPlaylists,
  registerGetChannelOverview,
  registerGetTopVideos,
  registerGetVideoPerformance,
  registerGetAudienceDemographics,
  registerGetTrafficSources,
  registerQueryAnalyticsRaw,
  registerListMyVideos,
  registerGetVideoDetails,
];
const publish = [registerSetVideoThumbnail, registerUploadVideo];
const full = [
  registerUpdateChannelBranding,
  registerListCommentThreads,
  registerListCommentReplies,
  registerReplyToComment,
  registerUpdateComment,
  registerDeleteComment,
  registerModerateComment,
  registerCreatePlaylist,
  registerUpdatePlaylist,
  registerManagePlaylistItems,
  registerGetRevenueBreakdown,
  registerUpdateVideoMetadata,
  registerUpdateVideoStatus,
  registerDeleteVideo,
  registerListCaptions,
  registerDownloadCaption,
  registerUploadCaption,
  registerSetLocalizations,
];
export function registerAllTools(server: McpServer, ctx: ToolContext) {
  const mode = ctx.restrictDirectWrites
    ? "read"
    : (ctx.profile?.access ?? "read");
  for (const register of read) register(server, ctx);
  if (mode !== "read") for (const register of publish) register(server, ctx);
  if (mode === "full") for (const register of full) register(server, ctx);
}
