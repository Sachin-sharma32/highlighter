import { expect, test, chromium, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import { getExtensionDistPath, resetDb } from "./helpers";

const TEST_EMAIL = "extension-e2e@marginalia.dev";
const DASHBOARD_URL = "http://localhost:5173";

async function signInThroughDashboard(page: Page, email: string) {
  await page.goto(
    `${DASHBOARD_URL}/test-signin?email=${encodeURIComponent(email)}`,
  );
  await page.waitForURL(`${DASHBOARD_URL}/`);
}

test.beforeAll(() => {
  const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  execSync(`${pnpmCmd} run build:ext`, {
    cwd: path.resolve(__dirname, ".."),
    stdio: "pipe",
  });
});

async function launchExtensionContext() {
  const extensionPath = getExtensionDistPath();
  const userDataDir = mkdtempSync(path.join(tmpdir(), "marginalia-extension-"));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
    ],
  });

  const serviceWorker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker"));
  const extensionId = new URL(serviceWorker.url()).host;

  return {
    context,
    extensionId,
    userDataDir,
    async cleanup() {
      await context.close();
      rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

async function startArticleServer() {
  const html = readFileSync(
    path.resolve(__dirname, "./fixtures/article.html"),
    "utf8",
  );

  const server = await new Promise<Server>((resolve) => {
    const instance = createServer((_request, response) => {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
    });
    instance.listen(0, "127.0.0.1", () => resolve(instance));
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to bind article server");
  }

  return {
    server,
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

async function selectAndHighlightOnPage(articlePage: Page) {
  // Wait for content script to finish initializing (floating widget host mounts after init)
  await articlePage.waitForSelector("#marginalia-host", {
    state: "attached",
    timeout: 10_000,
  });

  await expect(async () => {
    await articlePage.evaluate(() => {
      const paragraph = document.getElementById("p2");
      if (!paragraph?.firstChild) throw new Error("Missing paragraph");
      const range = document.createRange();
      range.setStart(paragraph.firstChild, 0);
      range.setEnd(paragraph.firstChild, 68);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    const hasSwatch = await articlePage.evaluate(
      () =>
        !!document
          .querySelector("#marginalia-host")
          ?.shadowRoot?.querySelector(".marginalia-nib-swatch"),
    );
    expect(hasSwatch).toBe(true);
  }).toPass({ timeout: 10_000, intervals: [250, 500] });

  await articlePage.evaluate(() => {
    const button = document
      .querySelector("#marginalia-host")
      ?.shadowRoot?.querySelector(
        ".marginalia-nib-swatch",
      ) as HTMLButtonElement | null;
    button?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
}

test("pairs the extension, saves a highlight, and syncs it back to the dashboard", async () => {
  await resetDb(TEST_EMAIL);

  const { context, extensionId, cleanup } = await launchExtensionContext();
  const articleServer = await startArticleServer();

  try {
    const dashboardPage = await context.newPage();
    await signInThroughDashboard(dashboardPage, TEST_EMAIL);

    await dashboardPage.goto(`${DASHBOARD_URL}/?connect=1`);
    await dashboardPage.getByTestId("generate-pairing-code-button").click();
    const code = await dashboardPage
      .getByTestId("pairing-code-value")
      .textContent();
    if (!code) throw new Error("Failed to extract pairing code");

    const popupPage = await context.newPage();
    await popupPage.goto(
      `chrome-extension://${extensionId}/src/popup/index.html`,
    );
    await popupPage.getByTestId("popup-pairing-input").fill(code);
    await popupPage.getByTestId("popup-connect-button").click();
    await expect(popupPage.getByTestId("popup-on-page-label")).toBeVisible();

    const articlePage = await context.newPage();
    await articlePage.goto(articleServer.url);
    await selectAndHighlightOnPage(articlePage);

    await expect(
      articlePage.locator(
        'marg-hl.marg-h[data-color="amber"]:not([data-id^="pending-"])',
      ),
    ).toHaveCount(1, { timeout: 10_000 });

    await articlePage.reload();
    await expect(
      articlePage.locator('marg-hl.marg-h[data-color="amber"]'),
    ).toHaveCount(1, { timeout: 10_000 });

    await dashboardPage.goto(DASHBOARD_URL);
    await dashboardPage.getByTestId("library-all-highlights").click();
    await expect(
      dashboardPage.getByTestId("highlight-row").first(),
    ).toBeVisible();
  } finally {
    await articleServer.close();
    await cleanup();
  }
});

test("recolors, annotates, views in side panel, and deletes a highlight via EditCard", async () => {
  await resetDb(TEST_EMAIL);

  const { context, extensionId, cleanup } = await launchExtensionContext();
  const articleServer = await startArticleServer();

  try {
    const dashboardPage = await context.newPage();
    await signInThroughDashboard(dashboardPage, TEST_EMAIL);

    // Pair extension
    await dashboardPage.goto(`${DASHBOARD_URL}/?connect=1`);
    await dashboardPage.getByTestId("generate-pairing-code-button").click();
    const code = await dashboardPage
      .getByTestId("pairing-code-value")
      .textContent();
    if (!code) throw new Error("Failed to extract pairing code");

    const popupPage = await context.newPage();
    await popupPage.goto(
      `chrome-extension://${extensionId}/src/popup/index.html`,
    );
    await popupPage.getByTestId("popup-pairing-input").fill(code);
    await popupPage.getByTestId("popup-connect-button").click();
    await expect(popupPage.getByTestId("popup-on-page-label")).toBeVisible();

    // Create a highlight on the article page
    const articlePage = await context.newPage();
    await articlePage.goto(articleServer.url);
    await selectAndHighlightOnPage(articlePage);
    await expect(
      articlePage.locator(
        'marg-hl.marg-h[data-color="amber"]:not([data-id^="pending-"])',
      ),
    ).toHaveCount(1, { timeout: 10_000 });

    // Click existing highlight to open EditCard inside Shadow DOM, recolor to rose
    await articlePage.locator("marg-hl.marg-h").first().click();
    await articlePage.waitForFunction(
      () =>
        !!document
          .querySelector("#marginalia-host")
          ?.shadowRoot?.querySelector('button[aria-label="Set color to rose"]'),
    );
    await articlePage.evaluate(() => {
      const roseBtn = document
        .querySelector("#marginalia-host")
        ?.shadowRoot?.querySelector(
          'button[aria-label="Set color to rose"]',
        ) as HTMLButtonElement | null;
      roseBtn?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await expect(
      articlePage.locator('marg-hl.marg-h[data-color="rose"]'),
    ).toHaveCount(1);

    // Reload article and confirm rose highlight persists
    await articlePage.reload();
    await expect(
      articlePage.locator('marg-hl.marg-h[data-color="rose"]'),
    ).toHaveCount(1, { timeout: 10_000 });

    // Open Extension Side Panel, switch to "All pages", and confirm the highlight is synced there
    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(
      `chrome-extension://${extensionId}/src/sidepanel/index.html`,
    );
    await expect(sidePanelPage.locator("body")).toContainText("1 total", {
      timeout: 10_000,
    });
    await sidePanelPage.getByRole("button", { name: "All pages" }).click();
    await expect(sidePanelPage.locator("body")).toContainText(
      "The margins are where the argument happens",
      { timeout: 10_000 },
    );

    // Delete the highlight via EditCard and confirm it disappears and moves to Archive
    await articlePage.locator("marg-hl.marg-h").first().click();
    await articlePage.waitForFunction(
      () =>
        !!document
          .querySelector("#marginalia-host")
          ?.shadowRoot?.querySelector('button[title="Delete highlight"]'),
    );
    await articlePage.evaluate(() => {
      const delBtn = document
        .querySelector("#marginalia-host")
        ?.shadowRoot?.querySelector(
          'button[title="Delete highlight"]',
        ) as HTMLButtonElement | null;
      delBtn?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await expect(articlePage.locator("marg-hl.marg-h")).toHaveCount(0);

    await dashboardPage.goto(`${DASHBOARD_URL}/archive`);
    await expect(dashboardPage.getByTestId("archive-view")).toContainText(
      "The margins are where the argument happens",
    );
  } finally {
    await articleServer.close();
    await cleanup();
  }
});

test("uses the floating To-Do widget on a webpage and syncs tasks to the dashboard", async () => {
  await resetDb(TEST_EMAIL);

  const { context, extensionId, cleanup } = await launchExtensionContext();
  const articleServer = await startArticleServer();

  try {
    const dashboardPage = await context.newPage();
    await signInThroughDashboard(dashboardPage, TEST_EMAIL);

    // Pair extension
    await dashboardPage.goto(`${DASHBOARD_URL}/?connect=1`);
    await dashboardPage.getByTestId("generate-pairing-code-button").click();
    const code = await dashboardPage
      .getByTestId("pairing-code-value")
      .textContent();
    if (!code) throw new Error("Failed to extract pairing code");

    const popupPage = await context.newPage();
    await popupPage.goto(
      `chrome-extension://${extensionId}/src/popup/index.html`,
    );
    await popupPage.getByTestId("popup-pairing-input").fill(code);
    await popupPage.getByTestId("popup-connect-button").click();
    await expect(popupPage.getByTestId("popup-on-page-label")).toBeVisible();

    // Open article page and open the floating To-Do widget inside #marginalia-host Shadow DOM
    const articlePage = await context.newPage();
    await articlePage.goto(articleServer.url);

    await articlePage.waitForFunction(
      () =>
        !!document
          .querySelector("#marginalia-host")
          ?.shadowRoot?.querySelector('button[aria-label="Open todo list"]'),
      { timeout: 10_000 },
    );
    await articlePage.evaluate(() => {
      const btn = document
        .querySelector("#marginalia-host")
        ?.shadowRoot?.querySelector(
          'button[aria-label="Open todo list"]',
        ) as HTMLButtonElement | null;
      btn?.click();
    });

    // Type a task into the floating widget and submit
    const todoInput = articlePage.locator(
      '#marginalia-host input[placeholder="Add a task…"]',
    );
    await expect(todoInput).toBeVisible({ timeout: 5_000 });
    await todoInput.fill("Synced from floating widget");
    await todoInput.press("Enter");

    await expect(articlePage.locator("#marginalia-host")).toContainText(
      "Synced from floating widget",
      { timeout: 10_000 },
    );

    // Confirm the task synced to the web dashboard /tasks view
    await dashboardPage.goto(`${DASHBOARD_URL}/tasks`);
    await expect(dashboardPage.getByTestId("tasks-view")).toContainText(
      "Synced from floating widget",
      { timeout: 10_000 },
    );
  } finally {
    await articleServer.close();
    await cleanup();
  }
});
