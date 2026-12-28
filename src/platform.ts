import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { execFile } from "node:child_process";

export const windows = process.platform === "win32";
export const mac = process.platform === "darwin";
export const profileName = process.env.YOUTUBE_STUDIO_PROFILE ?? "default";
if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(profileName))
  throw new Error(
    "Use 1–48 lowercase letters, numbers, underscores or hyphens for the profile.",
  );

function absolute(input: string | undefined, fallback: string) {
  if (!input) return fallback;
  if (!isAbsolute(input))
    throw new Error("A configured folder must be an absolute path.");
  return resolve(input);
}
const base = mac
  ? join(homedir(), "Library", "Application Support")
  : windows
    ? absolute(process.env.LOCALAPPDATA, join(homedir(), "AppData", "Local"))
    : absolute(process.env.XDG_STATE_HOME, join(homedir(), ".local", "state"));
// Separate namespace from both v1 and the personal installation.
export const studioRoot = absolute(
  process.env.YOUTUBE_STUDIO_HOME,
  join(base, "youtube-studio-mcp", "v2"),
);
export const stateDir = join(
  base,
  "YouTube Studio MCP",
  "profile-" + profileName,
);
export const inbox = absolute(
  process.env.YOUTUBE_STUDIO_MEDIA_DIR,
  join(homedir(), mac ? "Movies" : "Videos", "YouTube"),
);

export function openBrowser(url: string) {
  if (new URL(url).origin !== "https://accounts.google.com")
    throw new Error("Unexpected consent destination.");
  const manual = () =>
    console.error(
      "Open this one-time consent URL in a browser on the same host. Keep it private.\n" +
        url,
    );
  if (process.env.YOUTUBE_STUDIO_NO_BROWSER === "1") return manual();
  const app = mac ? "/usr/bin/open" : windows ? "rundll32.exe" : "xdg-open";
  execFile(
    app,
    windows ? ["url.dll,FileProtocolHandler", url] : [url],
    { windowsHide: true },
    (err) => {
      if (err) manual();
    },
  ).unref();
}
