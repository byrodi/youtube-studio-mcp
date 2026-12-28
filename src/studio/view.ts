import { readFileSync } from "node:fs";

// The wizard and MCP clients can display the same mark offline.
export const icon =
  "data:image/svg+xml;base64," +
  readFileSync(
    new URL("../../docs/images/avatar.svg", import.meta.url),
    "base64",
  );
export const html = readFileSync(
  new URL("./setup.html", import.meta.url),
  "utf8",
).replaceAll("__STUDIO_ICON__", icon);
