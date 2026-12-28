import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
  mkdir,
  readdir,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { McpServer } from "@modelcontextprotocol/server";

const dir = await mkdtemp(join(tmpdir(), "studio v2 "));
const root = join(dir, "state");
process.env.YOUTUBE_STUDIO_HOME = root;
process.env.YOUTUBE_STUDIO_KEY = randomBytes(32).toString("hex");
delete process.env.YOUTUBE_STUDIO_PROFILE;
after(() => rm(dir, { recursive: true, force: true }));
beforeEach(() => rm(root, { recursive: true, force: true }));
const {
  saveGrant,
  registry,
  resolveChannel,
  listAccounts,
  forget,
  login,
  ensureCurrent,
  parseDesktop,
  application,
} = await import("../src/studio/accounts.ts");
const { setup } = await import("../src/studio/setup.ts");
const { begin, permissions, checkGrant, verify } =
  await import("../src/studio/google.ts");
const { studioServer } = await import("../src/studio/server.ts");
const { perform, execute } = await import("../src/studio/api.ts");
const { routes, allowed, describe, lookup } =
  await import("../src/studio/catalog.ts");
const { mergeUpdate } = await import("../src/studio/patch.ts");
const { prepare } = await import("../src/lib/operations.ts");
const { videoArgs } = await import("../src/studio/transfer.ts");
const { media } = await import("../src/lib/media.ts");

const sampleJSON = JSON.stringify({
  installed: {
    client_id: "sample.apps.googleusercontent.com",
    client_secret: "private-test-app",
    project_id: "test",
  },
});
const app = parseDesktop(sampleJSON);
const a = {
  account: "one@example.com",
  subject: "uid1",
  channelId: "UC" + "a".repeat(22),
  handle: "@alpha",
  title: "Same",
  access: "read",
  memberships: false,
};
const b = {
  ...a,
  channelId: "UC" + "b".repeat(22),
  handle: "@beta",
  access: "full",
};
const shared = { ...b, account: "two@example.com", subject: "uid2" };
const signal = AbortSignal.timeout(60000);
const add = (g) => saveGrant(app, g, "fake-refresh-" + g.channelId);
const session = (g) => ({
  grant: g,
  live: { ...g, uploads: "UU" + g.channelId.slice(2) },
  signal,
  bearer: async () => "test",
  key: Buffer.from(login(g).key, "hex"),
});
function stubGoogle(t, channels, handler) {
  t.mock.method(OAuth2Client.prototype, "getAccessToken", async function () {
    return { token: this.credentials.refresh_token };
  });
  t.mock.method(OAuth2Client.prototype, "getTokenInfo", async (token) => {
    const g = channels.find((c) => token === "fake-refresh-" + c.channelId);
    return { scopes: permissions(g.access, g.memberships), aud: app.clientId };
  });
  t.mock.method(globalThis, "fetch", async (raw, init) => {
    const url = new URL(raw);
    assert.equal(url.host, "youtube.googleapis.com");
    const g = channels.find(
      (c) =>
        init.headers.Authorization === "Bearer fake-refresh-" + c.channelId,
    );
    if (
      url.pathname.endsWith("/channels") &&
      url.searchParams.get("maxResults") === "2"
    )
      return Response.json({
        items: [
          {
            id: g.override ?? g.channelId,
            snippet: { title: g.title, customUrl: g.handle },
            contentDetails: {
              relatedPlaylists: { uploads: "UU" + g.channelId.slice(2) },
            },
          },
        ],
      });
    return handler(url, init, g);
  });
}
function tools(t, metadata = new Map()) {
  const handlers = new Map();
  t.mock.method(McpServer.prototype, "registerTool", (name, cfg, run) => {
    assert(!handlers.has(name));
    metadata.set(name, cfg.annotations);
    handlers.set(name, async (args) => {
      const result = await run(cfg.inputSchema.parse(args), {
        mcpReq: { signal },
      });
      if (result.isError) throw Error(result.content[0].text);
      return JSON.parse(result.content[0].text);
    });
  });
  studioServer();
  return handlers;
}
test("accounts group verified emails, share a channel safely and require a unique selector", async () => {
  assert.equal(registry().channels.length, 0);
  assert.throws(() => resolveChannel({}), /connect_account/);
  const x = add(a);
  assert.equal(resolveChannel({}).id, x.id);
  const y = add(b);
  assert.throws(() => resolveChannel({}), /Specify channel/);
  assert.throws(
    () => resolveChannel({ account: a.account }),
    /Specify channel/,
  );
  assert.throws(() => resolveChannel({ channel: "Same" }), /Ambiguous/);
  assert.equal(resolveChannel({ channel: "@ALPHA" }).id, x.id);
  assert.equal(
    resolveChannel({ channel: "https://www.youtube.com/@alpha/videos" }).id,
    x.id,
  );
  assert.equal(
    resolveChannel({
      channel: "https://studio.youtube.com/channel/" + a.channelId,
    }).id,
    x.id,
  );
  assert.throws(() =>
    resolveChannel({ channel: "https://example.com/@alpha" }),
  );
  assert.throws(() =>
    resolveChannel({ channel: "https://youtube.com/c/alpha" }),
  );
  const z = add(shared);
  assert.equal(login(y).key, login(z).key);
  assert.throws(
    () => resolveChannel({ channel: b.channelId }),
    /account email/,
  );
  assert.equal(
    resolveChannel({ channel: "@beta", account: shared.account }).id,
    z.id,
  );
  assert.deepEqual(
    listAccounts().map((g) => g.channels.length),
    [2, 1],
  );
  assert.throws(() => add(a), /already exists/);
  assert.throws(
    () => add({ ...a, account: "different@example.com" }),
    /identity changed/,
  );
  assert(!JSON.stringify(listAccounts()).includes("uid2"));
  const catalog = await readFile(join(root, "accounts.json"), "utf8");
  assert.doesNotMatch(
    catalog,
    /fake-refresh|clientSecret|private-test-app|\.apps\.googleusercontent/,
  );
  for (const name of (await readdir(root)).filter((n) => n.endsWith(".enc")))
    assert.doesNotMatch(
      await readFile(join(root, name), "utf8"),
      /fake-refresh|private-test-app/,
    );
  const upgraded = saveGrant(
    app,
    { ...a, access: "publish" },
    "replacement",
    x.id,
  );
  assert.throws(() => ensureCurrent(x));
  assert.throws(() => login(x));
  assert.equal(login(upgraded).refresh, "replacement");
  assert.throws(() => saveGrant(app, a, "lost", x.id), /changed/);
  forget([z, upgraded]);
  assert.equal(resolveChannel({}).id, y.id);
  forget([y]);
  assert.equal(registry().channels.length, 0);
  assert.equal(application().clientId, app.clientId);
});
test("local edits cannot change the permissions stored with a grant", async () => {
  const x = add(a);
  const file = join(root, "accounts.json");
  const data = registry();
  data.channels[0].access = "full";
  await writeFile(file, JSON.stringify(data));
  assert.throws(() => login(resolveChannel({})), /changed/);
  assert.throws(() => ensureCurrent(x), /changed/);
  await writeFile(file, "invalid");
  assert.throws(registry, /safely/);
});
test("Desktop app, state, PKCE, nonce, least privilege and membership opt-in", async () => {
  assert.throws(() => parseDesktop('{"web":{}}'));
  const first = await begin(app, "http://127.0.0.1:1234/", {
    access: "read",
    memberships: false,
    identityOnly: false,
  });
  const url = new URL(first.location);
  assert.equal(url.origin, "https://accounts.google.com");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("state"), first.state);
  assert(url.searchParams.get("nonce").length > 30);
  assert(!url.searchParams.has("client_secret"));
  assert(!url.searchParams.get("scope").includes("youtube.upload"));
  assert.equal(permissions("full", false).length, 6);
  assert.equal(permissions("full", true).length, 7);
  assert.throws(() => checkGrant(permissions("read"), "publish"));
  assert.throws(() => checkGrant([...permissions("full"), "drive"], "full"));
  assert.doesNotThrow(() =>
    checkGrant(["openid", "email", ...permissions("read")], "read"),
  );
});
test("the wizard header and favicon use the same embedded project avatar", async (t) => {
  const session = await setup({});
  t.after(session.close);
  const page = await fetch(session.url);
  assert.equal(page.status, 200);
  const html = await page.text();
  const data = await readFile(
    new URL("../docs/images/avatar.svg", import.meta.url),
    "base64",
  );
  const src = "data:image/svg+xml;base64," + data;
  assert.ok(
    html.includes('rel="icon" type="image/svg+xml" href="' + src + '"'),
  );
  assert.ok(html.includes('<img src="' + src + '"'));
  assert.doesNotMatch(html, /__STUDIO_ICON__/);
});
test("wizard rejects foreign requests, checks state once, stores only after local confirmation and handles Brand Accounts", async (t) => {
  let counter = 0;
  const start = async (_, redirect, { identityOnly, access, memberships }) => {
    assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const state = "state-" + ++counter;
    return {
      state,
      location: "https://accounts.google.com/fake",
      finish: async () =>
        identityOnly
          ? { identity: { account: a.account, subject: a.subject } }
          : {
              channel: {
                channelId: a.channelId,
                title: a.title,
                handle: a.handle,
                access,
                memberships,
              },
              refresh: "secret-test-only",
            },
    };
  };
  const session = await setup({}, start);
  t.after(session.close);
  const { origin, hash } = new URL(session.url);
  const api = (args, key = hash.slice(1), from = origin) =>
    fetch(origin + "/setup", {
      method: "POST",
      headers: {
        "x-setup-key": key,
        "Content-Type": "application/json",
        Origin: from,
      },
      body: JSON.stringify(args),
    });
  const post = async (args) => {
    const r = await api(args);
    assert.equal(r.status, 200);
    const txt = await r.text();
    assert.doesNotMatch(
      txt,
      /private-test-app|secret-test-only|clientSecret|refresh/,
    );
    return JSON.parse(txt);
  };
  const status = () => post({ action: "status" });
  const cb = (q) => fetch(origin + "/?" + q, { redirect: "manual" });
  assert.equal((await api({ action: "status" }, "wrong")).status, 403);
  assert.equal(
    (await api({ action: "status" }, hash.slice(1), "https://example.com"))
      .status,
    403,
  );
  assert.equal((await status()).stage, "client");
  assert.equal((await api({ action: "client", json: "{}" })).status, 400);
  await post({ action: "client", json: sampleJSON });
  await post({ action: "signin", access: "read", memberships: true });
  for (const query of [
    "state=other&code=ok",
    "state=state-1&state=state-1&code=ok",
  ])
    assert.equal((await cb(query)).status, 403);
  assert.equal((await cb("state=state-1&error=access_denied")).status, 303);
  assert.match((await status()).error, /declined/);
  await post({ action: "signin", access: "publish", memberships: false });
  assert.equal((await cb("state=state-2&code=ok")).status, 303);
  assert.equal((await cb("state=state-2&code=ok")).status, 403);
  assert.equal((await status()).stage, "identity");
  assert.equal((await api({ action: "confirm" })).status, 400);
  await post({ action: "identity" });
  assert.equal((await cb("state=state-3&code=ok")).status, 303);
  assert.equal((await status()).stage, "confirm");
  assert.equal(registry().channels.length, 0);
  assert.equal((await post({ action: "confirm" })).stage, "done");
  assert.equal(resolveChannel({}).access, "publish");
  assert.equal(application().clientId, app.clientId);
  const next = await setup({ expected: resolveChannel({}) }, start);
  t.after(next.close);
  const u = new URL(next.url);
  const info = await (
    await fetch(u.origin + "/setup", {
      method: "POST",
      headers: {
        "x-setup-key": u.hash.slice(1),
        "Content-Type": "application/json",
        Origin: u.origin,
      },
      body: '{"action":"status"}',
    })
  ).json();
  assert.equal(info.stage, "signin");
  assert.equal(info.locked, true);
  assert.equal(info.expected, a.channelId);
});
test("all 98 operations have one named tool, a fixed Google route and shared access checks", (t) => {
  const metadata = new Map();
  const handlers = tools(t, metadata);
  assert.equal(handlers.size, 111);
  assert.equal(Object.keys(routes).length, 98);
  for (const [id, r] of Object.entries(routes)) {
    assert(handlers.has(describe(id).tool), id);
    const hints = metadata.get(r.tool);
    assert.equal(
      hints.readOnlyHint,
      r.method === "GET" && id !== "reporting.media.download",
      id,
    );
    if (
      r.method === "DELETE" ||
      r.method === "PUT" ||
      id.endsWith(".transition") ||
      [
        "watermarks.unset",
        "comments.setModerationStatus",
        "videos.reportAbuse",
        "abuseReports.insert",
        "liveChatBans.insert",
      ].includes(id)
    )
      assert.equal(hints.destructiveHint, true, id);
    if (allowed(id, a)) assert.equal(r.method, "GET");
    if (allowed(id, { ...a, access: "publish" }) && r.method !== "GET")
      assert(["videos.insert", "thumbnails.set"].includes(id));
    if (id.startsWith("members")) assert(!allowed(id, b));
    assert(allowed(id, { ...b, memberships: true }));
    if (id === "reporting.media.download") continue;
    const q = Object.fromEntries(r.required.map((k) => [k, "target"]));
    const body = r.body
      ? {
          videoId: "target",
          subject: { id: "target" },
          snippet: { bannedUserDetails: { channelId: "target" } },
        }
      : undefined;
    const { url, method } = prepare(id, "full", q, body, routes);
    assert.match(
      url.hostname,
      /^(youtube|youtubeanalytics|youtubereporting)\.googleapis\.com$/,
    );
    if (method === "DELETE" || id.endsWith(".transition")) {
      const target = id === "reporting.jobs.delete" ? "jobId" : "id";
      assert.throws(() =>
        prepare(id, "full", { ...q, [target]: "x,y" }, body, routes),
      );
    }
  }
  for (const name of [
    "disconnect_account",
    "disconnect_channel",
    "revoke_access",
    "execute_operation",
  ]) {
    assert.equal(metadata.get(name).readOnlyHint, false, name);
    assert.equal(metadata.get(name).destructiveHint, true, name);
  }
  for (const id of [
    "channels.delete",
    "__proto__",
    "constructor",
    "tests.insert",
    "https://example.org",
  ])
    assert.throws(() => lookup(id));
});
test("named and universal deletes share channel checks and dispatch once without interaction", async (t) => {
  add(a);
  add(b);
  const sent = [];
  stubGoogle(t, [a, b], async (url, init, g) => {
    const id = url.searchParams.get("id");
    assert.equal(g.channelId, b.channelId);
    if (init.method === "GET")
      return Response.json({
        items: [
          {
            id,
            snippet: { channelId: id === "wrong" ? a.channelId : b.channelId },
          },
        ],
      });
    sent.push([init.method, id]);
    return new Response(null, { status: 204 });
  });
  const h = tools(t);
  const named = h.get("delete_video");
  const direct = (channel, id) =>
    h.get("execute_operation")({
      operation: "videos.delete",
      channel,
      query: { id },
    });
  await assert.rejects(named({ id: "missing" }), /Specify channel/);
  await assert.rejects(
    named({ channel: a.handle, id: "read" }),
    /Requires full/,
  );
  await assert.rejects(direct(a.handle, "read"), /Requires full/);
  await assert.rejects(
    named({ channel: b.handle, id: "wrong" }),
    /another channel/,
  );
  await assert.rejects(direct(b.handle, "wrong"), /another channel/);
  await assert.rejects(
    named({ channel: b.handle, id: "first,second" }),
    /target ID/,
  );
  assert.deepEqual(sent, []);
  await named({ channel: b.handle, id: "first" });
  await direct(b.handle, "second");
  assert.deepEqual(sent, [
    ["DELETE", "first"],
    ["DELETE", "second"],
  ]);
});
test("moderation validates the status and target on both routes", async (t) => {
  add(b);
  const sent = [];
  stubGoogle(t, [b], async (url, init) => {
    sent.push([
      init.method,
      url.searchParams.get("id"),
      url.searchParams.get("banAuthor"),
    ]);
    return new Response(null, { status: 204 });
  });
  const h = tools(t);
  await assert.rejects(
    h.get("moderate_comment")({
      id: "one",
      moderationStatus: "published",
      banAuthor: true,
    }),
    /rejection|rejected/,
  );
  await assert.rejects(
    h.get("execute_operation")({
      operation: "comments.setModerationStatus",
      query: { id: "one,two", moderationStatus: "rejected" },
    }),
    /target ID/,
  );
  await h.get("moderate_comment")({
    id: "one",
    moderationStatus: "rejected",
    banAuthor: true,
  });
  assert.deepEqual(sent, [["POST", "one", "true"]]);
});
test("disconnect and revoke keep other accounts and use no interactive server prompt", async (t) => {
  add(a);
  add(b);
  add(shared);
  const h = tools(t);
  let revocations = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://oauth2.googleapis.com/revoke");
    assert.equal(init.method, "POST");
    revocations++;
    return new Response(null, { status: 200 });
  });
  await h.get("disconnect_channel")({ channel: a.channelId });
  assert.equal(registry().channels.length, 2);
  assert.equal(revocations, 0);
  await h.get("revoke_access")({ channel: b.channelId, account: b.account });
  assert.equal(revocations, 1);
  assert.deepEqual(
    registry().channels.map((g) => g.account),
    [shared.account],
  );
  await h.get("disconnect_account")({ account: shared.account });
  assert.equal(registry().channels.length, 0);
  assert.equal(revocations, 1);
});
test("two simultaneous requests use different OAuth credentials, IDs and uploads playlists", async (t) => {
  add(a);
  add(b);
  const received = [];
  stubGoogle(t, [a, b], async (url, _, g) => {
    assert.equal(
      url.searchParams.get("playlistId"),
      "UU" + g.channelId.slice(2),
    );
    received.push(g.channelId);
    if (g === a) await new Promise((r) => setTimeout(r, 25));
    return Response.json({ handle: g.handle });
  });
  const handlers = tools(t);
  const result = await Promise.all(
    [a, b].map((g) => handlers.get("list_videos")({ channel: g.channelId })),
  );
  assert.deepEqual(
    result.map((r) => r.result.handle),
    [a.handle, b.handle],
  );
  assert.equal(received.length, 2);
  assert.equal(result[1].connection.channelId, b.channelId);
  await assert.rejects(
    handlers.get("delete_video")({ channel: a.channelId, id: "x" }),
    /Requires full/,
  );
  await assert.rejects(
    handlers.get("execute_operation")({
      channel: a.channelId,
      operation: "videos.delete",
      query: { id: "x" },
    }),
    /Requires full/,
  );
  await assert.rejects(handlers.get("get_channel")({}), /Specify channel/);
  assert.equal(received.length, 2);
});
test("a refreshed token returning a different live channel cannot write", async (t) => {
  add(b);
  stubGoogle(t, [{ ...b, override: a.channelId }], () =>
    assert.fail("unexpected write"),
  );
  await assert.rejects(
    execute({}, "videos.delete", { query: { id: "x" } }, signal),
    /different channel/,
  );
});
test("named and universal updates preserve omitted video data and reject cross-channel writes", async (t) => {
  add(b);
  const writes = [];
  stubGoogle(t, [b], async (url, init, g) => {
    if (init.method === "GET")
      return Response.json({
        items: [
          {
            id: "x",
            snippet: {
              channelId: g.channelId,
              title: "old",
              description: "kept",
              categoryId: "22",
              tags: ["a"],
              thumbnails: {},
            },
          },
        ],
      });
    assert.equal(url.searchParams.get("part"), "snippet");
    writes.push(JSON.parse(init.body));
    return Response.json({ id: "x" });
  });
  const toolsByName = tools(t);
  const resource = { id: "x", snippet: { title: "next" } };
  await toolsByName.get("update_video")({ resource });
  await toolsByName.get("execute_operation")({
    operation: "videos.update",
    resource,
  });
  assert.deepEqual(writes[0], {
    id: "x",
    snippet: {
      title: "next",
      description: "kept",
      categoryId: "22",
      tags: ["a"],
    },
  });
  assert.deepEqual(writes[0], writes[1]);
  await assert.rejects(
    toolsByName.get("execute_operation")({
      operation: "watermarks.unset",
      query: { channelId: a.channelId },
    }),
    /authorized channel/,
  );
  await assert.rejects(
    toolsByName.get("create_post")({
      resource: { snippet: { channelId: a.channelId, textDisplay: "no" } },
    }),
    /mismatch/,
  );
  assert.equal(writes.length, 2);
});
test("patching translations, channel branding, scheduling and playlist position preserves writable values", () => {
  const locales = {
    de: { title: "Hallo" },
    fr: { title: "Salut", description: "Texte" },
  };
  const updated = mergeUpdate(
    "playlists",
    { id: "p", snippet: { title: "old" }, localizations: locales },
    { id: "p", localizations: { fr: { title: "Bonjour" } } },
  );
  assert.equal(updated.snippet.title, "old");
  assert.equal(updated.localizations.fr.description, "Texte");
  assert.deepEqual(updated.localizations.de, locales.de);
  const channel = mergeUpdate(
    "channels",
    {
      id: a.channelId,
      brandingSettings: {
        channel: { title: "read-only", country: "GB", keywords: "kept" },
        image: {},
      },
    },
    { brandingSettings: { channel: { description: "new" } } },
  );
  assert.deepEqual(channel.brandingSettings, {
    channel: { country: "GB", keywords: "kept", description: "new" },
  });
  assert.throws(() =>
    mergeUpdate(
      "videos",
      { id: "v", status: { privacyStatus: "public" } },
      { status: { publishAt: "2099-01-01T00:00:00Z" } },
    ),
  );
  assert.equal(
    mergeUpdate(
      "playlistItems",
      { id: "i", snippet: { position: 9 } },
      { contentDetails: { note: "x" } },
    ).snippet.position,
    9,
  );
});
test("local paths outside the old inbox work for multipart and raw media, with safe upload defaults", async (t) => {
  const v = session(add(b));
  const folder = join(dir, "unrelated folder");
  await mkdir(folder);
  const path = join(folder, "a.png");
  await writeFile(path, Buffer.from("89504e470d0a1a0a000000", "hex"));
  await assert.rejects(media("file:///example.png", "image", () => null));
  await assert.rejects(media("https://example.com/a.png", "image", () => null));
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.match(url.pathname, /^\/upload\/youtube\/v3\//);
    requests.push([url.searchParams.get("uploadType"), Buffer.from(init.body)]);
    return Response.json({ ok: true });
  });
  await perform(v, "channelBanners.insert", { filePath: path });
  await perform(v, "playlistImages.update", {
    filePath: path,
    resource: { id: "cover" },
  });
  await perform(v, "posts.imageUpload", { filePath: path });
  assert.deepEqual(
    requests.map((r) => r[0]),
    ["media", "multipart", "media"],
  );
  assert.equal(requests[0][1].length, 11);
  assert.match(requests[1][1].toString(), /"id":"cover"/);
  const parsed = videoArgs(
    { snippet: { title: "Title" }, status: { selfDeclaredMadeForKids: false } },
    "/clip.mp4",
    {},
  );
  assert.equal(parsed.privacyStatus, "private");
  assert.equal(parsed.notifySubscribers, false);
  assert.throws(() =>
    videoArgs({ snippet: { title: "Title" }, status: {} }, "/clip.mp4", {}),
  );
});
test("disconnecting during a request fails closed before dispatch", async (t) => {
  const g = add(b);
  stubGoogle(t, [b], () => assert.fail());
  const v = await verify(g, signal);
  forget([g]);
  await assert.rejects(
    perform(v, "playlists.insert", { resource: { snippet: { title: "No" } } }),
    /disconnected/,
  );
});
test("a completed upload remains idempotent after reconnection with another Google email", async (t) => {
  const path = join(dir, "original.mp4");
  await writeFile(path, Buffer.from("000000206674797069736f6d", "hex"));
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (raw, init) => {
    ++calls;
    const url = new URL(raw);
    assert.equal(url.host, "www.googleapis.com");
    if (init.method === "POST") {
      assert.equal(url.searchParams.get("notifySubscribers"), "false");
      const meta = JSON.parse(init.body);
      assert.equal(meta.status.privacyStatus, "private");
      assert.equal(meta.status.selfDeclaredMadeForKids, false);
      return new Response(null, {
        headers: {
          location:
            "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test",
        },
      });
    }
    assert.equal(init.method, "PUT");
    return Response.json({
      id: "abcdefghijk",
      status: { privacyStatus: "private" },
    });
  });
  const first = session(add(b));
  const args = {
    filePath: path,
    resource: {
      snippet: { title: "Sample" },
      status: { selfDeclaredMadeForKids: false },
    },
  };
  const receipt = await perform(first, "videos.insert", args);
  forget([first.grant]);
  const next = session(add(shared));
  const repeated = await perform(next, "videos.insert", args);
  assert.equal(repeated.id, receipt.id);
  assert.equal(repeated.alreadyUploaded, true);
  assert.equal(calls, 2);
  assert.notDeepEqual(session(add(a)).key, next.key);
});
test("membership opt-in and monetary reports cannot be requested with read grants", async (t) => {
  const v = session(add(a));
  t.mock.method(globalThis, "fetch", () =>
    assert.fail("no request should be sent"),
  );
  await assert.rejects(
    perform(v, "analytics.reports.query", {
      query: {
        metrics: "estimatedRevenue",
        startDate: "2026-03-01",
        endDate: "2026-03-31",
      },
    }),
    /full/,
  );
  await assert.rejects(perform(v, "members.list", {}), /Insufficient/);
  await assert.rejects(
    perform(v, "analytics.reports.query", {
      query: { ids: "channel==" + b.channelId },
    }),
    /connected channel/,
  );
});
test("Google channel verification fails closed for wrong audience, lost scopes and malformed responses", async (t) => {
  const g = add(a);
  t.mock.method(OAuth2Client.prototype, "getAccessToken", async () => ({
    token: "dummy",
  }));
  let info = { scopes: permissions("read"), aud: "other" };
  t.mock.method(OAuth2Client.prototype, "getTokenInfo", async () => info);
  t.mock.method(globalThis, "fetch", async () => Response.json({ items: [] }));
  await assert.rejects(verify(g, signal), /mismatch/);
  info = { scopes: [], aud: app.clientId };
  await assert.rejects(verify(g, signal), /declined/);
  info = { scopes: permissions("read"), aud: app.clientId };
  await assert.rejects(verify(g, signal), /exactly one/);
});
test("two rapid edits preserve recently changed tags across named and universal calls", async (t) => {
  add(b);
  const old = {
    channelId: b.channelId,
    title: "T",
    description: "initial",
    categoryId: "22",
    tags: ["old"],
  };
  const tags = ["new", "alpha"];
  let reads = 0;
  const writes = [];
  stubGoogle(t, [b], async (_, init) => {
    if (init.method === "GET") {
      reads++;
      const snippet = reads <= 2 ? old : { ...old, tags: [...tags].reverse() };
      return Response.json({ items: [{ id: "sample123", snippet }] });
    }
    const body = JSON.parse(init.body);
    writes.push(body);
    return Response.json(body);
  });
  const handlers = tools(t);
  await handlers.get("update_video")({
    resource: { id: "sample123", snippet: { tags } },
  });
  await handlers.get("execute_operation")({
    operation: "videos.update",
    resource: { id: "sample123", snippet: { description: "new description" } },
  });
  assert.equal(reads, 3);
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].snippet.tags, [...tags].reverse());
  assert.equal(writes[1].snippet.description, "new description");
  assert.equal(writes[1].snippet.title, "T");
});
test("an unresolved or cancelled metadata read cannot proceed to an update", async () => {
  const { readForEdit } = await import("../src/studio/patch.ts");
  const history = { expires: Date.now() + 1000, fingerprint: "different" };
  let reads = 0;
  const stale = async () => {
    reads++;
    return { snippet: { tags: ["old"] } };
  };
  await assert.rejects(
    readForEdit(stale, history, signal, [0, 0]),
    /No update was sent/,
  );
  assert.equal(reads, 3);
  await assert.rejects(
    readForEdit(stale, history, AbortSignal.abort(), [0]),
    /abort/i,
  );
  assert.equal(reads, 3);
});
test("the edit lock covers the same video across grants and leaves unrelated videos available", async () => {
  const { editVideo } = await import("../src/studio/patch.ts");
  const first = session(add(b)),
    second = session(add(shared));
  await editVideo(first, "test", async () => {
    await assert.rejects(
      editVideo(second, "test", async () => assert.fail("same video raced")),
      /already in progress/,
    );
    const other = await editVideo(second, "other", async () => ({
      id: "other",
    }));
    assert.equal(other.id, "other");
    return { id: "test", snippet: { title: "Example", tags: ["sample"] } };
  });
  const result = await editVideo(second, "test", async (previous) => {
    assert(previous.fingerprint && previous.expires > Date.now());
    return { id: "test" };
  });
  assert.equal(result.id, "test");
});
