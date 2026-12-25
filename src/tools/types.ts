import type { McpServer } from "@modelcontextprotocol/server";
import type { YouTubeClients } from "../clients/youtube.ts";

export interface ToolContext {
  clients: YouTubeClients;
  profile?: import("../auth/store.ts").Profile;
}

export type ToolRegistrar = (server: McpServer, ctx: ToolContext) => void;
