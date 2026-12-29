import { InMemoryTransport } from "@modelcontextprotocol/server";
import { studioServer } from "../src/studio/server.ts";

// Generate discovery responses directly from the SDK, with no tool calls.
export async function studioCatalog() {
  const [client, transport] = InMemoryTransport.createLinkedPair();
  const server = studioServer();
  let id = 0;
  async function request(method, params) {
    const reply = new Promise((resolve, reject) => {
      client.onmessage = (msg) => {
        if (msg.id !== id) return;
        if (msg.error) reject(Error(msg.error.message));
        else resolve(msg.result);
      };
    });
    await client.send({ jsonrpc: "2.0", id: ++id, method, params });
    return reply;
  }
  try {
    await server.connect(transport);
    await client.start();
    const identity = await request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "catalog", version: "1" },
    });
    await client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const listing = await request("tools/list", {});
    return { identity, listing };
  } finally {
    await server.close();
  }
}
