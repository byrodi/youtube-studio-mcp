import { randomUUID } from "node:crypto";
import { open, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { privateDir } from "../auth/store.ts";
import { locked } from "../lib/checkpoint.ts";
import { media, identity } from "../lib/media.ts";
import {
  checkedResponse,
  downloadUrl,
  jsonResult,
  prepare,
  request,
} from "../lib/operations.ts";
import { sendVideo } from "../lib/resumable.ts";
import { studioRoot } from "../platform.ts";
import { uploadSchema, metadata } from "../tools/videos/upload-video.ts";
import { ensureCurrent } from "./accounts.ts";
import { files, routes } from "./catalog.ts";
import type { Verified } from "./google.ts";
import { record, type Query, type Resource } from "./patch.ts";

export function videoArgs(resource: Resource, filePath: string, query: Query) {
  const { snippet, status, ...other } = resource;
  const { selfDeclaredMadeForKids, ...settings } = record(status);
  if (
    query.notifySubscribers !== undefined &&
    !["true", "false"].includes(query.notifySubscribers)
  )
    throw Error("Specify notifySubscribers as a boolean.");
  if (
    Object.keys(query).some((k) => !["part", "notifySubscribers"].includes(k))
  )
    throw Error(
      "Only part and notifySubscribers are supported on video uploads.",
    );
  if (
    query.part &&
    Object.keys(resource).some((k) => !query.part!.split(",").includes(k))
  )
    throw Error("Include all supplied parts, or omit part.");
  for (const name of Object.keys(other))
    if (
      ![
        "localizations",
        "recordingDetails",
        "paidProductPlacementDetails",
        "brandPartner",
      ].includes(name)
    )
      throw Error("Unsupported video upload part.");
  const info = record(snippet);
  if (
    Object.keys(info).some(
      (k) =>
        ![
          "title",
          "description",
          "tags",
          "categoryId",
          "defaultLanguage",
          "defaultAudioLanguage",
        ].includes(k),
    )
  )
    throw Error("Unsupported snippet field for upload.");
  if (
    Object.keys(settings).some(
      (k) =>
        ![
          "privacyStatus",
          "publishAt",
          "containsSyntheticMedia",
          "license",
          "embeddable",
          "publicStatsViewable",
        ].includes(k),
    )
  )
    throw Error("Unsupported status field for upload.");
  return uploadSchema.parse({
    ...other,
    ...info,
    ...settings,
    madeForKids: selfDeclaredMadeForKids,
    filePath,
    notifySubscribers: query.notifySubscribers === "true",
  });
}
export async function video(v: Verified, args: z.infer<typeof uploadSchema>) {
  const body = metadata(args);
  return media(
    args.filePath,
    "video",
    async (item) => {
      ensureCurrent(v.grant);
      return locked(
        v.live.channelId + ":" + item.fingerprint,
        v.key,
        (store) =>
          sendVideo(
            item,
            body,
            args.notifySubscribers,
            store,
            async (force) => {
              ensureCurrent(v.grant);
              return v.bearer(force);
            },
            v.signal,
          ),
        join(studioRoot, "uploads"),
      );
    },
    process.cwd(),
  );
}

export async function upload(
  v: Verified,
  id: string,
  url: URL,
  method: string,
  filePath: string,
  body?: Resource,
) {
  return media(
    filePath,
    files[id]!,
    async (item) => {
      const bytes = await item.file.readFile();
      if (
        bytes.length !== item.size ||
        identity(await item.file.stat()) !== item.fingerprint
      )
        throw Error("Source changed during upload.");
      const boundary = "studio-" + randomUUID();
      const type = body
        ? "multipart/related; boundary=" + boundary
        : item.mimeType;
      const payload = body
        ? Buffer.concat([
            Buffer.from(
              "--" +
                boundary +
                "\r\nContent-Type: application/json; charset=utf-8\r\n\r\n" +
                JSON.stringify(body) +
                "\r\n--" +
                boundary +
                "\r\nContent-Type: " +
                item.mimeType +
                "\r\n\r\n",
            ),
            bytes,
            Buffer.from("\r\n--" + boundary + "--\r\n"),
          ])
        : bytes;
      url.pathname = "/upload" + url.pathname;
      url.searchParams.set("uploadType", body ? "multipart" : "media");
      const auth = await v.bearer();
      ensureCurrent(v.grant);
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": type, Authorization: "Bearer " + auth },
        body: payload,
        redirect: "error",
        signal: AbortSignal.any([v.signal, AbortSignal.timeout(180000)]),
      });
      return jsonResult(await checkedResponse(response, url));
    },
    process.cwd(),
  );
}
export async function report(v: Verified, query: Query) {
  const { url } = prepare(
    "reporting.jobs.reports.get",
    v.grant.access,
    query,
    undefined,
    routes,
  );
  const auth = await v.bearer();
  const info = (await (await request(url, "GET", auth, v.signal)).json()) as {
    downloadUrl?: string;
  };
  if (!info.downloadUrl) throw Error("Report is not available.");
  const res = await request(
    downloadUrl(info.downloadUrl),
    "GET",
    auth,
    v.signal,
  );
  if (!res.body) throw Error("Missing CSV content.");
  const folder = join(studioRoot, "reports");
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
}
