import { randomBytes } from "node:crypto";
import { OAuth2Client, CodeChallengeMethod } from "google-auth-library";
import { z } from "zod";
import { scopes } from "../auth/oauth.ts";
import type { Access } from "../auth/store.ts";
import {
  application,
  channelId,
  email,
  ensureCurrent,
  login,
  type Desktop,
  type Grant,
} from "./accounts.ts";

export function permissions(access: Access, members = false) {
  return scopes(access).filter(
    (s) => members || !s.endsWith("/youtube.channel-memberships.creator"),
  );
}
export function checkGrant(actual: string[], access: Access, members = false) {
  const needed = permissions(access, members);
  if (!needed.every((n) => actual.includes(n)))
    throw Error(
      "Some permissions were declined or expired. Reconnect with the intended access level.",
    );
  // Google may retain previously consented scopes. The local mode always limits dispatch.
  if (
    actual.some(
      (n) =>
        ![
          "openid",
          "email",
          "https://www.googleapis.com/auth/userinfo.email",
          ...scopes("full"),
        ].includes(n),
    )
  )
    throw Error(
      "Unexpected OAuth permission. Use a dedicated Desktop app for this server.",
    );
}
const mineSchema = z.object({
  items: z
    .array(
      z.object({
        id: channelId,
        snippet: z.object({
          title: z.string(),
          customUrl: z.string().optional(),
        }),
        contentDetails: z
          .object({
            relatedPlaylists: z.object({ uploads: z.string().optional() }),
          })
          .optional(),
      }),
    )
    .length(1),
});
export async function mine(token: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(30000);
  const response = await fetch(
    "https://youtube.googleapis.com/youtube/v3/channels?mine=true&part=id,snippet,contentDetails&maxResults=2",
    {
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    },
  );
  if (!response.ok)
    throw Error(
      "Channel verification failed (" +
        response.status +
        "). Enable YouTube Data API v3 and check account access and quota.",
    );
  const data = mineSchema.safeParse(await response.json());
  if (!data.success)
    throw Error(
      "Choose exactly one channel you own or manage. YouTube Studio invitations alone do not grant API access.",
    );
  const c = data.data.items[0]!;
  return {
    channelId: c.id,
    title: c.snippet.title,
    handle: c.snippet.customUrl,
    uploads: c.contentDetails?.relatedPlaylists.uploads,
  };
}
export function oauth(app: Desktop, redirectUri?: string) {
  return new OAuth2Client({
    clientId: app.clientId,
    clientSecret: app.clientSecret,
    redirectUri,
  });
}
export type Verified = Awaited<ReturnType<typeof verify>>;
export async function verify(grant: Grant, signal: AbortSignal) {
  const client = application();
  if (!client) throw Error("Desktop registration missing. Start setup.");
  const stored = login(grant);
  const auth = oauth(client);
  auth.setCredentials({ refresh_token: stored.refresh });
  async function bearer(force = false) {
    try {
      signal.throwIfAborted();
      if (force) await auth.refreshAccessToken();
      const { token } = await auth.getAccessToken();
      if (!token) throw Error();
      return token;
    } catch {
      throw Error(
        "Cannot refresh this connection. Check your network or use reconnect_channel.",
      );
    }
  }
  const token = await bearer();
  const info = await auth.getTokenInfo(token).catch(() => {
    throw Error(
      "Could not verify Google permissions. Check your network or reconnect.",
    );
  });
  if (info.aud && info.aud !== client.clientId)
    throw Error("OAuth application mismatch.");
  checkGrant(info.scopes, grant.access, grant.memberships);
  const live = await mine(token, signal);
  if (live.channelId !== grant.channelId)
    throw Error("Google returned a different channel. No operation sent.");
  ensureCurrent(grant);
  return {
    grant,
    auth,
    bearer,
    live,
    key: Buffer.from(stored.key, "hex"),
    signal,
  };
}
export async function revoke(grant: Grant) {
  const { refresh } = login(grant);
  const res = await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    body: new URLSearchParams({ token: refresh }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok)
    throw Error(
      "Google did not confirm revocation. Check permissions in your Google account.",
    );
}

export type Consent = {
  access: Access;
  memberships: boolean;
  identityOnly: boolean;
};
export const nonce = () => randomBytes(32).toString("base64url");
export async function begin(app: Desktop, redirect: string, consent: Consent) {
  const auth = oauth(app, redirect);
  const { codeVerifier, codeChallenge } =
    await auth.generateCodeVerifierAsync();
  if (!codeChallenge) throw Error("Could not start secure sign-in.");
  const state = nonce(),
    challenge = nonce();
  const url = auth.generateAuthUrl({
    state,
    access_type: consent.identityOnly ? "online" : "offline",
    prompt: consent.identityOnly ? "select_account" : "consent select_account",
    scope: [
      "openid",
      "email",
      ...(consent.identityOnly
        ? []
        : permissions(consent.access, consent.memberships)),
    ],
    code_challenge_method: CodeChallengeMethod.S256,
    code_challenge: codeChallenge,
  });
  const location = new URL(url);
  location.searchParams.set("nonce", challenge);
  return {
    state,
    location: location.href,
    async finish(code: string) {
      const { tokens } = await auth
        .getToken({ code, codeVerifier, redirect_uri: redirect })
        .catch(() => {
          throw Error(
            "Google rejected the authorization code. Check your Desktop JSON and try again.",
          );
        });
      if (!tokens.id_token || !tokens.access_token)
        throw Error("Sign in with a Google account and allow email access.");
      const ticket = await auth
        .verifyIdToken({ idToken: tokens.id_token, audience: app.clientId })
        .catch(() => {
          throw Error(
            "Google identity verification failed. Please sign in again.",
          );
        });
      const claims = ticket.getPayload();
      if (
        !claims ||
        (claims as { nonce?: string }).nonce !== challenge ||
        !claims.sub
      )
        throw Error("Google sign-in expired. Start again.");
      const valid = email.safeParse(claims.email);
      const identity =
        claims.email_verified &&
        valid.success &&
        !valid.data.endsWith("@pages.plusgoogle.com") &&
        !valid.data.endsWith("@plus.google.com")
          ? { account: valid.data, subject: claims.sub }
          : undefined;
      if (consent.identityOnly) {
        if (!identity)
          throw Error(
            "Select your personal Google account to identify this Brand Account.",
          );
        return { identity };
      }
      if (!tokens.refresh_token)
        throw Error(
          "Google did not grant offline access. Retry and allow access.",
        );
      checkGrant(
        tokens.scope?.split(" ") ??
          (await auth.getTokenInfo(tokens.access_token)).scopes,
        consent.access,
        consent.memberships,
      );
      const { channelId, title, handle } = await mine(tokens.access_token);
      return {
        identity,
        channel: {
          channelId,
          title,
          handle,
          access: consent.access,
          memberships: consent.memberships,
        },
        refresh: tokens.refresh_token,
      };
    },
  };
}
