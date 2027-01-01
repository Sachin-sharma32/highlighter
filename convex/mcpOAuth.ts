import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function envVar(name: string): string | undefined {
  return (
    globalThis as { process?: { env?: Record<string, string | undefined> } }
  ).process?.env?.[name];
}

function getDashboardUrl(): string {
  return (
    envVar("SITE_URL")?.trim().replace(/\/+$/, "") ||
    "https://highlighter-web-gdqs.vercel.app"
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function isAllowedRedirectUri(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === "https:") return true;
    if (
      u.protocol === "http:" &&
      (u.hostname === "localhost" || u.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export const oauthOptions = httpAction(async () => {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
});

/** RFC 9728: OAuth Protected Resource Metadata */
export const protectedResourceMetadata = httpAction(async (_ctx, request) => {
  const origin = new URL(request.url).origin;
  const dashboardUrl = getDashboardUrl();
  return jsonResponse({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp:tools"],
    resource_name: "Marginalia MCP",
    resource_documentation: `${dashboardUrl}/mcp.html`,
  });
});

/** RFC 8414: OAuth Authorization Server Metadata */
export const authorizationServerMetadata = httpAction(async (_ctx, request) => {
  const origin = new URL(request.url).origin;
  const dashboardUrl = getDashboardUrl();
  return jsonResponse({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    service_documentation: `${dashboardUrl}/mcp.html`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ],
    scopes_supported: ["mcp:tools"],
  });
});

/** RFC 7591: Dynamic Client Registration */
export const oauthRegister = httpAction(async (ctx, request) => {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(
      { error: "invalid_client_metadata", error_description: "Invalid JSON." },
      400,
    );
  }

  const rawUris = body.redirect_uris;
  if (!Array.isArray(rawUris) || rawUris.length === 0) {
    return jsonResponse(
      {
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be a non-empty array.",
      },
      400,
    );
  }

  const redirectUris = rawUris.filter(
    (u): u is string => typeof u === "string" && isAllowedRedirectUri(u),
  );
  if (redirectUris.length === 0) {
    return jsonResponse(
      {
        error: "invalid_redirect_uri",
        error_description:
          "At least one valid https:// or localhost redirect_uri is required.",
      },
      400,
    );
  }

  const clientName =
    typeof body.client_name === "string" && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : "MCP Client";

  const rawAuthMethod =
    typeof body.token_endpoint_auth_method === "string"
      ? body.token_endpoint_auth_method
      : "none";
  const tokenEndpointAuthMethod =
    rawAuthMethod === "client_secret_post" ||
    rawAuthMethod === "client_secret_basic" ||
    rawAuthMethod === "none"
      ? rawAuthMethod
      : "none";

  const registered = await ctx.runMutation(
    internal.mcpOAuthMutations.registerClient,
    {
      clientName,
      redirectUris,
      tokenEndpointAuthMethod,
    },
  );

  const responsePayload: Record<string, unknown> = {
    client_id: registered.clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: registered.clientName,
    redirect_uris: registered.redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: registered.tokenEndpointAuthMethod,
  };
  if (registered.clientSecret) {
    responsePayload.client_secret = registered.clientSecret;
    responsePayload.client_secret_expires_at = 0;
  }

  return jsonResponse(responsePayload, 201);
});

/** OAuth 2.0 Authorization endpoint — redirects to the Marginalia dashboard consent screen. */
export const oauthAuthorize = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const responseType = url.searchParams.get("response_type");
  const clientId = url.searchParams.get("client_id");
  const redirectUri = url.searchParams.get("redirect_uri");

  if (!clientId || !redirectUri) {
    return jsonResponse(
      {
        error: "invalid_request",
        error_description: "Missing client_id or redirect_uri.",
      },
      400,
    );
  }
  if (responseType !== "code") {
    return jsonResponse(
      {
        error: "unsupported_response_type",
        error_description: "Only response_type=code is supported.",
      },
      400,
    );
  }

  const client = await ctx.runQuery(internal.mcpOAuthMutations.getClient, {
    clientId,
  });
  if (!client || !client.redirectUris.includes(redirectUri)) {
    return jsonResponse(
      {
        error: "invalid_client",
        error_description: "Unknown client_id or unregistered redirect_uri.",
      },
      400,
    );
  }

  const dashboardConsent = new URL(`${getDashboardUrl()}/oauth/authorize`);
  for (const [k, v] of url.searchParams.entries()) {
    dashboardConsent.searchParams.set(k, v);
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: dashboardConsent.toString(),
      "Cache-Control": "no-store",
    },
  });
});

async function parseTokenRequest(
  request: Request,
): Promise<Record<string, string>> {
  const contentType = request.headers.get("Content-Type") || "";
  const params: Record<string, string> = {};

  if (contentType.includes("application/json")) {
    const json = (await request.json()) as Record<string, unknown>;
    for (const [k, v] of Object.entries(json)) {
      if (typeof v === "string") params[k] = v;
    }
  } else {
    const text = await request.text();
    const sp = new URLSearchParams(text);
    for (const [k, v] of sp.entries()) {
      params[k] = v;
    }
  }

  // Support HTTP Basic client auth (client_secret_basic)
  const auth = request.headers.get("Authorization");
  if (auth?.toLowerCase().startsWith("basic ")) {
    try {
      const decoded = atob(auth.slice(6).trim());
      const colonIdx = decoded.indexOf(":");
      if (colonIdx !== -1) {
        if (!params.client_id) {
          params.client_id = decodeURIComponent(decoded.slice(0, colonIdx));
        }
        if (!params.client_secret) {
          params.client_secret = decodeURIComponent(
            decoded.slice(colonIdx + 1),
          );
        }
      }
    } catch {
      // ignore malformed Basic header
    }
  }

  return params;
}

/** OAuth 2.0 Token Endpoint (authorization_code + refresh_token) */
export const oauthToken = httpAction(async (ctx, request) => {
  let params: Record<string, string>;
  try {
    params = await parseTokenRequest(request);
  } catch {
    return jsonResponse(
      { error: "invalid_request", error_description: "Malformed body." },
      400,
    );
  }

  const grantType = params.grant_type;

  if (grantType === "authorization_code") {
    if (!params.code || !params.client_id || !params.redirect_uri) {
      return jsonResponse(
        {
          error: "invalid_request",
          error_description: "Missing code, client_id, or redirect_uri.",
        },
        400,
      );
    }
    const result = await ctx.runMutation(
      internal.mcpOAuthMutations.exchangeCode,
      {
        code: params.code,
        clientId: params.client_id,
        clientSecret: params.client_secret,
        redirectUri: params.redirect_uri,
        codeVerifier: params.code_verifier,
      },
    );
    if (!result.ok) {
      return jsonResponse(
        { error: result.error, error_description: result.description },
        400,
      );
    }
    return jsonResponse({
      access_token: result.access_token,
      token_type: result.token_type,
      expires_in: result.expires_in,
      refresh_token: result.refresh_token,
      scope: result.scope,
    });
  }

  if (grantType === "refresh_token") {
    if (!params.refresh_token) {
      return jsonResponse(
        {
          error: "invalid_request",
          error_description: "Missing refresh_token.",
        },
        400,
      );
    }
    const result = await ctx.runMutation(
      internal.mcpOAuthMutations.exchangeRefreshToken,
      {
        refreshToken: params.refresh_token,
        clientId: params.client_id,
        clientSecret: params.client_secret,
      },
    );
    if (!result.ok) {
      return jsonResponse(
        { error: result.error, error_description: result.description },
        400,
      );
    }
    return jsonResponse({
      access_token: result.access_token,
      token_type: result.token_type,
      expires_in: result.expires_in,
      refresh_token: result.refresh_token,
      scope: result.scope,
    });
  }

  return jsonResponse(
    {
      error: "unsupported_grant_type",
      error_description: "Supported: authorization_code, refresh_token.",
    },
    400,
  );
});

/** RFC 7009: Token Revocation */
export const oauthRevoke = httpAction(async (ctx, request) => {
  try {
    const params = await parseTokenRequest(request);
    if (params.token) {
      await ctx.runMutation(internal.mcpOAuthMutations.revokeToken, {
        token: params.token,
      });
    }
  } catch {
    // Per RFC 7009, always respond 200 OK even if body/token is unknown.
  }
  return new Response(null, { status: 200, headers: CORS_HEADERS });
});
