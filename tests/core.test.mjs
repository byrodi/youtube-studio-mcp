import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  writeFile,
  rm,
  symlink,
  link,
  readFile,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, randomBytes } from "node:crypto";
import { loopback, checkScopes, scopes } from "../src/auth/oauth.ts";
import { keychain } from "../src/auth/store.ts";
import { locked } from "../src/lib/checkpoint.ts";
import { media } from "../src/lib/media.ts";
import { sendVideo, checkedLocation, chunkSize } from "../src/lib/resumable.ts";
import { metadata, uploadSchema } from "../src/tools/videos/upload-video.ts";
import { operations } from "../src/tools/extended.ts";

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "youtube-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return (await import("node:fs/promises")).realpath(dir);
}
test("OAuth rejects wrong state, duplicate state and paths before accepting the real callback", async (t) => {
  const cb = await loopback("expected");
  t.after(cb.close);
  for (const q of [
    "?state=wrong&code=x",
    "?state=expected&state=wrong&code=x",
    "other?state=expected&code=x",
  ])
    assert.equal((await fetch(cb.redirectUri + q)).status, 400);
  assert.equal(
    (await fetch(cb.redirectUri + "?state=expected&code=ok")).status,
    200,
  );
  assert.equal(await cb.code, "ok");
});
test("refuse missing or unexpected scopes, no channel delete or generic destination", () => {
  assert.equal(scopes().length, 7);
  checkScopes(scopes().reverse().join(" "));
  assert.throws(() => checkScopes(scopes().slice(1).join(" ")));
  assert.throws(() => checkScopes([...scopes(), "other"].join(" ")));
  assert.ok(!Object.values(operations).includes("DELETE channels"));
  assert.ok(!Object.hasOwn(operations, "channels.delete"));
});
test("Credential storage round trip with ephemeral data", () => {
  const vault = keychain("com.github.byrodi.youtube-test." + randomUUID());
  const data = {
    profile: {
      id: randomUUID(),
      channelId: "UC" + "a".repeat(22),
      title: "local",
      access: "read",
    },
    key: "a".repeat(64),
    clientId: "example",
    clientSecret: "dummy",
    refresh: "fake",
  };
  try {
    vault.save(data);
    assert.deepEqual(vault.load(), data);
  } finally {
    vault.remove();
  }
  assert.throws(() => vault.load());
});
test("private by default, reject remote URLs and invalid schedules", () => {
  const args = { title: "Test", filePath: "clip.mp4", madeForKids: false };
  const parsed = uploadSchema.parse(args);
  assert.equal(metadata(parsed).status.privacyStatus, "private");
  assert.equal(parsed.notifySubscribers, false);
  assert.throws(() =>
    uploadSchema.parse({ ...args, fileUrl: "https://example.com" }),
  );
  assert.throws(() =>
    metadata({ ...parsed, publishAt: "2020-01-01T00:00:00Z" }),
  );
  assert.throws(() =>
    metadata({
      ...parsed,
      privacyStatus: "public",
      publishAt: "2099-01-01T00:00:00Z",
    }),
  );
  assert.throws(() => metadata({ ...parsed, description: "я".repeat(3000) }));
});
test("reject paths, symlinks, hardlinks, invalid media and oversized thumbnails", async (t) => {
  const root = await temp(t);
  const bytes = Buffer.from("000000206674797069736f6d", "hex");
  await writeFile(join(root, "file.mp4"), bytes);
  await symlink("file.mp4", join(root, "link.mp4")).catch(async (err) => {
    if (err.code !== "EPERM" || process.platform !== "win32") throw err;
    await symlink(root, join(root, "link.mp4"), "junction");
  });
  await writeFile(join(root, "fake.mp4"), "not a video");
  await writeFile(join(root, "big.png"), Buffer.alloc(2097153));
  const read = (name, kind = "video") =>
    media(name, kind, async (i) => i.size, root);
  assert.equal(await read("file.mp4"), bytes.length);
  for (const name of [
    "../file.mp4",
    "link.mp4",
    "fake.mp4",
    "file.txt",
    "https://example.org/file.mp4",
  ])
    await assert.rejects(read(name));
  await assert.rejects(read("big.png", "watermark"));
  await link(join(root, "file.mp4"), join(root, "other.mp4"));
  await assert.rejects(read("file.mp4"));
});
test("Google session allowlist", () => {
  for (const bad of [
    "http://www.googleapis.com/upload/youtube/v3/videos",
    "https://example.org/upload/youtube/v3/videos",
    "https://www.googleapis.com/other",
    "https://www.googleapis.com@localhost/upload/youtube/v3/videos",
  ])
    assert.throws(() => checkedLocation(bad));
});
const url =
  "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=testsecret";
const begin = () =>
  new Response(null, { status: 200, headers: { location: url } });
const ack = (n) =>
  new Response(null, { status: 308, headers: { Range: "bytes=0-" + (n - 1) } });
const success = () =>
  Response.json(
    { id: "12345678901", status: { privacyStatus: "private" } },
    { status: 201 },
  );
const token = async () => "dummy";
const noWait = async () => {};
async function fixture(t) {
  const root = await temp(t);
  const file = Buffer.alloc(chunkSize + 73, 1);
  file.write("ftyp", 4);
  await writeFile(join(root, "clip.mp4"), file);
  return { root, use: (fn) => media("clip.mp4", "video", fn, root) };
}
test("process restart uses encrypted progress, probes before resuming and returns receipt on repeat", async (t) => {
  const { root, use } = await fixture(t);
  const key = randomBytes(32);
  const run = (send, meta = {}) =>
    use((item) =>
      locked(
        "same upload",
        key,
        (store) =>
          sendVideo(item, meta, false, store, token, undefined, send, noWait),
        root,
      ),
    );
  let i = 0;
  await assert.rejects(
    run(async (u, r) => {
      if (i++ === 0) {
        assert.equal(r.method, "POST");
        return begin();
      }
      if (i === 2) {
        assert.equal(r.body.length, chunkSize);
        return ack(chunkSize);
      }
      throw new Error("test interruption");
    }),
    /test interruption/,
  );
  const checkpoint = (await readdir(root)).find((s) => s.length === 64);
  assert.ok(checkpoint);
  assert.equal(
    Buffer.from(
      await readFile(join(root, checkpoint), "utf8"),
      "base64",
    ).includes("testsecret"),
    false,
  );
  let count = 0;
  const receipt = await run(async (u, r) => {
    assert.equal(u, url);
    assert.equal(r.method, "PUT");
    if (count++ === 0) {
      assert.match(r.headers["Content-Range"], /^bytes \*\//);
      return ack(chunkSize);
    }
    assert.equal(r.body.length, 73);
    return success();
  });
  assert.equal(receipt.id, "12345678901");
  assert.equal((await run(() => assert.fail())).alreadyUploaded, true);
  await assert.rejects(
    run(() => assert.fail(), { title: "changed" }),
    /different/,
  );
  await locked(
    "same upload",
    key,
    async () => {
      await assert.rejects(
        locked("same upload", key, async () => assert.fail(), root),
        /busy/,
      );
    },
    root,
  );
});
test("503 and network interruption trigger probes, partial bytes resume, 401 refreshes", async (t) => {
  const { use } = await fixture(t);
  let state,
    count = 0;
  const store = { load: () => state, save: (s) => (state = s) };
  const result = await use((item) =>
    sendVideo(
      item,
      {},
      true,
      store,
      async (force) => (force ? "new" : "old"),
      undefined,
      async (u, r) => {
        assert.equal(r.redirect, "manual");
        switch (count++) {
          case 0:
            return begin();
          case 1:
            return new Response(null, { status: 503 });
          case 2:
            throw new TypeError("network");
          case 3:
            assert.match(r.headers["Content-Range"], /^bytes \*/);
            return ack(1000);
          case 4:
            assert.match(r.headers["Content-Range"], /^bytes 1000-/);
            return new Response(null, { status: 401 });
          case 5:
            assert.equal(r.headers.Authorization, "Bearer new");
            return success();
          default:
            assert.fail();
        }
      },
      noWait,
    ),
  );
  assert.equal(result.id, "12345678901");
});
test("expired grants explain how to reconnect without exposing credentials", async () => {
  const { formatGoogleError } = await import("../src/lib/errors.ts");
  const message = formatGoogleError({
    response: { data: { error: "invalid_grant" } },
    message: "secret",
  });
  assert.match(message, /youtube.cjs auth/);
  assert.ok(!message.includes("secret"));
});
