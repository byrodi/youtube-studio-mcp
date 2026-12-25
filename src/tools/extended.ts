import { z } from "zod";
import { credentials, privateDir, stateDir } from "../auth/store.ts";
import { googleClient } from "../auth/oauth.ts";
import { runTool, toolJson } from "../lib/errors.ts";
import { confirmAction } from "../lib/confirm.ts";
import { media, type Media } from "../lib/media.ts";
import {
  operations,
  available,
  prepare,
  request,
  jsonResult,
  downloadUrl,
} from "../lib/operations.ts";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ToolRegistrar } from "./types.ts";
export { operations };

export const registerExtended: ToolRegistrar = (
  server,
  { profile, clients },
) => {
  const mode = profile?.access ?? "read",
    ids = available(mode);
  const list = ids.filter((id) => operations[id]?.tool === "channel_operation");
  async function bearer() {
    const { token } = await googleClient(credentials(profile)).getAccessToken();
    if (!token) throw new Error("Reconnect Google.");
    return token;
  }
  server.registerTool(
    "describe_operation",
    {
      description:
        "List API operations for this profile, or inspect a method before calling it. Includes v3 data and live, analytics.* and reporting.*. Returns the tool, query names, required parameters and resource fields.",
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: {
        operation: z.string().optional(),
        prefix: z.string().optional(),
      },
    },
    async ({ operation, prefix }) =>
      runTool(async () => {
        if (!operation) return ids.filter((i) => i.startsWith(prefix ?? ""));
        if (!ids.includes(operation))
          throw new Error("Operation unavailable for this profile.");
        return { operation, ...operations[operation] };
      }, toolJson),
  );
  server.registerTool(
    "channel_operation",
    {
      description:
        "Call a listed method. Use describe_operation first. Supply query values as strings, including path IDs. Use resource for the JSON body. Live chat streamList returns a short batch, resume with pageToken. For reporting use jobId and reportId.",
      inputSchema: z.strictObject({
        operation: z.enum(list as [string, ...string[]]),
        query: z.record(z.string(), z.string()).default({}),
        resource: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: {
        destructiveHint: mode === "full",
        readOnlyHint: mode !== "full",
      },
    },
    async ({ operation, query, resource }, ctx) =>
      runTool(async () => {
        const { url, method, confirmId } = prepare(
          operation,
          mode,
          query,
          resource,
        );
        if (confirmId) await confirmAction(operation, [confirmId]);
        return jsonResult(
          await request(
            url,
            method,
            await bearer(),
            ctx.mcpReq.signal,
            resource,
          ),
        );
      }, toolJson),
  );

  server.registerTool(
    "download_report",
    {
      description:
        "Download an existing YouTube Reporting bulk CSV by jobId and reportId into this profile’s local reports folder. Does not publish or edit YouTube content.",
      inputSchema: {
        jobId: z.string().regex(/^[\w-]+$/),
        reportId: z.string().regex(/^[\w-]+$/),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (query, ctx) =>
      runTool(async () => {
        const { url } = prepare("reporting.jobs.reports.get", mode, query);
        const auth = await bearer(),
          signal = ctx.mcpReq.signal;
        const info = (await (
          await request(url, "GET", auth, signal)
        ).json()) as { downloadUrl?: string };
        if (!info.downloadUrl) throw new Error("Report is not available.");
        const res = await request(
          downloadUrl(info.downloadUrl),
          "GET",
          auth,
          signal,
        );
        if (!res.body) throw new Error("Missing CSV content.");
        privateDir(stateDir);
        const folder = join(stateDir, "reports");
        privateDir(folder);
        const path = join(folder, "report-" + randomUUID() + ".csv");
        const file = await open(path, "wx", 0o600);
        try {
          await file.writeFile(res.body);
          return { path, bytes: (await file.stat()).size };
        } catch (e) {
          await file.close();
          await rm(path, { force: true });
          throw e;
        } finally {
          await file.close();
        }
      }, toolJson),
  );
  if (mode !== "full") return;
  const upload = ({ file, mimeType }: Media) => ({
    mimeType,
    body: file.createReadStream({ start: 0, autoClose: false }),
  });
  server.registerTool(
    "set_playlist_image",
    {
      description:
        "Upload a square JPEG or PNG as a playlist cover. Supply playlistId to create a cover or the current imageId from playlistImages.list to replace one.",
      inputSchema: {
        playlistId: z
          .string()
          .regex(/^PL[\w-]+$/)
          .optional(),
        imagePath: z.string().min(1),
        imageId: z.string().min(1).optional(),
      },
    },
    async ({ playlistId, imagePath, imageId }) =>
      runTool(
        () =>
          media(imagePath, "playlist", async (item) => {
            if (Boolean(playlistId) === Boolean(imageId))
              throw new Error("Specify exactly one of playlistId or imageId.");
            const api = clients.data.playlistImages;
            if (imageId) {
              // YouTube rejects both part and snippet on replacement.
              return (
                await api.update({
                  requestBody: { id: imageId },
                  media: upload(item),
                })
              ).data;
            }
            return (
              await api.insert({
                part: ["snippet"],
                requestBody: { snippet: { playlistId, type: "hero" } },
                media: upload(item),
              })
            ).data;
          }),
        toolJson,
      ),
  );
  server.registerTool(
    "update_caption",
    {
      description:
        "Replace a timed subtitle file, change its draft status, or both.",
      inputSchema: {
        captionId: z.string().min(1),
        isDraft: z.boolean().optional(),
        filePath: z.string().optional(),
      },
    },
    async ({ captionId, isDraft, filePath }) =>
      runTool(async () => {
        if (!filePath && isDraft === undefined)
          throw new Error("Provide a caption file or draft status.");
        const update = async (item?: Media) =>
          (
            await clients.data.captions.update({
              part: ["snippet"],
              requestBody: { id: captionId, snippet: { isDraft } },
              media: item ? upload(item) : undefined,
            })
          ).data;
        return filePath ? media(filePath, "caption", update) : update();
      }, toolJson),
  );
  server.registerTool(
    "set_channel_art",
    {
      description:
        "Set channel banner or video watermark from a local JPEG or PNG in the configured media folder.",
      inputSchema: z.strictObject({
        imagePath: z.string(),
        kind: z.enum(["banner", "watermark"]),
      }),
    },
    async ({ imagePath, kind }) =>
      runTool(
        () =>
          media(imagePath, kind, async ({ file, mimeType }) => {
            if (!profile) throw new Error("Connect Google first.");
            const data = clients.data;
            const image = {
              mimeType,
              body: file.createReadStream({ start: 0, autoClose: false }),
            };
            if (kind === "watermark") {
              await data.watermarks.set({
                channelId: profile.channelId,
                requestBody: {
                  timing: { type: "offsetFromStart", offsetMs: "0" },
                },
                media: image,
              });
            } else {
              // The upload applies the banner directly. A second channels.update
              // would overwrite unrelated branding values.
              await data.channelBanners.insert({ media: image });
            }
            return { updated: kind, channelId: profile.channelId };
          }),
        toolJson,
      ),
  );
};
