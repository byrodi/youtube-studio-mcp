import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { html, icon } from "./src/studio/view.ts";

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
  plugins: [
    {
      name: "embed-setup",
      setup(builder) {
        builder.onLoad({ filter: /[\\/]studio[\\/]view\.ts$/ }, () => ({
          contents: `export const html = ${JSON.stringify(html)}, icon = ${JSON.stringify(icon)};`,
          loader: "js",
        }));
      },
    },
  ],
  external: ["@napi-rs/keyring"],
  banner: { js: "#!/usr/bin/env node" },
  footer: { js: "/*!\n" + notices.join("\n") + "*/" },
  legalComments: "eof",
  minify: false,
  sourcemap: false,
});
