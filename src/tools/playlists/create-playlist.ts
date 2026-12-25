import { z } from "zod";
import { runTool, toolJson } from "../../lib/errors.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerCreatePlaylist: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "create_playlist",
    {
      title: "Create a playlist",
      description: "Create a new playlist on the authenticated channel.",
      inputSchema: {
        title: z.string().min(1).max(150),
        description: z.string().max(5000).optional(),
        privacyStatus: z
          .enum(["private", "unlisted", "public"])
          .default("private"),
        defaultLanguage: z
          .string()
          .optional()
          .describe("BCP-47 language tag, e.g. 'en' or 'es-AR'."),
      },
    },
    async ({ title, description, privacyStatus, defaultLanguage }) =>
      runTool(async () => {
        const res = await clients.data.playlists.insert({
          part: ["snippet", "status"],
          requestBody: {
            snippet: { title, description, defaultLanguage },
            status: { privacyStatus },
          },
        });
        return {
          id: res.data.id,
          title: res.data.snippet?.title,
          privacyStatus: res.data.status?.privacyStatus,
          publishedAt: res.data.snippet?.publishedAt,
        };
      }, toolJson),
  );
};
