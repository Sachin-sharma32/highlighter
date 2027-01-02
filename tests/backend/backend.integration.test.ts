import crypto from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

const CONVEX_URL = process.env.VITE_CONVEX_URL ?? "http://127.0.0.1:3220";
const CONVEX_SITE_URL =
  process.env.VITE_CONVEX_SITE_URL ?? "http://127.0.0.1:3221";

async function convexCall<T = unknown>(
  kind: "query" | "mutation" | "action",
  path: string,
  args: Record<string, unknown>,
): Promise<{ status: string; value?: T; errorMessage?: string }> {
  const res = await fetch(`${CONVEX_URL}/api/${kind}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, args }),
  });
  if (!res.ok) {
    throw new Error(`Convex ${kind} ${path} HTTP ${res.status}`);
  }
  return (await res.json()) as {
    status: string;
    value?: T;
    errorMessage?: string;
  };
}

async function mcpRpc(
  token: string | null,
  method: string,
  params?: Record<string, unknown>,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${CONVEX_SITE_URL}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: params ?? {},
    }),
  });
  const text = await res.text();
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, json };
}

const USER_A = "backend-user-a@marginalia.dev";
const USER_B = "backend-user-b@marginalia.dev";
const TEST_RAZORPAY_WEBHOOK_SECRET =
  process.env.TEST_RAZORPAY_WEBHOOK_SECRET ??
  "test_razorpay_webhook_secret_123";

let tokenA = "";
let userIdA = "";
let tokenB = "";
let extTokenA = "";
let extTokenB = "";

describe("Convex Backend Integration (MCP, OAuth, Extension API, Billing, Storage, Tenant Isolation & Archive Purge)", () => {
  beforeAll(async () => {
    await convexCall("mutation", "testing:resetUserData", { email: USER_A });
    await convexCall("mutation", "testing:resetUserData", { email: USER_B });

    const mcpA = await convexCall<{ token: string; userId: string }>(
      "mutation",
      "testing:seedMcpToken",
      { email: USER_A, label: "User A MCP" },
    );
    const mcpB = await convexCall<{ token: string; userId: string }>(
      "mutation",
      "testing:seedMcpToken",
      { email: USER_B, label: "User B MCP" },
    );
    expect(mcpA.status).toBe("success");
    expect(mcpB.status).toBe("success");
    tokenA = mcpA.value!.token;
    userIdA = mcpA.value!.userId;
    tokenB = mcpB.value!.token;

    const extA = await convexCall<{ token: string }>(
      "mutation",
      "testing:seedExtensionSession",
      { email: USER_A },
    );
    const extB = await convexCall<{ token: string }>(
      "mutation",
      "testing:seedExtensionSession",
      { email: USER_B },
    );
    expect(extA.status).toBe("success");
    expect(extB.status).toBe("success");
    extTokenA = extA.value!.token;
    extTokenB = extB.value!.token;
  });

  describe("OAuth 2.0 Discovery & Dynamic Client Registration", () => {
    it("serves RFC 9728 protected-resource and RFC 8414 authorization-server metadata", async () => {
      const pr = await fetch(
        `${CONVEX_SITE_URL}/.well-known/oauth-protected-resource`,
      );
      expect(pr.status).toBe(200);
      const prJson = (await pr.json()) as {
        resource: string;
        authorization_servers: string[];
      };
      expect(prJson.resource).toContain("/mcp");
      expect(prJson.authorization_servers.length).toBeGreaterThan(0);

      const asRes = await fetch(
        `${CONVEX_SITE_URL}/.well-known/oauth-authorization-server`,
      );
      expect(asRes.status).toBe(200);
      const asJson = (await asRes.json()) as {
        registration_endpoint: string;
        authorization_endpoint: string;
        token_endpoint: string;
        code_challenge_methods_supported: string[];
      };
      expect(asJson.registration_endpoint).toContain("/oauth/register");
      expect(asJson.token_endpoint).toContain("/oauth/token");
      expect(asJson.code_challenge_methods_supported).toContain("S256");
    });

    it("registers a valid OAuth client and rejects javascript: redirect URIs", async () => {
      const okRes = await fetch(`${CONVEX_SITE_URL}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Integration Test MCP Client",
          redirect_uris: ["https://client.example.com/callback"],
          token_endpoint_auth_method: "none",
        }),
      });
      expect(okRes.status).toBe(201);
      const client = (await okRes.json()) as { client_id: string };
      expect(client.client_id).toBeTruthy();

      const badRes = await fetch(`${CONVEX_SITE_URL}/oauth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Evil Client",
          redirect_uris: ["javascript:alert(1)"],
        }),
      });
      expect(badRes.status).toBe(400);
    });
  });

  describe("MCP Streamable HTTP Protocol & Tools", () => {
    it("rejects unauthenticated and invalid-token requests with 401 + WWW-Authenticate", async () => {
      const noAuth = await mcpRpc(null, "tools/call", {
        name: "get_library_summary",
        arguments: {},
      });
      expect(noAuth.status).toBe(401);
      expect(noAuth.headers.get("www-authenticate")).toContain("Bearer");

      const badAuth = await mcpRpc("marg_invalid_token_value", "tools/list");
      expect(badAuth.status).toBe(401);
    });

    it("supports initialize, tools/list with annotations, CRUD tool calls, and DELETE /mcp", async () => {
      const init = await mcpRpc(tokenA, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "vitest", version: "1.0.0" },
      });
      expect(init.status).toBe(200);
      expect(
        (init.json?.result as { protocolVersion?: string })?.protocolVersion,
      ).toBe("2025-06-18");

      const list = await mcpRpc(tokenA, "tools/list");
      expect(list.status).toBe(200);
      const tools = (
        list.json?.result as {
          tools: { name: string; annotations?: Record<string, boolean> }[];
        }
      ).tools;
      expect(tools.length).toBeGreaterThanOrEqual(35);
      // Every tool must declare MCP annotations for directory compliance
      for (const tool of tools) {
        expect(
          tool.annotations,
          `Missing annotations on tool ${tool.name}`,
        ).toBeDefined();
      }

      // Create collection + note + todo + flashcard deck via MCP tools
      const colRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_collection",
        arguments: { name: "MCP Collection" },
      });
      expect(colRes.status).toBe(200);
      expect((colRes.json?.result as { isError?: boolean })?.isError).not.toBe(
        true,
      );

      const noteRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_note",
        arguments: {
          title: "MCP Secret Note",
          markdown: "Private note created via MCP integration test.",
        },
      });
      expect(noteRes.status).toBe(200);
      const noteText =
        (noteRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "";
      expect(noteText).toContain("MCP Secret Note");

      const todoRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_todo",
        arguments: { text: "Verify MCP todo creation" },
      });
      expect(todoRes.status).toBe(200);
      expect((todoRes.json?.result as { isError?: boolean })?.isError).not.toBe(
        true,
      );

      const summaryRes = await mcpRpc(tokenA, "tools/call", {
        name: "get_library_summary",
        arguments: {},
      });
      expect(summaryRes.status).toBe(200);
      const summaryJson = JSON.parse(
        (summaryRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "{}",
      ) as {
        stats?: {
          collectionsCount?: number;
          notesCount?: number;
          openTodosCount?: number;
        };
        recentNotes?: { title: string }[];
      };
      expect(summaryJson.stats?.collectionsCount).toBe(1);
      expect(summaryJson.stats?.notesCount).toBe(1);
      expect(summaryJson.stats?.openTodosCount).toBe(1);
      expect(
        summaryJson.recentNotes?.some((n) => n.title === "MCP Secret Note"),
      ).toBe(true);

      const colsRes = await mcpRpc(tokenA, "tools/call", {
        name: "list_collections",
        arguments: {},
      });
      expect(colsRes.status).toBe(200);
      const colsText =
        (colsRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "";
      expect(colsText).toContain("MCP Collection");

      // DELETE /mcp terminates cleanly
      const del = await fetch(`${CONVEX_SITE_URL}/mcp`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      expect([200, 204]).toContain(del.status);
    });
  });

  describe("Extension API & Strict Tenant Isolation (User A vs User B)", () => {
    it("allows User A extension CRUD and blocks User B from reading or modifying User A data", async () => {
      // User A creates a highlight via Extension API
      const created = await convexCall<string>("mutation", "ext:create", {
        token: extTokenA,
        url: "https://example.com/private-a",
        title: "User A Private Page",
        text: "Top secret User A quote",
        color: "amber",
      });
      expect(created.status).toBe("success");
      const hlId = created.value!;

      // User A sees their highlight
      const listA = await convexCall<Array<{ _id: string; text: string }>>(
        "query",
        "ext:listByUrl",
        { token: extTokenA, url: "https://example.com/private-a" },
      );
      expect(listA.status).toBe("success");
      expect(listA.value?.some((h) => h._id === hlId)).toBe(true);

      // User B extension MUST NOT see User A's highlight
      const listB = await convexCall<Array<{ _id: string }>>(
        "query",
        "ext:listByUrl",
        { token: extTokenB, url: "https://example.com/private-a" },
      );
      expect(listB.status).toBe("success");
      expect(listB.value?.length).toBe(0);

      // User B extension MUST NOT be able to update or delete User A's highlight
      const hijackUpdate = await convexCall("mutation", "ext:update", {
        token: extTokenB,
        id: hlId,
        note: "Hacked by B",
      });
      expect(hijackUpdate.status).toBe("error");

      const hijackDelete = await convexCall("mutation", "ext:remove", {
        token: extTokenB,
        id: hlId,
      });
      expect(hijackDelete.status).toBe("error");

      // Invalid extension token MUST return empty on reads and reject writes
      const badRead = await convexCall<unknown[]>("query", "ext:listAll", {
        token: "not-a-valid-extension-token",
      });
      expect(badRead.status).toBe("success");
      expect(badRead.value).toEqual([]);

      const badWrite = await convexCall("mutation", "ext:create", {
        token: "not-a-valid-extension-token",
        url: "https://example.com/nope",
        title: "Nope",
        text: "Should fail",
        color: "amber",
      });
      expect(badWrite.status).toBe("error");

      // User B MCP MUST NOT see User A's note or collection
      const searchB = await mcpRpc(tokenB, "tools/call", {
        name: "search_library",
        arguments: { query: "MCP Secret Note" },
      });
      expect(searchB.status).toBe(200);
      const searchBText =
        (searchB.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "";
      expect(searchBText).not.toContain("MCP Secret Note");
    });
  });

  describe("Archive Auto-Purge Cron Logic", () => {
    it("permanently purges items older than retention window while preserving recent archived items", async () => {
      const oldHl = await convexCall<string>(
        "mutation",
        "testing:seedArchivedHighlight",
        {
          email: USER_A,
          text: "Expired 35-day old archive item",
          archivedDaysAgo: 35,
        },
      );
      const freshHl = await convexCall<string>(
        "mutation",
        "testing:seedArchivedHighlight",
        {
          email: USER_A,
          text: "Fresh 2-day old archive item",
          archivedDaysAgo: 2,
        },
      );
      expect(oldHl.status).toBe("success");
      expect(freshHl.status).toBe("success");

      const purge = await convexCall<{ totalPurged: number }>(
        "action",
        "testing:runPurgeExpiredArchive",
        {},
      );
      expect(purge.status).toBe("success");
      expect(purge.value!.totalPurged).toBeGreaterThanOrEqual(1);

      const oldCheck = await convexCall<{ exists: boolean }>(
        "mutation",
        "testing:getHighlightExists",
        { id: oldHl.value! },
      );
      const freshCheck = await convexCall<{ exists: boolean }>(
        "mutation",
        "testing:getHighlightExists",
        { id: freshHl.value! },
      );
      expect(oldCheck.value?.exists).toBe(false);
      expect(freshCheck.value?.exists).toBe(true);
    });
  });

  describe("Extension Todos, Notes & Pomodoro Backend APIs", () => {
    it("supports full CRUD for todos, notes, and Pomodoro timer via extension token", async () => {
      // Todo lifecycle
      const todoCreate = await convexCall<string>(
        "mutation",
        "ext:createTodo",
        {
          token: extTokenA,
          text: "Extension API todo",
        },
      );
      expect(todoCreate.status).toBe("success");
      const todoId = todoCreate.value!;

      const todoList = await convexCall<
        Array<{ _id: string; text: string; done: boolean }>
      >("query", "ext:listTodos", { token: extTokenA });
      expect(todoList.value?.some((t) => t._id === todoId)).toBe(true);

      const todoDone = await convexCall("mutation", "ext:updateTodo", {
        token: extTokenA,
        id: todoId,
        done: true,
      });
      expect(todoDone.status).toBe("success");

      const todoDel = await convexCall("mutation", "ext:removeTodo", {
        token: extTokenA,
        id: todoId,
      });
      expect(todoDel.status).toBe("success");

      // Note lifecycle
      const noteCreate = await convexCall<string>(
        "mutation",
        "ext:createNote",
        {
          token: extTokenA,
          title: "Ext API Note",
          content: "Captured directly via extension session.",
        },
      );
      expect(noteCreate.status).toBe("success");
      const noteId = noteCreate.value!;

      const noteList = await convexCall<Array<{ _id: string; title: string }>>(
        "query",
        "ext:listNotes",
        { token: extTokenA },
      );
      expect(noteList.value?.some((n) => n._id === noteId)).toBe(true);

      const noteDel = await convexCall("mutation", "ext:removeNote", {
        token: extTokenA,
        id: noteId,
      });
      expect(noteDel.status).toBe("success");

      // Pomodoro timer lifecycle
      const pomoStart = await convexCall("mutation", "ext:pomodoroAction", {
        token: extTokenA,
        action: "start",
        phase: "work",
        tzOffsetMinutes: 330,
      });
      expect(pomoStart.status).toBe("success");

      const pomoState = await convexCall<{ status: string; phase: string }>(
        "query",
        "ext:getPomodoro",
        { token: extTokenA, todayKey: "2027-01-01" },
      );
      expect(pomoState.value?.status).toBe("running");

      const pomoReset = await convexCall("mutation", "ext:pomodoroAction", {
        token: extTokenA,
        action: "reset",
        phase: "work",
        tzOffsetMinutes: 330,
      });
      expect(pomoReset.status).toBe("success");
    });
  });

  describe("MCP Flashcards & Whiteboard Tools", () => {
    it("creates flashcard decks, cards, and whiteboard diagrams via MCP", async () => {
      const deckRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_flashcard_deck",
        arguments: { name: "MCP::Physics" },
      });
      expect(deckRes.status).toBe(200);
      expect((deckRes.json?.result as { isError?: boolean })?.isError).not.toBe(
        true,
      );
      const deckPayload = JSON.parse(
        (deckRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "{}",
      ) as { id?: string; deckId?: string };
      const deckId = deckPayload.id ?? deckPayload.deckId;
      expect(deckId).toBeTruthy();

      const cardRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_flashcards_bulk",
        arguments: {
          deckId,
          cards: [
            {
              front: "What is F = m * a?",
              back: "Newton's Second Law of Motion",
            },
          ],
        },
      });
      expect(cardRes.status).toBe(200);
      expect((cardRes.json?.result as { isError?: boolean })?.isError).not.toBe(
        true,
      );

      const decksList = await mcpRpc(tokenA, "tools/call", {
        name: "list_flashcard_decks",
        arguments: {},
      });
      const decksText =
        (decksList.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "";
      expect(decksText).toContain("MCP::Physics");

      const wbCreate = await mcpRpc(tokenA, "tools/call", {
        name: "create_note",
        arguments: {
          title: "MCP Flow Diagram",
          type: "whiteboard",
        },
      });
      expect(wbCreate.status).toBe(200);
      const wbPayload = JSON.parse(
        (wbCreate.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "{}",
      ) as { id?: string };
      expect(wbPayload.id).toBeTruthy();

      const drawRes = await mcpRpc(tokenA, "tools/call", {
        name: "draw_on_whiteboard",
        arguments: {
          id: wbPayload.id,
          shapes: [
            { id: "n1", type: "rectangle", x: 0, y: 0, label: "Client" },
            { id: "n2", type: "rectangle", x: 300, y: 0, label: "Convex" },
            { type: "arrow", fromId: "n1", toId: "n2", label: "WebSocket" },
          ],
        },
      });
      expect(drawRes.status).toBe(200);
      expect((drawRes.json?.result as { isError?: boolean })?.isError).not.toBe(
        true,
      );

      const inspectRes = await mcpRpc(tokenA, "tools/call", {
        name: "get_whiteboard",
        arguments: { id: wbPayload.id },
      });
      expect(inspectRes.status).toBe(200);
      const inspectText =
        (inspectRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "";
      expect(inspectText).toContain("Client");
      expect(inspectText).toContain("Convex");
    });
  });

  describe("Razorpay Webhook HMAC Signature Security", () => {
    function signRazorpay(body: string, secret: string): string {
      return crypto
        .createHmac("sha256", secret)
        .update(body, "utf8")
        .digest("hex");
    }

    it("rejects missing/forged signatures, blocks non-INR currency, and accepts valid HMAC events", async () => {
      const payload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_test_123",
              order_id: "order_test_123",
              amount: 19900,
              currency: "INR",
              notes: { userId: userIdA },
            },
          },
        },
      });

      // Missing signature -> 400
      const noSig = await fetch(`${CONVEX_SITE_URL}/razorpay/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: payload,
      });
      expect(noSig.status).toBe(400);

      // Invalid/tampered signature -> 400
      const badSig = await fetch(`${CONVEX_SITE_URL}/razorpay/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": "deadbeef".repeat(8),
        },
        body: payload,
      });
      expect(badSig.status).toBe(400);

      // Valid signature with unsupported currency -> 400
      const usdPayload = JSON.stringify({
        event: "payment.captured",
        payload: {
          payment: {
            entity: {
              id: "pay_usd_1",
              order_id: "order_usd_1",
              amount: 500,
              currency: "USD",
              notes: { userId: userIdA },
            },
          },
        },
      });
      const usdRes = await fetch(`${CONVEX_SITE_URL}/razorpay/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": signRazorpay(
            usdPayload,
            TEST_RAZORPAY_WEBHOOK_SECRET,
          ),
        },
        body: usdPayload,
      });
      expect(usdRes.status).toBe(400);

      // Valid signature with ignored event -> 200 ignored
      const ignoredBody = JSON.stringify({
        event: "subscription.authenticated",
        payload: {},
      });
      const ignoredRes = await fetch(`${CONVEX_SITE_URL}/razorpay/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": signRazorpay(
            ignoredBody,
            TEST_RAZORPAY_WEBHOOK_SECRET,
          ),
        },
        body: ignoredBody,
      });
      expect(ignoredRes.status).toBe(200);
      expect(await ignoredRes.text()).toBe("ignored");

      // Valid signature with INR payment.captured -> 200 ok
      const validRes = await fetch(`${CONVEX_SITE_URL}/razorpay/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": signRazorpay(
            payload,
            TEST_RAZORPAY_WEBHOOK_SECRET,
          ),
        },
        body: payload,
      });
      expect(validRes.status).toBe(200);
      expect(await validRes.text()).toBe("ok");
    });
  });

  describe("Convex File Storage (_storage) Note Image Uploads", () => {
    it("accepts raster PNG uploads to _storage and rejects non-raster SVG/HTML uploads", async () => {
      // 1x1 transparent PNG
      const pngBytes = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      );

      const urlRes = await convexCall<string>(
        "mutation",
        "testing:generateTestImageUploadUrl",
        { email: USER_A },
      );
      expect(urlRes.status).toBe("success");

      const uploadRes = await fetch(urlRes.value!, {
        method: "POST",
        headers: { "Content-Type": "image/png" },
        body: pngBytes,
      });
      expect(uploadRes.ok).toBe(true);
      const { storageId } = (await uploadRes.json()) as { storageId: string };
      expect(storageId).toBeTruthy();

      const verified = await convexCall<{
        url: string;
        contentType: string;
        bytes: number;
      }>("mutation", "testing:verifyTestImageUpload", {
        email: USER_A,
        storageId,
      });
      expect(verified.status).toBe("success");
      expect(verified.value?.contentType).toBe("image/png");
      expect(verified.value?.bytes).toBe(pngBytes.byteLength);
      expect(verified.value?.url).toBeTruthy();

      // Upload SVG -> must be rejected and deleted
      const svgUrlRes = await convexCall<string>(
        "mutation",
        "testing:generateTestImageUploadUrl",
        { email: USER_A },
      );
      const svgUpload = await fetch(svgUrlRes.value!, {
        method: "POST",
        headers: { "Content-Type": "image/svg+xml" },
        body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      });
      const { storageId: svgStorageId } = (await svgUpload.json()) as {
        storageId: string;
      };
      const rejected = await convexCall(
        "mutation",
        "testing:verifyTestImageUpload",
        { email: USER_A, storageId: svgStorageId },
      );
      expect(rejected.status).toBe("error");
    });
  });

  describe("Anki FSRS-6 Flashcards (Safe Defaults, Daily Limits & Sibling Burying)", () => {
    it("defaults autoFailOnTimeout to false, enforces daily newPerDay limits, and buries reversed siblings on review", async () => {
      const createDeckRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_flashcard_deck",
        arguments: { name: "German::SRS Audit" },
      });
      expect(createDeckRes.status).toBe(200);
      const deckCreated = JSON.parse(
        (createDeckRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "{}",
      ) as { id?: string };
      expect(deckCreated.id).toBeTruthy();
      const deckId = deckCreated.id!;

      // Verify autoFailOnTimeout defaults to false (matching Anki Desktop)
      const decksRes = await mcpRpc(tokenA, "tools/call", {
        name: "list_flashcard_decks",
        arguments: {},
      });
      const decksList = JSON.parse(
        (decksRes.json?.result as { content?: { text?: string }[] })
          ?.content?.[0]?.text ?? "[]",
      ) as Array<{ id: string; autoFailOnTimeout?: boolean }>;
      const createdDeck = decksList.find((d) => d.id === deckId);
      expect(createdDeck?.autoFailOnTimeout).toBe(false);

      // Set newPerDay = 1 to verify daily limit enforcement
      const updateRes = await mcpRpc(tokenA, "tools/call", {
        name: "update_flashcard_deck",
        arguments: { deckId, newPerDay: 1, buryNewSiblings: true },
      });
      expect(updateRes.status).toBe(200);

      // Create 2 basic-reversed notes (4 cards total: 2 sibling pairs)
      const bulkRes = await mcpRpc(tokenA, "tools/call", {
        name: "create_flashcards_bulk",
        arguments: {
          deckId,
          cards: [
            { kind: "basic-reversed", front: "der Hund", back: "the dog" },
            { kind: "basic-reversed", front: "die Katze", back: "the cat" },
          ],
        },
      });
      expect(bulkRes.status).toBe(200);

      // Queue must respect newPerDay = 1 (totalDue = 1, not 4)
      const q1Res = await mcpRpc(tokenA, "tools/call", {
        name: "get_flashcard_review_queue",
        arguments: { deckId, tzOffsetMinutes: 330 },
      });
      const q1 = JSON.parse(
        (q1Res.json?.result as { content?: { text?: string }[] })?.content?.[0]
          ?.text ?? "{}",
      ) as { totalDue: number; items: Array<{ cardId: string }> };
      expect(q1.totalDue).toBe(1);
      expect(q1.items).toHaveLength(1);

      // Answer the first card with Easy (graduates immediately to review)
      const ansRes = await mcpRpc(tokenA, "tools/call", {
        name: "answer_flashcard",
        arguments: {
          cardId: q1.items[0]!.cardId,
          rating: 4,
          tzOffsetMinutes: 330,
        },
      });
      expect(ansRes.status).toBe(200);
      const ans = JSON.parse(
        (ansRes.json?.result as { content?: { text?: string }[] })?.content?.[0]
          ?.text ?? "{}",
      ) as { newState: string };
      expect(ans.newState).toBe("review");

      // After studying 1 new card (limit=1), queue should now have 0 due
      const q2Res = await mcpRpc(tokenA, "tools/call", {
        name: "get_flashcard_review_queue",
        arguments: { deckId, tzOffsetMinutes: 330 },
      });
      const q2 = JSON.parse(
        (q2Res.json?.result as { content?: { text?: string }[] })?.content?.[0]
          ?.text ?? "{}",
      ) as { totalDue: number };
      expect(q2.totalDue).toBe(0);

      // Raise newPerDay to 10 -> the sibling of note 1 must be buried, leaving only note 2's 2 cards
      await mcpRpc(tokenA, "tools/call", {
        name: "update_flashcard_deck",
        arguments: { deckId, newPerDay: 10 },
      });
      const q3Res = await mcpRpc(tokenA, "tools/call", {
        name: "get_flashcard_review_queue",
        arguments: { deckId, tzOffsetMinutes: 330 },
      });
      const q3 = JSON.parse(
        (q3Res.json?.result as { content?: { text?: string }[] })?.content?.[0]
          ?.text ?? "{}",
      ) as { totalDue: number };
      expect(q3.totalDue).toBe(2);
    });
  });

  describe("Margin Bunny (Keep in Mind Reminders & Auth Isolation)", () => {
    it("rejects unauthenticated mutations and returns null for unauthenticated getConfig", async () => {
      const cfg = await convexCall("query", "bunny:getConfig", {});
      expect(cfg.status).toBe("success");
      expect(cfg.value).toBeNull();

      const createUnauth = await convexCall(
        "mutation",
        "bunny:createReminder",
        {
          text: "Drink water",
        },
      );
      expect(createUnauth.status).toBe("error");

      const settingsUnauth = await convexCall(
        "mutation",
        "bunny:updateSettings",
        { cadence: "playful" },
      );
      expect(settingsUnauth.status).toBe("error");

      const claimUnauth = await convexCall<{ granted: boolean }>(
        "mutation",
        "bunny:claimPeek",
        { reason: "scheduled" },
      );
      expect(claimUnauth.status).toBe("success");
      expect(claimUnauth.value?.granted).toBe(false);

      const ackUnauth = await convexCall(
        "mutation",
        "bunny:acknowledgePeek",
        {},
      );
      expect(ackUnauth.status).toBe("success");
      expect(ackUnauth.value).toBeNull();
    });

    it("persists reminders, cadence, snooze, and isolates users cleanly", async () => {
      const res = await convexCall<{
        userACount: number;
        userAFirstText: string | null;
        userBCount: number;
        userBCountAfterDelete: number;
        cadence: string | null;
        snoozedUntil: number | null;
        updated1Enabled: boolean | null;
        updated1LastShownAt: number | null;
        id2Exists: boolean;
      }>("mutation", "testing:testBunnyFlow", {
        emailA: USER_A,
        emailB: USER_B,
      });

      expect(res.status).toBe("success");
      expect(res.value?.userACount).toBe(2);
      expect(res.value?.userAFirstText).toBe("Check posture");
      expect(res.value?.userBCount).toBe(1);
      expect(res.value?.userBCountAfterDelete).toBe(0);
      expect(res.value?.cadence).toBe("playful");
      expect(res.value?.snoozedUntil).toBeGreaterThan(Date.now());
      expect(res.value?.updated1Enabled).toBe(false);
      expect(res.value?.updated1LastShownAt).toBeTruthy();
      expect(res.value?.id2Exists).toBe(true);
    });
  });
});
