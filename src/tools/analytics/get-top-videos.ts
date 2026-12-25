import { z } from "zod";
import { runTool, toolJson } from "../../lib/errors.ts";
import { parseDateRange } from "../../lib/date-range.ts";
import { queryAnalytics } from "../../lib/analytics.ts";
import { dateRangeSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

const SUPPORTED_SORT_METRICS = [
  "views",
  "estimatedMinutesWatched",
  "averageViewDuration",
  "subscribersGained",
  "likes",
] as const;

export const registerGetTopVideos: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "get_top_videos",
    {
      title: "Get top videos by metric",
      description:
        "Rank the channel's videos by a chosen metric over a date range. Returns video IDs, titles and statistics.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        dateRange: dateRangeSchema,
        sortBy: z
          .enum(SUPPORTED_SORT_METRICS)
          .default("views")
          .describe("Metric to sort by (descending)."),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .default(10)
          .describe("Number of videos to return."),
      },
    },
    async ({ dateRange, sortBy, limit }) =>
      runTool(async () => {
        const range = parseDateRange(dateRange);
        const result = await queryAnalytics(clients.analytics, {
          ...range,
          metrics:
            "views,estimatedMinutesWatched,averageViewDuration,subscribersGained,likes",
          dimensions: "video",
          sort: `-${sortBy}`,
          maxResults: limit,
        });
        const ids = result.rows.map((row) => String(row.video));
        const titles = new Map<string, string>();
        if (ids.length) {
          const details = await clients.data.videos.list({
            part: ["snippet"],
            id: ids,
          });
          for (const item of details.data.items ?? []) {
            if (item.id && item.snippet?.title)
              titles.set(item.id, item.snippet.title);
          }
        }
        return {
          range,
          sortBy,
          videos: result.rows.map((row) => ({
            ...row,
            title: titles.get(String(row.video)),
          })),
        };
      }, toolJson),
  );
};
