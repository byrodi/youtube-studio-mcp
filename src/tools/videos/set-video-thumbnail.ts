import { z } from "zod";
import { runTool, toolJson } from "../../lib/errors.ts";
import { videoIdSchema } from "../../schemas/common.ts";
import { media } from "../../lib/media.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerSetVideoThumbnail: ToolRegistrar = (
  server,
  { clients },
) => {
  server.registerTool(
    "set_video_thumbnail",
    {
      title: "Set a custom video thumbnail",
      description:
        "Replace a thumbnail with a JPEG or PNG inside the configured media folder, up to 50 MiB (2 MiB for Movies). For Shorts, wait for processing to finish.",
      inputSchema: z.strictObject({
        videoId: videoIdSchema,
        imagePath: z.string().min(1),
      }),
    },
    async ({ videoId, imagePath }) =>
      runTool(
        () =>
          media(imagePath, "image", async ({ file, mimeType }) => {
            const res = await clients.data.thumbnails.set({
              videoId,
              media: {
                mimeType,
                body: file.createReadStream({ start: 0, autoClose: false }),
              },
            });
            return { videoId, thumbnails: res.data.items?.[0] };
          }),
        toolJson,
      ),
  );
};
