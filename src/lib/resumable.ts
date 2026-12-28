import { UploadLimitExceeded } from "./errors.ts";
import { setTimeout as delay } from "node:timers/promises";
import { identity, type Media } from "./media.ts";
import { digest, type Checkpoint, type Receipt } from "./checkpoint.ts";

export const chunkSize = 8 * 1024 * 1024;
const endpoint = "https://www.googleapis.com/upload/youtube/v3/videos";

export function checkedLocation(raw: string | null) {
  if (!raw) throw new Error("Missing Google upload session.");
  const u = new URL(raw);
  if (
    ![
      "https://www.googleapis.com",
      "https://youtube.googleapis.com",
      "https://upload.youtube.googleapis.com",
    ].includes(u.origin) ||
    u.pathname !== "/upload/youtube/v3/videos" ||
    u.username ||
    u.password ||
    u.hash
  )
    throw new Error("Unexpected Google upload destination.");
  return u.href;
}

export type AuthToken = (force: boolean) => Promise<string>;
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
export async function sendVideo(
  item: Media,
  metadata: object,
  notify: boolean,
  store: Checkpoint,
  getBearer: AuthToken,
  signal?: AbortSignal,
  transport: Transport = fetch,
  wait = (ms: number) => delay(ms, undefined, { signal }),
) {
  const hash = digest(JSON.stringify([metadata, notify]));
  const saved = store.load();
  if (saved && hash !== saved.metadata)
    throw new Error(
      "This file has a different pending or completed upload. Retry with the original metadata or use a new file.",
    );
  if (saved && "done" in saved) return { ...saved.done, alreadyUploaded: true };
  const { size, mimeType, file } = item;
  async function send(
    url: string,
    method: string,
    headers: Record<string, string>,
    body?: BodyInit,
  ) {
    for (const force of [false, true]) {
      signal?.throwIfAborted();
      const bearer = await getBearer(force);
      const timeout = AbortSignal.timeout(180000);
      const res = await transport(url, {
        method,
        headers: { ...headers, Authorization: "Bearer " + bearer },
        body,
        redirect: "manual",
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      if (res.status !== 401 || force) return res;
      await res.body?.cancel();
    }
    throw new Error("Google authorization failed.");
  }
  let location: string;
  let probe = !!saved;
  if (saved) location = checkedLocation(saved.location);
  else {
    const init = await send(
      endpoint +
        "?uploadType=resumable&part=" +
        (Object.keys(metadata)
          .filter((k) =>
            [
              "snippet",
              "status",
              "paidProductPlacementDetails",
              "recordingDetails",
              "brandPartner",
              "localizations",
            ].includes(k),
          )
          .join(",") || "snippet,status") +
        "&notifySubscribers=" +
        notify,
      "POST",
      {
        "Content-Type": "application/json; charset=utf-8",
        "X-Upload-Content-Length": String(size),
        "X-Upload-Content-Type": mimeType,
      },
      JSON.stringify(metadata),
    );
    if (!init.ok) throw await apiFailure(init, true);
    location = checkedLocation(init.headers.get("location"));
    await init.body?.cancel();
    store.save({ metadata: hash, location });
  }
  let offset = 0,
    failures = 0;
  async function retry(res?: Response) {
    signal?.throwIfAborted();
    if (++failures > 5)
      throw new Error("Upload paused. Repeat the same request to resume.");
    const seconds = Number(res?.headers.get("retry-after")) || 0;
    if (seconds > 120)
      throw new Error("Upload paused. Retry after " + seconds + " seconds.");
    await wait(Math.max(seconds * 1000, 1000 * 2 ** (failures - 1)));
    probe = true;
  }
  for (;;) {
    signal?.throwIfAborted();
    const length = probe ? 0 : Math.min(size - offset, chunkSize);
    const buf = Buffer.alloc(length);
    if (length) {
      let n = 0;
      while (n < length) {
        const { bytesRead } = await file.read(buf, n, length - n, offset + n);
        if (!bytesRead) throw new Error("Unexpected end of file.");
        n += bytesRead;
      }
      if (identity(await file.stat()) !== item.fingerprint)
        throw new Error("Source changed during upload.");
    }
    const range = probe
      ? "bytes */" + size
      : "bytes " + offset + "-" + (offset + length - 1) + "/" + size;
    let res;
    try {
      res = await send(
        location,
        "PUT",
        {
          "Content-Type": mimeType,
          "Content-Length": String(length),
          "Content-Range": range,
        },
        buf,
      );
    } catch (e) {
      if (!(
        e instanceof TypeError ||
        (e instanceof Error && e.name === "TimeoutError")
      ))
        throw e;
      await retry();
      continue;
    }
    if (res.status === 200 || res.status === 201) {
      const result = (await res.json()) as {
        id?: string;
        snippet?: { title?: string };
        status?: { privacyStatus?: string; uploadStatus?: string };
      };
      if (!result.id || !/^[\w-]{11}$/.test(result.id))
        throw new Error(
          "Unconfirmed upload. Retry the same request to check status.",
        );
      const done: Receipt = {
        id: result.id,
        title: result.snippet?.title,
        privacyStatus: result.status?.privacyStatus,
        uploadStatus: result.status?.uploadStatus,
        url: "https://youtu.be/" + result.id,
      };
      store.save({ metadata: hash, done });
      return done;
    }
    if ([429, 500, 502, 503, 504].includes(res.status)) {
      await res.body?.cancel();
      await retry(res);
      continue;
    }
    if (res.status === 404 || res.status === 410)
      throw new Error(
        "Session expired. Check YouTube Studio for a completed video before starting with a new copy.",
      );
    if (res.status !== 308) throw await apiFailure(res);
    await res.body?.cancel();
    const received = res.headers.get("range");
    const match = received?.match(/^bytes=0-(\d+)$/i);
    const next = received === null ? 0 : match ? Number(match[1]) + 1 : NaN;
    if (
      !Number.isSafeInteger(next) ||
      next < offset ||
      next > size ||
      (!probe && next > offset + length)
    )
      throw new Error(
        "Invalid upload acknowledgement. Retry to recheck the session.",
      );
    if ((!probe && next === offset) || next === size) {
      await retry(res);
      continue;
    }
    if (next > offset) failures = 0;
    offset = next;
    probe = false;
    const seconds = Number(res.headers.get("retry-after"));
    if (seconds > 120)
      throw new Error("Upload paused. Retry after " + seconds + " seconds.");
    if (seconds > 0) await wait(seconds * 1000);
  }
}
async function apiFailure(res: Response, openingSession = false) {
  const data = (await res.json().catch(() => null)) as {
    error?: { errors?: { reason?: string }[] };
  } | null;
  const reason = data?.error?.errors?.[0]?.reason;
  if (openingSession && res.status === 400 && reason === "uploadLimitExceeded")
    throw new UploadLimitExceeded("YouTube HTTP 400 (uploadLimitExceeded)");
  return new Error(
    "YouTube HTTP " +
      res.status +
      (reason && /^[\w.-]+$/.test(reason) ? " (" + reason + ")" : ""),
  );
}
