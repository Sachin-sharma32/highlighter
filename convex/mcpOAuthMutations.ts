import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";
import { appError } from "./errors";

const AUTH_CODE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ACCESS_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Base64Url(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function randomHex(byteCount = 24): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export const registerClient = internalMutation({
  args: {
    clientName: v.string(),
    redirectUris: v.array(v.string()),
    tokenEndpointAuthMethod: v.string(),
  },
  handler: async (
    ctx,
    { clientName, redirectUris, tokenEndpointAuthMethod },
  ) => {
    const clientId = `marg_client_${randomHex(16)}`;
    const needsSecret =
      tokenEndpointAuthMethod === "client_secret_post" ||
      tokenEndpointAuthMethod === "client_secret_basic";
    const clientSecret = needsSecret ? `marg_sec_${randomHex(24)}` : undefined;
    const clientSecretHash = clientSecret
      ? await sha256Hex(clientSecret)
      : undefined;

    await ctx.db.insert("oauthClients", {
      clientId,
      clientSecretHash,
      clientName: clientName.trim() || "MCP Client",
      redirectUris,
      tokenEndpointAuthMethod,
      createdAt: Date.now(),
    });

    return {
      clientId,
      clientSecret,
      clientName: clientName.trim() || "MCP Client",
      redirectUris,
      tokenEndpointAuthMethod,
    };
  },
});

export const getClient = internalQuery({
  args: { clientId: v.string() },
  handler: async (ctx, { clientId }) => {
    return await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .unique();
  },
});

export const getClientInfo = query({
  args: {
    clientId: v.string(),
    redirectUri: v.string(),
  },
  handler: async (ctx, { clientId, redirectUri }) => {
    const client = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
      .unique();
    if (!client) {
      return { valid: false as const, error: "Unknown OAuth client." };
    }
    if (!client.redirectUris.includes(redirectUri)) {
      return {
        valid: false as const,
        error: "Redirect URI does not match the registered client.",
      };
    }
    let redirectHost = redirectUri;
    try {
      redirectHost = new URL(redirectUri).host;
    } catch {
      // keep raw
    }
    return {
      valid: true as const,
      clientName: client.clientName,
      redirectHost,
    };
  },
});

export const approveAuthorization = mutation({
  args: {
    clientId: v.string(),
    redirectUri: v.string(),
    scope: v.optional(v.string()),
    state: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw appError("UNAUTHENTICATED", "Please sign in first.");
    }

    const client = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .unique();
    if (!client) {
      throw appError("INVALID_INPUT", "Unknown OAuth client.");
    }
    if (!client.redirectUris.includes(args.redirectUri)) {
      throw appError("INVALID_INPUT", "Invalid redirect_uri for this client.");
    }
    const method = (args.codeChallengeMethod || "S256").toUpperCase();
    if (!args.codeChallenge || method !== "S256") {
      throw appError(
        "INVALID_INPUT",
        "PKCE with S256 code_challenge is required.",
      );
    }

    const code = `marg_code_${randomHex(24)}`;
    const codeHash = await sha256Hex(code);

    await ctx.db.insert("oauthCodes", {
      codeHash,
      userId,
      clientId: args.clientId,
      redirectUri: args.redirectUri,
      codeChallenge: args.codeChallenge,
      codeChallengeMethod: "S256",
      scope: args.scope?.trim() || "mcp:tools",
      expiresAt: Date.now() + AUTH_CODE_TTL_MS,
      used: false,
    });

    const redirectUrl = new URL(args.redirectUri);
    redirectUrl.searchParams.set("code", code);
    if (args.state) redirectUrl.searchParams.set("state", args.state);
    return { redirectUrl: redirectUrl.toString() };
  },
});

export const approveAuthorizationWithToken = mutation({
  args: {
    token: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    scope: v.optional(v.string()),
    state: v.optional(v.string()),
    codeChallenge: v.optional(v.string()),
    codeChallengeMethod: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const trimmed = args.token.trim();
    if (!trimmed) {
      throw appError("INVALID_INPUT", "Paste your marg_mcp_ token first.");
    }

    const tokenHash = await sha256Hex(trimmed);
    const mcpToken = await ctx.db
      .query("mcpTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!mcpToken) {
      throw appError(
        "INVALID_INPUT",
        "Invalid or revoked MCP token. Copy or generate one in Settings → AI & MCP.",
      );
    }
    if (mcpToken.tokenKind === "oauth_access") {
      throw appError(
        "INVALID_INPUT",
        "Use a personal access token (marg_mcp_...) rather than an OAuth access token.",
      );
    }
    if (mcpToken.expiresAt && mcpToken.expiresAt < Date.now()) {
      throw appError(
        "INVALID_INPUT",
        "This token has expired. Generate a new one in Settings → AI & MCP.",
      );
    }

    const client = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .unique();
    if (!client) {
      throw appError("INVALID_INPUT", "Unknown OAuth client.");
    }
    if (!client.redirectUris.includes(args.redirectUri)) {
      throw appError("INVALID_INPUT", "Invalid redirect_uri for this client.");
    }
    const method = (args.codeChallengeMethod || "S256").toUpperCase();
    if (!args.codeChallenge || method !== "S256") {
      throw appError(
        "INVALID_INPUT",
        "PKCE with S256 code_challenge is required.",
      );
    }

    await ctx.db.patch(mcpToken._id, { lastUsedAt: Date.now() });

    const code = `marg_code_${randomHex(24)}`;
    const codeHash = await sha256Hex(code);

    await ctx.db.insert("oauthCodes", {
      codeHash,
      userId: mcpToken.userId,
      clientId: args.clientId,
      redirectUri: args.redirectUri,
      codeChallenge: args.codeChallenge,
      codeChallengeMethod: "S256",
      scope: args.scope?.trim() || "mcp:tools",
      expiresAt: Date.now() + AUTH_CODE_TTL_MS,
      used: false,
    });

    const redirectUrl = new URL(args.redirectUri);
    redirectUrl.searchParams.set("code", code);
    if (args.state) redirectUrl.searchParams.set("state", args.state);
    return { redirectUrl: redirectUrl.toString() };
  },
});

async function issueTokens(
  ctx: MutationCtx,
  params: {
    userId: Id<"users">;
    clientId: string;
    clientName: string;
    scope: string;
    grantId?: string;
  },
) {
  const now = Date.now();
  const grantId = params.grantId ?? `grant_${randomHex(16)}`;
  const accessToken = `marg_mcp_oa_${randomHex(24)}`;
  const accessTokenHash = await sha256Hex(accessToken);
  const accessPrefix = `${accessToken.slice(0, 14)}…`;

  await ctx.db.insert("mcpTokens", {
    userId: params.userId,
    label: `OAuth: ${params.clientName}`,
    tokenHash: accessTokenHash,
    prefix: accessPrefix,
    tokenKind: "oauth_access",
    grantId,
    scope: params.scope,
    createdAt: now,
    expiresAt: now + ACCESS_TOKEN_TTL_MS,
  });

  const refreshToken = `marg_mcp_rt_${randomHex(28)}`;
  const refreshTokenHash = await sha256Hex(refreshToken);

  await ctx.db.insert("oauthRefreshTokens", {
    tokenHash: refreshTokenHash,
    userId: params.userId,
    clientId: params.clientId,
    clientName: params.clientName,
    scope: params.scope,
    grantId,
    expiresAt: now + REFRESH_TOKEN_TTL_MS,
  });

  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
    refresh_token: refreshToken,
    scope: params.scope,
  };
}

export const exchangeCode = internalMutation({
  args: {
    code: v.string(),
    clientId: v.string(),
    clientSecret: v.optional(v.string()),
    redirectUri: v.string(),
    codeVerifier: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const client = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", args.clientId))
      .unique();
    if (!client) {
      return {
        ok: false as const,
        error: "invalid_client",
        description: "Unknown client_id.",
      };
    }

    if (client.clientSecretHash) {
      if (!args.clientSecret) {
        return {
          ok: false as const,
          error: "invalid_client",
          description: "Missing client_secret.",
        };
      }
      const providedHash = await sha256Hex(args.clientSecret);
      if (providedHash !== client.clientSecretHash) {
        return {
          ok: false as const,
          error: "invalid_client",
          description: "Invalid client_secret.",
        };
      }
    }

    const codeHash = await sha256Hex(args.code);
    const codeDoc = await ctx.db
      .query("oauthCodes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", codeHash))
      .unique();

    if (!codeDoc || codeDoc.used || codeDoc.expiresAt < Date.now()) {
      return {
        ok: false as const,
        error: "invalid_grant",
        description: "Authorization code is invalid or expired.",
      };
    }
    if (
      codeDoc.clientId !== args.clientId ||
      codeDoc.redirectUri !== args.redirectUri
    ) {
      return {
        ok: false as const,
        error: "invalid_grant",
        description:
          "Authorization code does not match client or redirect_uri.",
      };
    }

    if (!codeDoc.codeChallenge || !args.codeVerifier) {
      return {
        ok: false as const,
        error: "invalid_grant",
        description: "PKCE code_challenge and code_verifier are required.",
      };
    }
    const method = (codeDoc.codeChallengeMethod || "S256").toUpperCase();
    if (method !== "S256") {
      return {
        ok: false as const,
        error: "invalid_grant",
        description: `Unsupported code_challenge_method: ${method}. Use S256.`,
      };
    }
    const computed = await sha256Base64Url(args.codeVerifier);
    if (computed !== codeDoc.codeChallenge) {
      return {
        ok: false as const,
        error: "invalid_grant",
        description: "Invalid PKCE code_verifier.",
      };
    }

    // Consume authorization code (single-use)
    await ctx.db.patch(codeDoc._id, { used: true });

    const tokens = await issueTokens(ctx, {
      userId: codeDoc.userId,
      clientId: client.clientId,
      clientName: client.clientName,
      scope: codeDoc.scope,
    });

    return { ok: true as const, ...tokens };
  },
});

export const exchangeRefreshToken = internalMutation({
  args: {
    refreshToken: v.string(),
    clientId: v.optional(v.string()),
    clientSecret: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const tokenHash = await sha256Hex(args.refreshToken);
    const rt = await ctx.db
      .query("oauthRefreshTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (!rt || rt.expiresAt < Date.now()) {
      return {
        ok: false as const,
        error: "invalid_grant",
        description: "Refresh token is invalid or expired.",
      };
    }
    if (!args.clientId || rt.clientId !== args.clientId) {
      return {
        ok: false as const,
        error: "invalid_grant",
        description: "Refresh token does not belong to this client.",
      };
    }

    const client = await ctx.db
      .query("oauthClients")
      .withIndex("by_clientId", (q) => q.eq("clientId", rt.clientId))
      .unique();
    if (client?.clientSecretHash) {
      if (!args.clientSecret) {
        return {
          ok: false as const,
          error: "invalid_client",
          description: "Missing client_secret.",
        };
      }
      const providedHash = await sha256Hex(args.clientSecret);
      if (providedHash !== client.clientSecretHash) {
        return {
          ok: false as const,
          error: "invalid_client",
          description: "Invalid client_secret.",
        };
      }
    }

    // Rotate refresh token and revoke old access tokens in the same grant.
    const grantId = rt.grantId ?? `grant_${randomHex(16)}`;
    if (rt.grantId) {
      const oldAccessTokens = await ctx.db
        .query("mcpTokens")
        .withIndex("by_grantId", (q) => q.eq("grantId", rt.grantId))
        .collect();
      for (const old of oldAccessTokens) {
        await ctx.db.delete(old._id);
      }
    }
    await ctx.db.delete(rt._id);
    const tokens = await issueTokens(ctx, {
      userId: rt.userId,
      clientId: rt.clientId,
      clientName: rt.clientName,
      scope: rt.scope,
      grantId,
    });
    return { ok: true as const, ...tokens };
  },
});

export const revokeToken = internalMutation({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const tokenHash = await sha256Hex(token);
    const grantIds = new Set<string>();
    const access = await ctx.db
      .query("mcpTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (access) {
      if (access.grantId) grantIds.add(access.grantId);
      await ctx.db.delete(access._id);
    }
    const refresh = await ctx.db
      .query("oauthRefreshTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (refresh) {
      if (refresh.grantId) grantIds.add(refresh.grantId);
      await ctx.db.delete(refresh._id);
    }
    // Cascade revoke the entire grant family (access + refresh tokens).
    for (const grantId of grantIds) {
      const linkedAccess = await ctx.db
        .query("mcpTokens")
        .withIndex("by_grantId", (q) => q.eq("grantId", grantId))
        .collect();
      for (const row of linkedAccess) await ctx.db.delete(row._id);

      const linkedRefresh = await ctx.db
        .query("oauthRefreshTokens")
        .withIndex("by_grantId", (q) => q.eq("grantId", grantId))
        .collect();
      for (const row of linkedRefresh) await ctx.db.delete(row._id);
    }
  },
});
