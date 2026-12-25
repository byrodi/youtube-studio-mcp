import { runTool, toolJson } from "../../lib/errors.ts";
import { getUploadsPlaylistId } from "../../lib/uploads-playlist.ts";
import { shapePage } from "../../lib/pagination.ts";
import { maxResultsSchema, pageTokenSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerListMyVideos: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "list_my_videos",
    {
      title: "List my videos",
      description:
        "List videos uploaded by the authenticated channel (newest first). Returns video IDs plus minimal snippet. Use `get_video_details` for full info.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        maxResults: maxResultsSchema,
        pageToken: pageTokenSchema,
      },
    },
    async ({ maxResults, pageToken }) =>
      runTool(async () => {
        const uploadsId = await getUploadsPlaylistId(clients.data);
        const res = await clients.data.playlistItems.list({
          playlistId: uploadsId,
          part: ["snippet", "contentDetails", "status"],
          maxResults: maxResults ?? 25,
          pageToken,
        });
        return shapePage(res.data, (item) => ({
          videoId: item.contentDetails?.videoId,
          title: item.snippet?.title,
          description: item.snippet?.description?.slice(0, 200),
          publishedAt: item.contentDetails?.videoPublishedAt,
          privacyStatus: item.status?.privacyStatus,
          thumbnailUrl:
            item.snippet?.thumbnails?.high?.url ??
            item.snippet?.thumbnails?.default?.url,
        }));
      }, toolJson),
  );
};
