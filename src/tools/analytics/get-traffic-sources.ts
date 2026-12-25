import { runTool, toolJson } from "../../lib/errors.ts";
import { parseDateRange } from "../../lib/date-range.ts";
import { queryAnalytics } from "../../lib/analytics.ts";
import { dateRangeSchema, videoIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerGetTrafficSources: ToolRegistrar = (
  server,
  { clients },
) => {
  server.registerTool(
    "get_traffic_sources",
    {
      title: "Get traffic sources",
      description:
        "Where views are coming from: YouTube search, suggested videos, browse features, external, channel pages, etc.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        dateRange: dateRangeSchema,
        videoId: videoIdSchema.optional(),
      },
    },
    async ({ dateRange, videoId }) =>
      runTool(async () => {
        const range = parseDateRange(dateRange);
        const result = await queryAnalytics(clients.analytics, {
          ...range,
          metrics: "views,estimatedMinutesWatched",
          dimensions: "insightTrafficSourceType",
          filters: videoId ? `video==${videoId}` : undefined,
          sort: "-views",
        });
        return {
          range,
          rows: result.rows,
        };
      }, toolJson),
  );
};
