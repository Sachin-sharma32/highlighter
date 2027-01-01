import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { razorpayWebhook } from "./billing";
import { mcpDelete, mcpInfo, mcpOptions, mcpPost } from "./mcp";
import {
  authorizationServerMetadata,
  oauthAuthorize,
  oauthOptions,
  oauthRegister,
  oauthRevoke,
  oauthToken,
  protectedResourceMetadata,
} from "./mcpOAuth";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({
  path: "/razorpay/webhook",
  method: "POST",
  handler: razorpayWebhook,
});

// MCP Streamable HTTP endpoint
http.route({
  path: "/mcp",
  method: "OPTIONS",
  handler: mcpOptions,
});

http.route({
  path: "/mcp",
  method: "GET",
  handler: mcpInfo,
});

http.route({
  path: "/mcp",
  method: "POST",
  handler: mcpPost,
});

http.route({
  path: "/mcp",
  method: "DELETE",
  handler: mcpDelete,
});

// OAuth 2.0 discovery metadata (RFC 9728 & RFC 8414)
http.route({
  path: "/.well-known/oauth-protected-resource",
  method: "OPTIONS",
  handler: oauthOptions,
});
http.route({
  path: "/.well-known/oauth-protected-resource",
  method: "GET",
  handler: protectedResourceMetadata,
});
http.route({
  path: "/.well-known/oauth-protected-resource/mcp",
  method: "OPTIONS",
  handler: oauthOptions,
});
http.route({
  path: "/.well-known/oauth-protected-resource/mcp",
  method: "GET",
  handler: protectedResourceMetadata,
});
http.route({
  path: "/.well-known/oauth-authorization-server",
  method: "OPTIONS",
  handler: oauthOptions,
});
http.route({
  path: "/.well-known/oauth-authorization-server",
  method: "GET",
  handler: authorizationServerMetadata,
});

// OAuth 2.0 endpoints (Dynamic Client Registration, Authorize, Token, Revoke)
http.route({
  path: "/oauth/register",
  method: "OPTIONS",
  handler: oauthOptions,
});
http.route({
  path: "/oauth/register",
  method: "POST",
  handler: oauthRegister,
});
http.route({
  path: "/oauth/authorize",
  method: "GET",
  handler: oauthAuthorize,
});
http.route({
  path: "/oauth/token",
  method: "OPTIONS",
  handler: oauthOptions,
});
http.route({
  path: "/oauth/token",
  method: "POST",
  handler: oauthToken,
});
http.route({
  path: "/oauth/revoke",
  method: "OPTIONS",
  handler: oauthOptions,
});
http.route({
  path: "/oauth/revoke",
  method: "POST",
  handler: oauthRevoke,
});

export default http;
