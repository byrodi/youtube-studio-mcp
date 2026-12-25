import { z } from "zod";
import { runTool, toolJson } from "../../lib/errors.ts";
import { videoIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerUpdateVideoStatus: ToolRegistrar = (
  server,
  { clients },
) => {
  server.registerTool(
    "update_video_status",
    {
      title: "Update video privacy / publish / madeForKids",
      description:
        "Change a video's privacy status, scheduled publish time, made-for-kids flag, or license.",
      inputSchema: {
        videoId: videoIdSchema,
        privacyStatus: z.enum(["private", "unlisted", "public"]).optional(),
        publishAt: z.iso
          .datetime({ offset: true })
          .optional()
          .describe(
            "RFC3339 datetime to schedule publication. Only valid when privacyStatus='private'.",
          ),
        madeForKids: z.boolean().optional(),
        license: z.enum(["youtube", "creativeCommon"]).optional(),
        containsSyntheticMedia: z.boolean().optional(),
        embeddable: z.boolean().optional(),
        publicStatsViewable: z.boolean().optional(),
      },
    },
    async (input) =>
      runTool(async () => {
        if (
          input.publishAt &&
          (Date.parse(input.publishAt) <= Date.now() ||
            input.privacyStatus !== "private")
        )
          throw new Error(
            "Scheduling requires a future time and explicit private visibility.",
          );
        const current = await clients.data.videos.list({
          id: [input.videoId],
          part: ["status"],
        });
        const existing = current.data.items?.[0]?.status;
        if (!existing) {
          throw new Error(`Video ${input.videoId} not found.`);
        }
        const res = await clients.data.videos.update({
          part: ["status"],
          requestBody: {
            id: input.videoId,
            status: {
              privacyStatus:
                input.privacyStatus ?? existing.privacyStatus ?? "private",
              publishAt:
                input.publishAt ??
                (input.privacyStatus && input.privacyStatus !== "private"
                  ? undefined
                  : existing.publishAt),
              selfDeclaredMadeForKids:
                input.madeForKids ?? existing.selfDeclaredMadeForKids,
              containsSyntheticMedia:
                input.containsSyntheticMedia ?? existing.containsSyntheticMedia,
              license: input.license ?? existing.license,
              embeddable: input.embeddable ?? existing.embeddable,
              publicStatsViewable:
                input.publicStatsViewable ?? existing.publicStatsViewable,
            },
          },
        });
        return res.data.status;
      }, toolJson),
  );
};
