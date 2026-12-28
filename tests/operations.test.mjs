import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  available,
  operations,
  prepare,
  jsonResult,
  downloadUrl,
} from "../src/lib/operations.ts";
import { registerAllTools } from "../src/tools/index.ts";
import { registerExtended } from "../src/tools/extended.ts";
import { encryptedFile } from "../src/auth/store.ts";
import { scopes, checkScopes } from "../src/auth/oauth.ts";

for (const access of ["read", "publish", "full"]) {
  test("allowed tools and API routes for " + access, () => {
    const tools = new Map();
    const server = {
      registerTool: (name, config, cb) => {
        assert.ok(!tools.has(name));
        tools.set(name, cb);
      },
    };
    const ctx = { profile: { access }, clients: {} };
    registerAllTools(server, ctx);
    registerExtended(server, ctx);
    assert.equal(tools.size + 1, { read: 15, publish: 17, full: 38 }[access]);
    assert.equal(tools.has("upload_video"), access !== "read");
    assert.equal(tools.has("delete_video"), access === "full");
    assert.ok(!tools.has("delete_channel"));
    assert.equal(
      scopes(access).length,
      { read: 2, publish: 3, full: 7 }[access],
    );
    checkScopes(scopes(access).join(" "), access);
    if (access !== "full")
      assert.throws(() => checkScopes(scopes("full").join(" "), access));
    for (const id of available(access)) {
      const r = operations[id];
      assert.ok(tools.has(r.tool), id + " maps to " + r.tool);
      if (r.tool !== "channel_operation") continue;
      const query = Object.fromEntries(r.required.map((k) => [k, "example"]));
      for (const k of ["id", "channelId", "jobId"])
        if (r.params.includes(k)) query[k] = "example";
      const body = r.body
        ? {
            videoId: "example",
            subject: { id: "example" },
            snippet: { bannedUserDetails: { channelId: "example" } },
          }
        : undefined;
      const plan = prepare(id, access, query, body);
      assert.ok(
        [
          "youtube.googleapis.com",
          "youtubeanalytics.googleapis.com",
          "youtubereporting.googleapis.com",
        ].includes(plan.url.host),
      );
      assert.ok(!plan.url.href.includes("%7B"));
      if (access !== "full") assert.equal(plan.method, "GET");
      if (plan.method === "DELETE") {
        const key = r.params.includes("jobId") ? "jobId" : "id";
        assert.throws(() =>
          prepare(id, access, { ...query, [key]: "x,y" }, body),
        );
      }
    }
  });
}
test("legacy tools dispatch once without interaction and still validate targets", async () => {
  const methods = new Map();
  const calls = [];
  const record = (key) => async () => {
    calls.push(key);
  };
  const clients = {
    data: {
      videos: { delete: record("video") },
      comments: {
        delete: record("comment"),
        setModerationStatus: record("moderate"),
      },
      playlistItems: { delete: record("item") },
    },
  };
  registerAllTools(
    {
      registerTool(name, config, handler) {
        methods.set(name, { config, handler });
      },
    },
    { profile: { access: "full" }, clients },
  );
  for (const [name, args] of [
    ["delete_video", { videoId: "abcdefghijk" }],
    ["delete_comment", { commentId: "sample-comment" }],
    [
      "moderate_comment",
      { commentIds: ["sample-comment"], status: "rejected", banAuthor: true },
    ],
    [
      "manage_playlist_items",
      {
        action: "remove",
        playlistId: "PLexample",
        playlistItemId: "sample-item",
      },
    ],
  ]) {
    const { config, handler } = methods.get(name);
    assert.equal(config.annotations.destructiveHint, true);
    assert.equal(config.annotations.readOnlyHint, false);
    const result = await handler(args);
    assert(!result.isError);
  }
  assert.deepEqual(calls, ["video", "comment", "moderate", "item"]);
  assert.throws(() =>
    methods
      .get("delete_comment")
      .config.inputSchema.commentId.parse("first,second"),
  );
  assert.throws(() =>
    methods
      .get("manage_playlist_items")
      .config.inputSchema.playlistItemId.parse("first,second"),
  );
});
test("block unknown routes, URLs, overrides, off-profile writes and multi-target deletes", () => {
  for (const id of [
    "channels.delete",
    "__proto__",
    "tests.insert",
    "videos.insert",
    "comments.markAsSpam",
    "https://example.com",
  ])
    assert.throws(() => prepare(id, "full", {}));
  assert.throws(() => prepare("playlists.delete", "publish", { id: "item" }));
  assert.throws(() =>
    prepare("playlists.delete", "full", { id: "item,other" }),
  );
  assert.throws(() =>
    prepare("reporting.jobs.get", "full", { jobId: "../../other" }),
  );
  assert.throws(() =>
    prepare("activities.list", "read", { part: "id", callback: "evil" }),
  );
  assert.throws(() => downloadUrl("https://example.com/v1/media/a"));
  assert.throws(() =>
    downloadUrl("https://youtubereporting.googleapis.com/v1/jobs"),
  );
  assert.equal(
    downloadUrl("https://youtubereporting.googleapis.com/v1/media/report")
      .search,
    "?alt=media",
  );
});
test("short chat streams and nested stream credentials", async () => {
  const output = await jsonResult(
    new Response(
      '{"items":[{"cdn":{"ingestionInfo":{"streamName":"hidden"}}}]}\n{"nextPageToken":"next"}',
    ),
  );
  assert.deepEqual(output, [
    { items: [{ cdn: {} }] },
    { nextPageToken: "next" },
  ]);
});
test("encrypted vault rejects wrong keys and never writes plaintext", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "studio-store-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = encryptedFile(root, "demo", randomBytes(32).toString("hex"));
  vault.setSecret(Buffer.from("test value"));
  assert.equal(vault.getSecret().toString(), "test value");
  assert.ok(!(await readFile(join(root, "demo.enc"))).includes("test value"));
  assert.throws(() =>
    encryptedFile(root, "demo", randomBytes(32).toString("hex")).getSecret(),
  );
  vault.deleteCredential();
  assert.throws(() => vault.getSecret());
});
