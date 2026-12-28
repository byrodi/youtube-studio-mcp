import { constants } from "node:fs";
import { lstat, open, type FileHandle } from "node:fs/promises";
import { inbox, windows } from "../platform.ts";
import { basename, extname, resolve, isAbsolute } from "node:path";

export { inbox };
const mime: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".srt": "application/octet-stream",
  ".vtt": "text/vtt",
  ".sbv": "application/octet-stream",
};
export type Media = {
  file: FileHandle;
  size: number;
  mimeType: string;
  fingerprint: string;
};
type Kind =
  "video" | "image" | "caption" | "banner" | "watermark" | "playlist" | "post";

function validHeader(ext: string, h: Buffer) {
  switch (ext) {
    case ".gif":
      return /^GIF8[79]a/.test(h.toString("ascii", 0, 6));
    case ".webp":
      return (
        h.toString("ascii", 0, 4) === "RIFF" &&
        h.toString("ascii", 8, 12) === "WEBP"
      );
    case ".png":
      return h.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
    case ".jpg":
    case ".jpeg":
      return h[0] === 255 && h[1] === 216 && h[2] === 255;
    case ".webm":
      return h.readUInt32BE() === 0x1a45dfa3;
    case ".mp4":
    case ".mov":
    case ".m4v":
      return h.toString("latin1", 4, 8) === "ftyp";
    case ".vtt":
      return /^WEBVTT/.test(h.toString().trimStart());
    case ".srt":
    case ".sbv":
      return /^(?:\d+\s+)?\d+:\d\d:\d\d[.,]\d+/.test(h.toString().trimStart());
    default:
      return false;
  }
}
export async function media<T>(
  path: string,
  kind: Kind,
  use: (item: Media) => Promise<T>,
  root = inbox,
) {
  if (
    !path ||
    /[\x00-\x1f]/.test(path) ||
    (/^[a-z][a-z+.-]*:/i.test(path) &&
      !(windows && /^[a-z]:[\\/]/i.test(path))) ||
    /^(?:\\\\|\/\/)/.test(path)
  ) {
    throw new Error(
      "Provide a local file path. URLs and UNC paths are unsupported.",
    );
  }
  const name = basename(path);
  const target = isAbsolute(path) ? resolve(path) : resolve(root, path);
  if (!name || (windows && name.includes(":")))
    throw new Error("Invalid media filename.");
  const ext = extname(name).toLowerCase();
  const mimeType = mime[ext];
  const imageLimit = {
    image: 50,
    banner: 6,
    watermark: 1,
    playlist: 50,
    post: 16,
    video: 0,
    caption: 0,
  }[kind];
  if (
    imageLimit &&
    kind !== "post" &&
    !["image/jpeg", "image/png"].includes(mimeType ?? "")
  )
    throw new Error("Use a JPEG or PNG file.");
  if (
    !mimeType ||
    !(kind === "caption"
      ? [".srt", ".vtt", ".sbv"].includes(ext)
      : mimeType.startsWith((imageLimit ? "image" : kind) + "/"))
  )
    throw new Error("Unsupported file extension.");
  if (windows && /^(con|prn|aux|nul|com[0-9]|lpt[0-9])\./i.test(name))
    throw new Error("Reserved device name.");
  const before = await lstat(target);
  if (!before.isFile() || before.nlink !== 1)
    throw new Error("Choose a regular file, not a link.");
  const file = await open(
    target,
    windows
      ? constants.O_RDONLY
      : constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const st = await file.stat();
    if (
      !st.isFile() ||
      st.nlink !== 1 ||
      before.dev !== st.dev ||
      before.ino !== st.ino ||
      !st.size
    )
      throw new Error("Expected a regular file without links.");
    if (imageLimit && st.size > imageLimit * 1024 * 1024)
      throw new Error("Image exceeds " + imageLimit + " MiB.");
    if (kind === "caption" && st.size > 20 * 1024 * 1024)
      throw new Error("Caption exceeds 20 MiB.");
    if (kind === "video" && st.size > 256 * 1024 ** 3)
      throw new Error("Video exceeds 256 GiB.");
    const header = Buffer.alloc(Math.min(st.size, 512));
    await file.read(header, 0, header.length, 0);
    if (header.length < 8 || !validHeader(ext, header))
      throw new Error("File header does not match the media format.");
    return await use({
      file,
      size: st.size,
      mimeType,
      fingerprint: identity(st),
    });
  } finally {
    await file.close();
  }
}
export function identity(st: {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}) {
  return [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(":");
}
