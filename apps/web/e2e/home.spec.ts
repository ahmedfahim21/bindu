/** The public tour is usable before login and never starts a real bot run. */
import { expect, test } from "@playwright/test";

test("home leads to sign-in and keeps authenticated visits in chat", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("team of bots");
  await expect(page.getByRole("navigation", { name: "Landing page previews" })).toHaveCount(0);
  await expect(page.locator("form")).toHaveCount(0);
  await page.getByRole("link", { name: "Get started" }).first().click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByRole("link", { name: "Back home" }).click();
  await page.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Continue as Alice" })).toBeVisible();
  await page.goto("/?error=google");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("Sign-in did not finish.");
  await page.getByRole("button", { name: "Continue as Alice" }).click();
  await expect(page.getByRole("navigation", { name: "Bots" })).toBeVisible();
  await page.goto("/sign-in");
  await expect(page.getByRole("navigation", { name: "Bots" })).toBeVisible();
});

test("the three Doodle previews have working examples and mobile navigation", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/?design=meadow");
  const previews = page.getByRole("navigation", { name: "Landing page previews" });
  const sky = page.getByRole("button", { name: "Toggle night sky" });
  await sky.click();
  await expect(sky).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("link", { name: "Meet the bots" }).click();
  await page.getByRole("link", { name: "Try the Research bot" }).click();
  await page.getByRole("button", { name: "Show the details" }).click();
  await expect(page.getByText(/Clay and firing/)).toBeVisible();
  await page.getByRole("button", { name: /Sort my inbox/ }).click();
  await page.getByRole("button", { name: "Draft a reply" }).click();
  await expect(page.getByText(/all six of us/)).toBeVisible();
  await previews.getByRole("link", { name: "Postcard" }).click();
  await page.getByRole("button", { name: "Stamp the postcard" }).click();
  await expect(page.getByText("Bon voyage!")).toBeVisible();
  await page.getByRole("button", { name: "Plan Sunday" }).click();
  await expect(page.getByText(/Kukkarahalli Lake/)).toBeVisible();
  await previews.getByRole("link", { name: "Roll Call" }).click();
  await page.getByRole("button", { name: "Travel" }).click();
  await page.getByRole("link", { name: "Try Travel" }).click();
  await expect(page.getByRole("button", { name: "Plan Sunday" })).toBeVisible();
  await page.getByText("Do I have to keep Bindu open?").click();
  await expect(page.getByText(/You can close the tab/)).toBeVisible();
});

for (const design of ["meadow", "postcard", "roll-call"]) {
  test(`${design} fits phones, tablets and desktop`, async ({ page }) => {
    await page.goto("/?design=" + design);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 375, 414, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 840 });
      await expect(page.locator("h1")).toBeVisible();
      expect(await page.evaluate(() => {
        const overflow = Array.from(document.querySelectorAll("a, button, summary, h1, h2")).filter(el => {
          const rect = el.getBoundingClientRect();
          return rect.width && (rect.left < -1 || rect.right > innerWidth + 1);
        });
        return { width: document.documentElement.scrollWidth, overflow: overflow.map(el => el.getAttribute("aria-label") ?? el.textContent) };
      })).toEqual({ width, overflow: [] });
    }
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
  });
}
