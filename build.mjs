import { readFile } from "node:fs/promises";
import { build } from "esbuild";

// Keep both notices with standalone copies of the bundled server.
const notices = await Promise.all(
  ["LICENSE", "THIRD_PARTY_NOTICES"].map((file) => readFile(file, "utf8")),
);
await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/youtube.cjs",
  platform: "node",
  format: "cjs",
  target: "node24",
  bundle: true,
  external: ["@napi-rs/keyring"],
  banner: { js: "#!/usr/bin/env node" },
  footer: { js: "/*!\n" + notices.join("\n") + "*/" },
  legalComments: "eof",
  minify: false,
  sourcemap: false,
});
