import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { registerGetTopVideos } from "../src/tools/analytics/get-top-videos.ts";

// Only the Google clients are simulated. The example runs the real MCP handler.
const videos = [
  ["sample00001", "Build a tiny synth", 18420, 34600, 113, 312, 981],
  ["sample00002", "Inside the studio", 12760, 19300, 91, 178, 638],
  ["sample00003", "Make a drum loop", 8310, 9800, 71, 96, 379],
];
if (process.argv.includes("--serve")) {
  const clients = {
    analytics: {
      reports: {
        async query({ metrics, sort, maxResults }) {
          const fields = ["video", ...metrics.split(",")];
          const index = fields.indexOf(sort.slice(1));
          const rows = videos.map(([id, , ...values]) => [id, ...values]);
          return {
            data: {
              columnHeaders: fields.map((name) => ({ name })),
              rows: rows
                .sort((a, b) => b[index] - a[index])
                .slice(0, maxResults),
            },
          };
        },
      },
    },
    data: {
      videos: {
        async list({ id }) {
          return {
            data: {
              items: videos
                .filter((v) => id.includes(v[0]))
                .map(([id, title]) => ({ id, snippet: { title } })),
            },
          };
        },
      },
    },
  };
  const server = new McpServer({ name: "sample-channel", version: "1.0.0" });
  registerGetTopVideos(server, { clients });
  await server.connect(new StdioServerTransport());
} else {
  const child = spawn(process.execPath, [process.argv[1], "--serve"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  let id = 0;
  async function send(method, params, notify = false) {
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: notify ? undefined : ++id,
        method,
        params,
      }) + "\n",
    );
    if (notify) return;
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.id, id);
    assert.ok(reply.result && !reply.result.isError);
    return reply.result;
  }
  try {
    await send("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "demo", version: "1" },
    });
    await send("notifications/initialized", {}, true);
    const result = await send("tools/call", {
      name: "get_top_videos",
      arguments: { dateRange: "last_28_days", limit: 3, sortBy: "views" },
    });
    const rows = JSON.parse(result.content[0].text).videos;
    assert.deepEqual(
      rows.map((row) => [row.title, row.views]),
      videos.map((v) => v.slice(1, 3)),
    );
    console.log("Sample channel · get_top_videos · last 28 days");
    for (const row of rows)
      console.log(
        row.title.padEnd(24) + row.views.toLocaleString("en-US") + " views",
      );
  } finally {
    child.stdin.end();
  }
}
