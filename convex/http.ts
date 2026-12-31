import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { razorpayWebhook } from "./billing";
import { mcpInfo, mcpOptions, mcpPost } from "./mcp";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({
  path: "/razorpay/webhook",
  method: "POST",
  handler: razorpayWebhook,
});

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

export default http;
