import { youtube } from "@googleapis/youtube";
import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { openBrowser } from "../platform.ts";
import { type Access } from "./store.ts";
import { readFile } from "node:fs/promises";
import { OAuth2Client, CodeChallengeMethod } from "google-auth-library";
import { z } from "zod";
import {
  desktopClient,
  readProfile,
  credentials,
  saveLogin,
  type Profile,
  type Credentials,
} from "./store.ts";

export function scopes(access: Access = "full") {
  const names = ["youtube.readonly", "yt-analytics.readonly"];
  if (access !== "read") names.push("youtube.upload");
  if (access === "full")
    names.push(
      "youtube",
      "youtube.force-ssl",
      "youtube.channel-memberships.creator",
      "yt-analytics-monetary.readonly",
    );
  return names.map((n) => "https://www.googleapis.com/auth/" + n);
}
export function checkScopes(granted?: string, access: Access = "full") {
  const actual = new Set(granted?.trim().split(/\s+/));
  const required = scopes(access);
  if (actual.size !== required.length || !required.every((s) => actual.has(s)))
    throw new Error(
      "Google permissions differ from the selected profile. Revoke the previous grant and authorize again.",
    );
}

export async function loopback(state: string, timeout = 180000) {
  let accept!: (code: string) => void, reject!: (e: Error) => void;
  const code = new Promise<string>((ok, fail) => {
    accept = ok;
    reject = fail;
  });
  let host = "";
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Referrer-Policy", "no-referrer");
    const deny = () => res.writeHead(400).end("Invalid callback.");
    if (
      req.method !== "GET" ||
      req.headers.host !== host ||
      !req.url?.startsWith("/?")
    )
      return deny();
    const q = new URLSearchParams(req.url.slice(2));
    if (q.getAll("state").length !== 1 || q.get("state") !== state)
      return deny();
    if (q.has("error")) {
      res.writeHead(400).end("Authorization declined.");
      return reject(new Error("Google authorization declined."));
    }
    const value = q.get("code");
    if (!value || q.getAll("code").length !== 1) return deny();
    res.end("Return to Terminal to check the result. You can close this tab.");
    accept(value);
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  const addr = server.address();
  if (!addr || typeof addr === "string")
    throw new Error("Cannot start local OAuth listener.");
  host = "127.0.0.1:" + addr.port;
  const timer = setTimeout(
    () => reject(new Error("Authorization timed out.")),
    timeout,
  );
  return {
    redirectUri: "http://" + host + "/",
    code,
    close() {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    },
  };
}

export async function clientConfig(file?: string) {
  const raw = file ? await readFile(file, "utf8") : desktopClient.load();
  const parsed = z
    .object({
      installed: z.object({
        client_id: z.string().endsWith(".apps.googleusercontent.com"),
        client_secret: z.string().min(1),
      }),
    })
    .safeParse(JSON.parse(raw));
  if (!parsed.success)
    throw new Error("Select a Google OAuth Desktop app JSON file.");
  const { client_id: clientId, client_secret: clientSecret } =
    parsed.data.installed;
  return { raw, clientId, clientSecret };
}

export async function authorize(
  file?: string,
  access: Access = "read",
  expectedChannel?: string,
) {
  if (expectedChannel !== undefined && !/^UC[\w-]{22}$/.test(expectedChannel))
    throw new Error("Invalid expected channel ID.");
  const existing = readProfile();
  if (expectedChannel && existing && existing.channelId !== expectedChannel)
    throw new Error("The existing login belongs to a different channel.");
  const { raw, clientId, clientSecret } = await clientConfig(file);
  const state = randomBytes(32).toString("base64url");
  const callback = await loopback(state);
  try {
    const client = new OAuth2Client({
      clientId,
      clientSecret,
      redirectUri: callback.redirectUri,
    });
    const { codeVerifier, codeChallenge } =
      await client.generateCodeVerifierAsync();
    if (!codeChallenge) throw new Error("PKCE unavailable.");
    const url = client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent select_account",
      scope: scopes(access),
      state,
      code_challenge_method: CodeChallengeMethod.S256,
      code_challenge: codeChallenge,
    });
    console.error(
      "Choose the intended channel in your browser. Requested permissions:",
      scopes(access),
    );
    openBrowser(url);
    const code = await callback.code;
    callback.close();
    const { tokens } = await client
      .getToken({ code, codeVerifier, redirect_uri: callback.redirectUri })
      .catch(() => {
        throw new Error(
          "Google token exchange failed. Check the Desktop client and retry.",
        );
      });
    if (!tokens.refresh_token || !tokens.access_token)
      throw new Error("Google did not grant offline access.");
    const granted =
      tokens.scope ??
      (await client.getTokenInfo(tokens.access_token)).scopes.join(" ");
    checkScopes(granted, access);
    client.setCredentials(tokens);
    const response = await youtube({
      version: "v3",
      auth: client,
      timeout: 30000,
      redirect: "error",
    }).channels.list({
      mine: true,
      part: ["snippet"],
      maxResults: 2,
    });
    const channel = response.data.items?.[0];
    if (!channel?.id || response.data.items?.length !== 1)
      throw new Error("Choose exactly one YouTube channel.");
    if (expectedChannel && channel.id !== expectedChannel)
      throw new Error(
        "Selected channel differs from the requested channel. No login saved.",
      );
    const p: Profile = {
      id: randomUUID(),
      access,
      channelId: channel.id,
      title: channel.snippet?.title ?? "",
    };
    console.error("Selected channel:", JSON.stringify(p.title), p.channelId);
    const previous = readProfile();
    const key =
      previous?.channelId === p.channelId
        ? credentials(previous).key
        : randomBytes(32).toString("hex");
    if (file) desktopClient.save(raw);
    saveLogin({
      profile: p,
      clientId,
      clientSecret,
      refresh: tokens.refresh_token,
      key,
    });
    console.error(
      "Connected. Verified permissions:",
      granted,
      "\nRestart your MCP client to load the profile.",
    );
  } finally {
    callback.close();
  }
}

export function googleClient(data: Credentials) {
  const auth = new OAuth2Client({
    clientId: data.clientId,
    clientSecret: data.clientSecret,
  });
  auth.setCredentials({ refresh_token: data.refresh });
  auth.on("tokens", (tokens) => {
    if (tokens.scope) checkScopes(tokens.scope, data.profile.access);
  });
  return auth;
}
