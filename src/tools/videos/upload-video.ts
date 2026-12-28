import { z } from "zod";
import { runTool, toolJson } from "../../lib/errors.ts";
import { credentials } from "../../auth/store.ts";
import { googleClient } from "../../auth/oauth.ts";
import { media } from "../../lib/media.ts";
import { locked } from "../../lib/checkpoint.ts";
import { sendVideo } from "../../lib/resumable.ts";
import type { ToolRegistrar } from "../types.ts";

export const uploadSchema = z.strictObject({
  filePath: z
    .string()
    .min(1)
    .describe("Local MP4, MOV, M4V or WebM file path. Use an absolute path."),
  title: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^<>]+$/),
  description: z
    .string()
    .max(5000)
    .regex(/^[^<>]*$/)
    .optional(),
  tags: z.array(z.string().min(1)).max(500).optional(),
  categoryId: z.string().regex(/^\d+$/).default("22"),
  privacyStatus: z.enum(["private", "unlisted", "public"]).default("private"),
  publishAt: z.iso
    .datetime({ offset: true })
    .optional()
    .describe("Future RFC3339 time with zone, only with private visibility."),
  madeForKids: z.boolean().describe("Whether the video is made for children."),
  defaultLanguage: z.string().optional(),
  defaultAudioLanguage: z.string().optional(),
  containsSyntheticMedia: z.boolean().optional(),
  recordingDetails: z.record(z.string(), z.unknown()).optional(),
  paidProductPlacementDetails: z
    .strictObject({ hasPaidProductPlacement: z.boolean() })
    .optional(),
  brandPartner: z.record(z.string(), z.unknown()).optional(),
  localizations: z
    .record(
      z.string(),
      z.object({ title: z.string(), description: z.string().optional() }),
    )
    .optional(),
  license: z.enum(["youtube", "creativeCommon"]).optional(),
  embeddable: z.boolean().optional(),
  publicStatsViewable: z.boolean().optional(),
  notifySubscribers: z.boolean().default(false),
});
export function metadata(input: z.infer<typeof uploadSchema>) {
  const {
    title,
    description,
    tags,
    categoryId,
    defaultLanguage,
    defaultAudioLanguage,
    privacyStatus,
    publishAt,
    madeForKids,
    containsSyntheticMedia,
  } = input;
  if (
    publishAt &&
    (privacyStatus !== "private" || Date.parse(publishAt) <= Date.now())
  )
    throw new Error(
      "Scheduling requires private visibility and a future time.",
    );
  if (Buffer.byteLength(description ?? "") > 5000)
    throw new Error("Description exceeds 5000 UTF-8 bytes.");
  if (
    tags &&
    tags.map((s) => (s.includes(" ") ? '"' + s + '"' : s)).join(",").length >
      500
  )
    throw new Error("Tags exceed 500 characters.");
  return {
    snippet: {
      title,
      description,
      tags,
      categoryId,
      defaultLanguage,
      defaultAudioLanguage,
    },
    ...(input.paidProductPlacementDetails && {
      paidProductPlacementDetails: input.paidProductPlacementDetails,
    }),
    ...(input.recordingDetails && { recordingDetails: input.recordingDetails }),
    ...(input.brandPartner && { brandPartner: input.brandPartner }),
    ...(input.localizations && { localizations: input.localizations }),
    status: {
      license: input.license,
      embeddable: input.embeddable,
      publicStatsViewable: input.publicStatsViewable,
      privacyStatus,
      publishAt,
      selfDeclaredMadeForKids: madeForKids,
      containsSyntheticMedia,
    },
  };
}
export const registerUploadVideo: ToolRegistrar = (server, { profile }) => {
  server.registerTool(
    "upload_video",
    {
      title: "Upload or resume a video",
      description:
        "Upload a local video. Defaults to private. Repeat the same arguments to resume an interrupted upload.",
      inputSchema: uploadSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (input, ctx) =>
      runTool(async () => {
        const body = metadata(input);
        return media(input.filePath, "video", async (item) => {
          const data = credentials(profile);
          const client = googleClient(data);
          return locked(
            data.profile.channelId + ":" + item.fingerprint,
            Buffer.from(data.key, "hex"),
            (store) =>
              sendVideo(
                item,
                body,
                input.notifySubscribers,
                store,
                async (force) => {
                  if (force) await client.refreshAccessToken();
                  const { token } = await client.getAccessToken();
                  if (!token) throw new Error("Please reconnect Google.");
                  return token;
                },
                ctx.mcpReq.signal,
              ),
          );
        });
      }, toolJson),
  );
};
