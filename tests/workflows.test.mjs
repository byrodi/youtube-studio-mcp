import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, realpath, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { OAuth2Client } from "google-auth-library";

// Exercise real handlers with an isolated home, fake tokens and local fixtures.
const root = await realpath(await mkdtemp(join(tmpdir(), "studio-fixtures-")));
after(() => rm(root, { recursive: true, force: true }));
for (const name of [
  "HOME",
  "USERPROFILE",
  "LOCALAPPDATA",
  "XDG_STATE_HOME",
  "YOUTUBE_STUDIO_MEDIA_DIR",
])
  process.env[name] = root;
process.env.YOUTUBE_STUDIO_KEY = randomBytes(32).toString("hex");
const { registerExtended } = await import("../src/tools/extended.ts");
const { saveLogin, stateDir } = await import("../src/auth/store.ts");
const profile = {
  id: randomUUID(),
  channelId: "UC" + "a".repeat(22),
  title: "Test",
  access: "full",
};
function handlers(data) {
  const tools = {};
  registerExtended(
    {
      registerTool: (name, config, cb) => {
        tools[name] = cb;
      },
    },
    { profile, clients: { data } },
  );
  return tools;
}
const take = async (input) => {
  const data = [];
  for await (const chunk of input) data.push(chunk);
  return Buffer.concat(data);
};
test("insert and replace a playlist image using distinct Google request bodies", async () => {
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  await writeFile(join(root, "art.png"), png);
  const calls = [];
  const record = async ({ media, ...args }) => {
    assert.deepEqual(await take(media.body), png);
    assert.equal(media.mimeType, "image/png");
    calls.push(args);
    return { data: { id: "image" } };
  };
  const { set_playlist_image: cover } = handlers({
    playlistImages: { insert: record, update: record },
  });
  const imagePath = "art.png";
  assert.ok(!(await cover({ imagePath, playlistId: "PLtest" })).isError);
  assert.ok(!(await cover({ imagePath, imageId: "image" })).isError);
  assert.ok(
    (await cover({ imagePath, imageId: "image", playlistId: "PLtest" }))
      .isError,
  );
  assert.deepEqual(calls, [
    {
      part: ["snippet"],
      requestBody: { snippet: { playlistId: "PLtest", type: "hero" } },
    },
    { requestBody: { id: "image" } },
  ]);
});
test("change draft status with or without a timed replacement caption", async () => {
  const content = "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nStudio\n";
  await writeFile(join(root, "track.vtt"), content);
  const seen = [];
  const { update_caption: update } = handlers({
    captions: {
      update: async ({ media, requestBody }) => {
        seen.push([
          requestBody.id,
          requestBody.snippet.isDraft,
          media && (await take(media.body)).toString(),
        ]);
        return { data: { id: "track" } };
      },
    },
  });
  assert.ok((await update({ captionId: "track" })).isError);
  assert.ok(!(await update({ captionId: "track", isDraft: false })).isError);
  assert.ok(
    !(
      await update({ captionId: "track", isDraft: true, filePath: "track.vtt" })
    ).isError,
  );
  assert.deepEqual(seen, [
    ["track", false, undefined],
    ["track", true, content],
  ]);
});
test("a report follows the job's authenticated media URL and saves a local CSV", async (t) => {
  assert.ok(stateDir.startsWith(root));
  saveLogin({
    profile,
    key: randomBytes(32).toString("hex"),
    clientId: "test",
    clientSecret: "dummy",
    refresh: "test",
  });
  t.mock.method(OAuth2Client.prototype, "getAccessToken", async () => ({
    token: "sample",
  }));
  const base = "https://youtubereporting.googleapis.com/v1";
  const csv = "date,views\n20261001,10\n";
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    urls.push(url.href);
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer sample");
    return urls.length === 1
      ? Response.json({ downloadUrl: base + "/media/sample" })
      : new Response(csv);
  });
  const { download_report } = handlers({});
  const result = await download_report(
    { jobId: "job", reportId: "report" },
    { mcpReq: { signal: new AbortController().signal } },
  );
  assert.ok(!result.isError, result.content[0].text);
  assert.deepEqual(urls, [
    base + "/jobs/job/reports/report",
    base + "/media/sample?alt=media",
  ]);
  const { path, bytes } = JSON.parse(result.content[0].text);
  assert.ok(path.startsWith(join(stateDir, "reports")));
  assert.equal(bytes, csv.length);
  assert.equal(await readFile(path, "utf8"), csv);
});

test("renaming a playlist keeps translations, privacy and the original language", async () => {
  const { registerUpdatePlaylist } =
    await import("../src/tools/playlists/update-playlist.ts");
  const translations = { fr: { title: "Musique" } };
  let sent;
  const playlists = {
    list: async ({ part }) => {
      assert.ok(part.includes("localizations"));
      return {
        data: {
          items: [
            {
              snippet: { title: "Old", defaultLanguage: "en" },
              status: { privacyStatus: "unlisted" },
              localizations: translations,
            },
          ],
        },
      };
    },
    update: async (args) => {
      sent = args;
      return { data: args.requestBody };
    },
  };
  let update;
  registerUpdatePlaylist(
    { registerTool: (n, c, h) => (update = h) },
    { clients: { data: { playlists } } },
  );
  const res = await update({
    playlistId: "PLexample",
    title: "New",
    podcastStatus: "enabled",
  });
  assert.ok(!res.isError, res.content[0].text);
  assert.ok(sent.part.includes("localizations"));
  assert.deepEqual(sent.requestBody.localizations, translations);
  assert.equal(sent.requestBody.snippet.defaultLanguage, "en");
  assert.equal(sent.requestBody.snippet.title, "New");
  assert.deepEqual(sent.requestBody.status, {
    privacyStatus: "unlisted",
    podcastStatus: "enabled",
  });
});
test("applying a banner makes one upload without overwriting channel metadata", async () => {
  await writeFile(
    join(root, "banner.jpg"),
    Buffer.from("ffd8ff0000000000", "hex"),
  );
  let uploaded = false;
  const { set_channel_art } = handlers({
    channelBanners: {
      insert: async ({ media }) => {
        await take(media.body);
        uploaded = true;
        return { data: {} };
      },
    },
  });
  assert.ok(
    !(await set_channel_art({ imagePath: "banner.jpg", kind: "banner" }))
      .isError,
  );
  assert.ok(uploaded);
});
test("moderation retains replies and rejects misleading relevance or spam filters", async () => {
  const { registerListCommentThreads } =
    await import("../src/tools/comments/list-comment-threads.ts");
  const { prepare } = await import("../src/lib/operations.ts");
  assert.throws(() =>
    prepare("commentThreads.list", "full", {
      part: "snippet",
      moderationStatus: "likelySpam",
    }),
  );
  let list;
  const reply = {
    id: "reply",
    snippet: { textDisplay: "question", moderationStatus: "heldForReview" },
  };
  const commentThreads = {
    list: async () => ({
      data: { items: [{ replies: { comments: [reply] } }] },
    }),
  };
  registerListCommentThreads(
    { registerTool: (n, c, h) => (list = h) },
    { clients: { data: { commentThreads } } },
  );
  const args = { channelId: "UCexample", moderationStatus: "heldForReview" };
  assert.ok((await list({ ...args, order: "relevance" })).isError);
  const result = await list(args);
  assert.equal(
    JSON.parse(result.content[0].text).items[0].replies[0].moderationStatus,
    "heldForReview",
  );
});
