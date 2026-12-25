import { confirmAction } from "../../lib/confirm.ts";
import { runTool, toolText } from "../../lib/errors.ts";
import { commentIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerDeleteComment: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "delete_comment",
    {
      title: "Delete a comment",
      description:
        "Delete a comment authored by the authenticated user. Channel owners can also delete comments on their videos. Irreversible.",
      annotations: { destructiveHint: true, readOnlyHint: false },
      inputSchema: {
        commentId: commentIdSchema,
      },
    },
    async ({ commentId }) =>
      runTool(
        async () => {
          await confirmAction("Permanently delete this comment", [commentId]);
          await clients.data.comments.delete({ id: commentId });
          return commentId;
        },
        (id) => toolText(`Comment ${id} deleted.`),
      ),
  );
};
