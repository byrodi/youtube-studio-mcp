import { confirmAction } from "../../lib/confirm.ts";
import { runTool, toolText } from "../../lib/errors.ts";
import { videoIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerDeleteVideo: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "delete_video",
    {
      title: "Delete a video",
      description:
        "Permanently delete a video from the authenticated channel. Irreversible.",
      annotations: { destructiveHint: true, readOnlyHint: false },
      inputSchema: {
        videoId: videoIdSchema,
      },
    },
    async ({ videoId }) =>
      runTool(
        async () => {
          await confirmAction("Permanently delete this video", [videoId]);
          await clients.data.videos.delete({ id: videoId });
          return videoId;
        },
        (id) => toolText(`Video ${id} deleted.`),
      ),
  );
};
