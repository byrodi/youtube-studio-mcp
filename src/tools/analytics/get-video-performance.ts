import { runTool, toolJson } from "../../lib/errors.ts";
import { parseDateRange } from "../../lib/date-range.ts";
import { queryAnalytics } from "../../lib/analytics.ts";
import { dateRangeSchema, videoIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerGetVideoPerformance: ToolRegistrar = (
  server,
  { clients },
) => {
  server.registerTool(
    "get_video_performance",
    {
      title: "Get performance metrics for one video",
      description:
        "Per-video metrics over a date range: views, watch minutes, avg view duration, percentage viewed, likes/dislikes, comments, shares.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        videoId: videoIdSchema,
        dateRange: dateRangeSchema,
      },
    },
    async ({ videoId, dateRange }) =>
      runTool(async () => {
        const range = parseDateRange(dateRange);
        const result = await queryAnalytics(clients.analytics, {
          ...range,
          metrics:
            "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,likes,dislikes,comments,shares,subscribersGained,subscribersLost",
          filters: `video==${videoId}`,
        });
        return {
          videoId,
          range,
          metrics: result.rows[0] ?? {},
        };
      }, toolJson),
  );
};
