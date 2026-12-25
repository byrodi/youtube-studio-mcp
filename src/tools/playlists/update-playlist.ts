import { z } from "zod";
import { runTool, toolJson } from "../../lib/errors.ts";
import { playlistIdSchema } from "../../schemas/common.ts";
import type { ToolRegistrar } from "../types.ts";

export const registerUpdatePlaylist: ToolRegistrar = (server, { clients }) => {
  server.registerTool(
    "update_playlist",
    {
      title: "Update a playlist",
      description:
        "Edit title, description, language, privacy or podcast status. Preserves existing translations. A podcast needs a square cover first.",
      inputSchema: {
        playlistId: playlistIdSchema,
        title: z.string().min(1).max(150).optional(),
        description: z.string().max(5000).optional(),
        defaultLanguage: z.string().min(1).optional(),
        podcastStatus: z.enum(["enabled", "disabled"]).optional(),
        privacyStatus: z.enum(["private", "unlisted", "public"]).optional(),
      },
    },
    async ({
      playlistId,
      title,
      description,
      defaultLanguage,
      podcastStatus,
      privacyStatus,
    }) =>
      runTool(async () => {
        const current = await clients.data.playlists.list({
          id: [playlistId],
          part: ["snippet", "status", "localizations"],
        });
        const existing = current.data.items?.[0];
        if (!existing?.snippet?.title) {
          throw new Error(`Playlist ${playlistId} not found.`);
        }
        const localizations = existing.localizations;
        const translated =
          !!localizations && Object.keys(localizations).length > 0;
        const language = defaultLanguage ?? existing.snippet.defaultLanguage;
        if (translated && !language)
          throw new Error(
            "Set a default language to keep existing translations.",
          );
        const res = await clients.data.playlists.update({
          part: ["snippet", "status", ...(translated ? ["localizations"] : [])],
          requestBody: {
            id: playlistId,
            ...(translated ? { localizations } : {}),
            snippet: {
              title: title ?? existing.snippet.title,
              description: description ?? existing.snippet?.description,
              defaultLanguage: language,
            },
            status: {
              podcastStatus,
              privacyStatus:
                privacyStatus ?? existing.status?.privacyStatus ?? "private",
            },
          },
        });
        return {
          id: res.data.id,
          title: res.data.snippet?.title,
          description: res.data.snippet?.description,
          podcastStatus: res.data.status?.podcastStatus,
          privacyStatus: res.data.status?.privacyStatus,
        };
      }, toolJson),
  );
};
