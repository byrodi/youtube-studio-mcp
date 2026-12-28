import { routes } from "../src/studio/catalog.ts";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const sources = [
  ["youtube", "v3", ""],
  ["youtubeanalytics", "v2", "analytics."],
  ["youtubereporting", "v1", "reporting."],
];
const special = {
  "videos.insert": "upload_video",
  "videos.delete": "delete_video",
  "thumbnails.set": "set_video_thumbnail",
  "comments.delete": "delete_comment",
  "comments.setModerationStatus": "moderate_comment",
  "playlistItems.delete": "manage_playlist_items",
  "captions.insert": "upload_caption",
  "captions.update": "update_caption",
  "captions.download": "download_caption",
  "playlistImages.insert": "set_playlist_image",
  "playlistImages.update": "set_playlist_image",
  "channelBanners.insert": "set_channel_art",
  "watermarks.set": "set_channel_art",
  "reporting.media.download": "download_report",
};
const skip = {
  "comments.markAsSpam": "Retired by Google. Use moderate_comment.",
  "tests.insert":
    "Internal test resource without a documented creator workflow.",
};
// These fields are mandatory even when discovery omits the required flag.
const mandatory = {
  "analytics.groupItems.list": ["groupId"],
  "analytics.groupItems.delete": ["id"],
  "analytics.groups.delete": ["id"],
  "videoTrainability.get": ["id"],
};
const endpoints = {},
  exclusions = {},
  sections = [];
for (const [host, version, prefix] of sources) {
  const url =
    "https://" + host + ".googleapis.com/$discovery/rest?version=" + version;
  const doc = process.env.DISCOVERY_DIR
    ? JSON.parse(
        await readFile(join(process.env.DISCOVERY_DIR, host + ".json"), "utf8"),
      )
    : await fetch(url, { signal: AbortSignal.timeout(20000) }).then((r) => {
        if (!r.ok) throw Error("Discovery HTTP " + r.status);
        return r.json();
      });
  if (
    doc.rootUrl !== "https://" + host + ".googleapis.com/" ||
    doc.version !== version
  )
    throw Error("Unexpected discovery source");
  const rows = [];
  function visit(resource) {
    for (const m of Object.values(resource.methods ?? {})) {
      const id =
        prefix +
        m.id
          .slice(m.id.indexOf(".") + 1)
          .replace(
            "youtube.v3.liveChat.messages.stream",
            "liveChatMessages.streamList",
          );
      const reason =
        skip[id] ??
        (id.startsWith("thirdPartyLinks.")
          ? "No creator OAuth scopes listed. Linking tokens are outside this server’s trust boundary."
          : null);
      if (reason) {
        exclusions[id] = reason;
        rows.push([id, "—", reason]);
        continue;
      }
      const access = ["videos.insert", "thumbnails.set"].includes(id)
        ? "publish"
        : m.httpMethod === "GET" &&
            m.scopes?.some(
              (s) =>
                s.endsWith("/youtube.readonly") ||
                s.endsWith("/yt-analytics.readonly"),
            )
          ? "read"
          : "full";
      const tool = special[id] ?? "channel_operation";
      if (m.supportsMediaUpload && !special[id])
        throw Error("Unhandled upload " + id);
      const params = Object.entries(m.parameters ?? {}).filter(
        ([n, v]) =>
          !n.startsWith("onBehalfOf") &&
          !v.description?.startsWith("Unsupported on "),
      );
      const schema = m.request?.$ref;
      endpoints[id] = {
        method: m.httpMethod,
        path: m.path,
        access,
        tool,
        params: params.map(([k]) => k).sort(),
        required: params
          .filter(
            ([name, v]) =>
              v.required ||
              mandatory[id]?.includes(name) ||
              /(^Required[.:]|required: true)/i.test(v.description ?? ""),
          )
          .map(([k]) => k)
          .sort(),
        ...(schema
          ? {
              body: schema,
              fields:
                id === "playlistImages.update"
                  ? ["id"]
                  : Object.keys(doc.schemas[schema]?.properties ?? {}).sort(),
            }
          : {}),
      };
      rows.push([
        id,
        access,
        "`" + (routes[id]?.tool ?? "Review new method") + "`",
      ]);
    }
    for (const c of Object.values(resource.resources ?? {})) visit(c);
  }
  visit(doc);
  sections.push(
    "## [" +
      doc.title.replace(/ v[0-9]+$/, "") +
      " " +
      version +
      "](" +
      url +
      ")\n\n| Method | Minimum access | Entry point or exclusion |\n| --- | --- | --- |\n" +
      rows
        .sort()
        .map((row) => "| " + row.join(" | ") + " |")
        .join("\n"),
  );
  console.log(doc.title, doc.revision, rows.length);
}
const sorted = Object.entries(endpoints).sort(([a], [b]) => (a < b ? -1 : 1));
const json =
  "{\n" +
  sorted
    .map(
      ([name, route]) =>
        "  " + JSON.stringify(name) + ": " + JSON.stringify(route),
    )
    .join(",\n") +
  "\n}\n";
const text =
  "# YouTube API coverage\n\n" +
  sorted.length +
  " mapped Discovery methods, " +
  Object.keys(exclusions).length +
  " explicit exclusions. There are also five documented pilot methods outside Discovery for a total of 98 callable operations. All methods use the same permission checks in their named tool and in `execute_operation`. This inventory measures route coverage. It does not imply live verification of every operation or feature parity with the Studio website. Access depends on Google permissions, eligibility and quotas. Partner delegation parameters are excluded.\n\nUse `describe_operation` for the available parameters and request fields. Live chat streaming returns one short server stream per call. Continue with the last page token. For large reports use `download_report` with the job and report IDs.\n\n[Google retirement notice for comments.markAsSpam](https://developers.google.com/youtube/data/revision_history) · [Run the comparison](../scripts/coverage.mjs) with `npm run api:check`. To review catalog changes run `node scripts/coverage.mjs --write` locally and inspect the diff before committing. Runtime tools use the checked-in table only.\n\n" +
  "## [Posts pilot](https://developers.google.com/youtube/data/reference/rest/v3/posts)\n\nRequires an approved Google Cloud project. Post comment threads can be queried with `postId`. Posts publish immediately.\n\n| Method | Minimum access | Entry point |\n| --- | --- | --- |\n" +
  Object.entries(routes)
    .filter(([id]) => id.startsWith("posts."))
    .map(([id, r]) => "| " + id + " | " + r.access + " | `" + r.tool + "` |")
    .join("\n") +
  "\n\n" +
  sections.join("\n\n") +
  "\n";
for (const [file, data] of [
  ["src/operations.json", json],
  ["docs/api.md", text],
]) {
  if (process.argv.includes("--write")) await writeFile(file, data);
  else if (data !== (await readFile(file, "utf8")))
    throw Error(
      file + " differs from live discovery. Review changes manually.",
    );
}
console.log(
  sorted.length,
  "mapped,",
  Object.keys(exclusions).length,
  "excluded",
);
