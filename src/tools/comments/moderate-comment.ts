import { confirmAction } from "../../lib/confirm.ts";
import { z } from "zod";
import { runTool, toolText } from "../../lib/errors.ts";
import { commentIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerModerateComment: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "moderate_comment",
    {
      title: "Moderate a comment",
      description:
        "Set the moderation status of one or more comments. Only available to the channel owner on their own videos.",
      annotations: { destructiveHint: true, readOnlyHint: false },
      inputSchema: {
        commentIds: z
          .array(commentIdSchema)
          .min(1)
          .max(50)
          .describe("Comment IDs to moderate (up to 50)."),
        status: z
          .enum(["heldForReview", "published", "rejected"])
          .describe("Target moderation status."),
        banAuthor: z
          .boolean()
          .optional()
          .describe(
            "When status='rejected', also ban the comment author from commenting on the channel.",
          ),
      },
    },
    async ({ commentIds, status, banAuthor }) =>
      runTool(
        async () => {
          if (banAuthor && status !== "rejected")
            throw new Error("Banning requires rejection.");
          if (status === "rejected")
            await confirmAction(
              banAuthor ? "Reject comments and ban authors" : "Reject comments",
              commentIds,
            );
          await clients.data.comments.setModerationStatus({
            id: commentIds,
            moderationStatus: status,
            banAuthor,
          });
          return commentIds.length;
        },
        (count) =>
          toolText(
            `Moderation status set to "${status}" on ${count} comment(s).`,
          ),
      ),
  );
};
