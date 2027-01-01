import { expect, test } from "@playwright/test";
import { resetDb, signInAs } from "./helpers";

const TEST_EMAIL = "auth-e2e@marginalia.dev";

test.describe("Authentication & route protection", () => {
  test("redirects unauthenticated visitors to /signin and preserves returnTo", async ({
    page,
  }) => {
    await page.goto("/tasks");
    await page.waitForURL((url) => url.pathname === "/signin");

    const parsed = new URL(page.url());
    expect(parsed.searchParams.get("returnTo")).toBe("/tasks");
    await expect(page.getByText("Welcome back")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Continue in Local Dev" }),
    ).toBeVisible();
  });

  test("signs in via Continue in Local Dev and honors returnTo redirect", async ({
    page,
  }) => {
    await resetDb("local@marginalia.dev");

    await page.goto("/archive");
    await page.waitForURL((url) => url.pathname === "/signin");

    await page.getByRole("button", { name: "Continue in Local Dev" }).click();
    await page.waitForURL((url) => url.pathname === "/archive", {
      timeout: 20_000,
    });
    await expect(page.getByTestId("archive-view")).toBeVisible();
  });

  test("signs in via /test-signin and signs out back to /signin", async ({
    page,
  }) => {
    await resetDb(TEST_EMAIL);
    await signInAs(page, TEST_EMAIL);

    await expect(page.getByTestId("topnav-logo")).toBeVisible();

    // Open user menu in TopNav and sign out
    await page.getByTestId("topnav").locator("button").last().click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await page.waitForURL((url) => url.pathname === "/signin", {
      timeout: 15_000,
    });
    await expect(page.getByText("Welcome back")).toBeVisible();
  });
});
