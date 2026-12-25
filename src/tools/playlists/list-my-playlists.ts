import { runTool, toolJson } from "../../lib/errors.ts";
import { shapePage } from "../../lib/pagination.ts";
import { maxResultsSchema, pageTokenSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerListMyPlaylists: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "list_my_playlists",
    {
      title: "List my playlists",
      description: "List playlists owned by the authenticated channel.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        maxResults: maxResultsSchema,
        pageToken: pageTokenSchema,
      },
    },
    async ({ maxResults, pageToken }) =>
      runTool(async () => {
        const res = await clients.data.playlists.list({
          mine: true,
          part: ["snippet", "status", "contentDetails"],
          maxResults: maxResults ?? 25,
          pageToken,
        });
        return shapePage(res.data, (pl) => ({
          id: pl.id,
          title: pl.snippet?.title,
          description: pl.snippet?.description,
          itemCount: pl.contentDetails?.itemCount,
          privacyStatus: pl.status?.privacyStatus,
          publishedAt: pl.snippet?.publishedAt,
          thumbnailUrl:
            pl.snippet?.thumbnails?.high?.url ??
            pl.snippet?.thumbnails?.default?.url,
        }));
      }, toolJson),
  );
};
