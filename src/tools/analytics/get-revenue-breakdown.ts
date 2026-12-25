import { runTool, toolJson } from "../../lib/errors.ts";
import { parseDateRange } from "../../lib/date-range.ts";
import { queryAnalytics } from "../../lib/analytics.ts";
import { dateRangeSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerGetRevenueBreakdown: ToolRegistrar = (
  server,
  { clients },
) => {
  server.registerTool(
    "get_revenue_breakdown",
    {
      title: "Get revenue breakdown",
      description:
        "Estimated revenue split (ad revenue, YouTube Premium, transactions). Requires the monetary scope.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        dateRange: dateRangeSchema,
      },
    },
    async ({ dateRange }) =>
      runTool(async () => {
        const range = parseDateRange(dateRange);
        const result = await queryAnalytics(clients.analytics, {
          ...range,
          metrics:
            "estimatedRevenue,estimatedAdRevenue,estimatedRedPartnerRevenue,grossRevenue,cpm,playbackBasedCpm,monetizedPlaybacks,adImpressions",
        });
        return {
          range,
          totals: result.rows[0] ?? {},
        };
      }, toolJson),
  );
};
