import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { studioCatalog } from "./scripts/shared-catalog.mjs";
import { html, icon } from "./src/studio/view.ts";

// Keep both notices with standalone copies of the bundled server.
const notices = await Promise.all(
  ["LICENSE", "THIRD_PARTY_NOTICES"].map((file) => readFile(file, "utf8")),
);
const options = {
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
};
await build({
  ...options,
  entryPoints: ["src/index.ts"],
  outfile: "dist/youtube.cjs",
});
await build({
  ...options,
  entryPoints: ["src/shared/main.ts"],
  outfile: "dist/youtube-shared.cjs",
  define: { STUDIO_CATALOG: JSON.stringify(await studioCatalog()) },
});
