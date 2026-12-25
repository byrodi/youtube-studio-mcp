// Exercise the real uploader against a tiny in-process replacement for YouTube.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { media } from "../src/lib/media.ts";
import { locked } from "../src/lib/checkpoint.ts";
import { chunkSize, sendVideo } from "../src/lib/resumable.ts";
import { metadata, uploadSchema } from "../src/tools/videos/upload-video.ts";

const args = uploadSchema.parse({
  filePath: "dusk.mp4",
  title: "Dusk",
  madeForKids: false,
});
const root = await realpath(await mkdtemp(join(tmpdir(), "studio-demo-")));
const key = randomBytes(32);
const size = chunkSize * 3;
let received = 0;
let sessions = 0;
let interrupted = false;
const mib = (bytes) => bytes / 1024 ** 2;
const incomplete = () =>
  new Response(null, {
    status: 308,
    headers: { Range: "bytes=0-" + (received - 1) },
  });

async function simulate(_url, request) {
  if (request.method === "POST") {
    sessions++;
    return new Response(null, {
      headers: {
        Location:
          "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=demo",
      },
    });
  }
  const range = request.headers["Content-Range"];
  if (range.startsWith("bytes */")) {
    console.log("Resume from byte " + received);
    return incomplete();
  }
  if (received === chunkSize && !interrupted) {
    interrupted = true;
    throw new Error("Simulated interruption");
  }
  assert.equal(
    range,
    "bytes " +
      received +
      "-" +
      (received + request.body.length - 1) +
      "/" +
      size,
  );
  received += request.body.length;
  if (received < size) return incomplete();
  return Response.json(
    { id: "demo0000001", status: { privacyStatus: args.privacyStatus } },
    { status: 201 },
  );
}

function upload() {
  return media(
    args.filePath,
    "video",
    (item) =>
      locked(
        item.fingerprint,
        key,
        (store) =>
          sendVideo(
            item,
            metadata(args),
            args.notifySubscribers,
            store,
            async () => "demo",
            undefined,
            simulate,
          ),
        root,
      ),
    root,
  );
}

try {
  const fixture = Buffer.alloc(size);
  fixture.write("ftyp", 4);
  await writeFile(join(root, args.filePath), fixture);
  console.log(
    args.filePath + "  /  " + mib(size) + " MiB  /  " + args.privacyStatus,
  );
  await assert.rejects(upload(), /Simulated interruption/);
  console.log("Interrupted at " + mib(received) + " MiB");
  const receipt = await upload();
  assert.equal(received, size);
  assert.equal(receipt.privacyStatus, "private");
  const repeated = await upload();
  assert.equal(repeated.alreadyUploaded, true);
  assert.equal(repeated.id, receipt.id);
  assert.equal(sessions, 1);
  console.log("Complete  /  " + mib(received) + " MiB  /  1 session");
  console.log("Retry reused the saved receipt.");
} finally {
  await rm(root, { recursive: true, force: true });
}
