import { beforeAll, describe, expect, it } from "vitest";

const CONVEX_URL = process.env.VITE_CONVEX_URL ?? "http://127.0.0.1:3220";

async function convexCall<T = unknown>(
  kind: "query" | "mutation" | "action",
  path: string,
  args: Record<string, unknown>,
  jwt?: string,
): Promise<{ status: string; value?: T; errorMessage?: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (jwt) {
    headers.Authorization = `Bearer ${jwt}`;
  }
  const res = await fetch(`${CONVEX_URL}/api/${kind}`, {
    method: "POST",
    headers,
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

async function signInPlaywright(email: string): Promise<string> {
  const res = await convexCall<{ tokens?: { token: string } }>(
    "action",
    "auth:signIn",
    {
      provider: "playwright",
      params: { email },
    },
  );
  if (res.status !== "success" || !res.value?.tokens?.token) {
    throw new Error(
      `Failed to sign in ${email}: ${res.errorMessage ?? JSON.stringify(res)}`,
    );
  }
  return res.value.tokens.token;
}

const USER_A = "io-opt-a@marginalia.dev";
const USER_B = "io-opt-b@marginalia.dev";

let jwtA = "";
let jwtB = "";

describe("Convex Database I/O Optimizations (Books & Flashcards)", () => {
  beforeAll(async () => {
    await convexCall("mutation", "testing:resetUserData", { email: USER_A });
    await convexCall("mutation", "testing:resetUserData", { email: USER_B });
    jwtA = await signInPlaywright(USER_A);
    jwtB = await signInPlaywright(USER_B);
  });

  it("enforces strict tenant isolation on decoupled books:getChapter and books:listHighlights, and skips no-op progress writes", async () => {
    const created = await convexCall<string>(
      "mutation",
      "books:createBook",
      {
        title: "I/O Optimization Test Book",
        author: "Test Author",
        format: "md",
        chapterCount: 2,
        totalChars: 200,
      },
      jwtA,
    );
    expect(created.status).toBe("success");
    const bookId = created.value!;

    const chAdded = await convexCall(
      "mutation",
      "books:addChapter",
      {
        bookId,
        index: 0,
        title: "Chapter 1",
        html: "<p>Private chapter body for User A.</p>",
        plainText: "Private chapter body for User A.",
      },
      jwtA,
    );
    expect(chAdded.status).toBe("success");

    const hlAdded = await convexCall<string>(
      "mutation",
      "books:addHighlight",
      {
        bookId,
        chapterIndex: 0,
        chapterTitle: "Chapter 1",
        text: "Private chapter body",
        startOffset: 0,
        endOffset: 20,
        color: "amber",
      },
      jwtA,
    );
    expect(hlAdded.status).toBe("success");

    // User A can read both chapter and highlights directly (decoupled from books doc)
    const chA = await convexCall<{ title: string; html: string } | null>(
      "query",
      "books:getChapter",
      { bookId, index: 0 },
      jwtA,
    );
    expect(chA.status).toBe("success");
    expect(chA.value?.title).toBe("Chapter 1");

    const hlA = await convexCall<Array<{ text: string }>>(
      "query",
      "books:listHighlights",
      { bookId },
      jwtA,
    );
    expect(hlA.status).toBe("success");
    expect(hlA.value).toHaveLength(1);

    // User B MUST NOT read User A's chapter or highlights
    const chB = await convexCall(
      "query",
      "books:getChapter",
      { bookId, index: 0 },
      jwtB,
    );
    expect(chB.status).toBe("success");
    expect(chB.value).toBeNull();

    const hlB = await convexCall<unknown[]>(
      "query",
      "books:listHighlights",
      { bookId },
      jwtB,
    );
    expect(hlB.status).toBe("success");
    expect(hlB.value).toEqual([]);

    // Progress & TTS progress persist and handle idempotent repeat calls cleanly
    await convexCall(
      "mutation",
      "books:updateProgress",
      { id: bookId, currentChapter: 0, currentScrollPct: 0.42 },
      jwtA,
    );
    const afterFirst = await convexCall<{
      updatedAt: number;
      currentScrollPct: number;
    }>("query", "books:byId", { id: bookId }, jwtA);
    expect(afterFirst.value?.currentScrollPct).toBeCloseTo(0.42, 3);

    // Repeat identical progress must be a no-op (updatedAt unchanged)
    await convexCall(
      "mutation",
      "books:updateProgress",
      { id: bookId, currentChapter: 0, currentScrollPct: 0.42 },
      jwtA,
    );
    const afterNoop = await convexCall<{ updatedAt: number }>(
      "query",
      "books:byId",
      { id: bookId },
      jwtA,
    );
    expect(afterNoop.value?.updatedAt).toBe(afterFirst.value?.updatedAt);

    await convexCall(
      "mutation",
      "books:updateTtsProgress",
      { id: bookId, chapterIndex: 0, paragraphIndex: 2, chunkIndex: 5 },
      jwtA,
    );
    const afterTts1 = await convexCall<{
      ttsChunk?: number;
      ttsUpdatedAt?: number;
    }>("query", "books:byId", { id: bookId }, jwtA);
    expect(afterTts1.value?.ttsChunk).toBe(5);

    // Repeat identical TTS progress must be a no-op (ttsUpdatedAt unchanged)
    await convexCall(
      "mutation",
      "books:updateTtsProgress",
      { id: bookId, chapterIndex: 0, paragraphIndex: 2, chunkIndex: 5 },
      jwtA,
    );
    const afterTts2 = await convexCall<{ ttsUpdatedAt?: number }>(
      "query",
      "books:byId",
      { id: bookId },
      jwtA,
    );
    expect(afterTts2.value?.ttsUpdatedAt).toBe(afterTts1.value?.ttsUpdatedAt);
  });

  it("supports lightweight flashcards:listDecks and index-bounded flashcards:getReviewQueue", async () => {
    const deckRes = await convexCall<string>(
      "mutation",
      "flashcards:createDeck",
      { name: "IO Test Deck" },
      jwtA,
    );
    expect(deckRes.status).toBe("success");
    const deckId = deckRes.value!;

    // Create 3 new cards
    for (let i = 1; i <= 3; i++) {
      const created = await convexCall(
        "mutation",
        "flashcards:createCard",
        {
          deckId,
          kind: "basic",
          front: `Question ${i}`,
          back: `Answer ${i}`,
          tags: [],
        },
        jwtA,
      );
      expect(created.status).toBe("success");
    }

    // Lightweight mode returns deck metadata without scanning cards
    const lightDecks = await convexCall<
      Array<{ _id: string; name: string; totalCards: number }>
    >(
      "query",
      "flashcards:listDecks",
      { tzOffsetMinutes: 330, includeCardCounts: false },
      jwtA,
    );
    expect(lightDecks.status).toBe("success");
    const lightTarget = lightDecks.value?.find((d) => d._id === deckId);
    expect(lightTarget?.name).toBe("IO Test Deck");
    expect(lightTarget?.totalCards).toBe(0);

    // Full mode returns exact counts
    const fullDecks = await convexCall<
      Array<{ _id: string; totalCards: number; newCount: number }>
    >(
      "query",
      "flashcards:listDecks",
      { tzOffsetMinutes: 330, includeCardCounts: true },
      jwtA,
    );
    expect(fullDecks.status).toBe("success");
    const fullTarget = fullDecks.value?.find((d) => d._id === deckId);
    expect(fullTarget?.totalCards).toBe(3);
    expect(fullTarget?.newCount).toBe(3);

    // Index-bounded getReviewQueue serves all 3 new cards and decrements cleanly after review
    const q1 = await convexCall<{
      counts: { newCount: number; learningCount: number; reviewCount: number };
      current: { card: { _id: string } } | null;
    }>(
      "query",
      "flashcards:getReviewQueue",
      { deckId, tzOffsetMinutes: 330, nowMs: Date.now() },
      jwtA,
    );
    expect(q1.status).toBe("success");
    expect(q1.value?.counts.newCount).toBe(3);
    expect(q1.value?.current?.card._id).toBeTruthy();

    // Answer card with Easy -> graduates to future review, queue drops to 2 new
    const answered = await convexCall(
      "mutation",
      "flashcards:answerCard",
      {
        cardId: q1.value!.current!.card._id,
        rating: 4,
        durationMs: 1200,
        tzOffsetMinutes: 330,
      },
      jwtA,
    );
    expect(answered.status).toBe("success");

    const q2 = await convexCall<{
      counts: { newCount: number; reviewCount: number };
    }>(
      "query",
      "flashcards:getReviewQueue",
      { deckId, tzOffsetMinutes: 330, nowMs: Date.now() },
      jwtA,
    );
    expect(q2.status).toBe("success");
    expect(q2.value?.counts.newCount).toBe(2);
    expect(q2.value?.counts.reviewCount).toBe(0);
  });
});
