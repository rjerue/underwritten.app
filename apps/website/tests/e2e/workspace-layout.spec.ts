import { test, expect } from "@playwright/test";
import { gotoEditor } from "./helpers";
for (const side of ["left", "right"])
  test(`the tab strip meets the ${side} explorer in both states`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 880 });
    await gotoEditor(page);
    await page.getByTestId("open-settings").click();
    await page.getByTestId("settings-section-layout").click();
    await page.getByRole("button", { name: new RegExp(side, "i") }).click();
    await page.keyboard.press("Escape");
    const sidebar = page.getByTestId("file-sidebar");
    await expect(sidebar).toHaveAttribute("data-side", side);
    const gap = () =>
      sidebar.evaluate((node, side) => {
        const panel = node.getBoundingClientRect();
        const tabs = document
          .querySelector("[role=tablist]")!
          .parentElement!.getBoundingClientRect();
        return side === "left" ? tabs.left - panel.right : panel.left - tabs.right;
      }, side);
    await expect.poll(gap).toBe(0);
    await page.getByTestId("sidebar-toggle").click();
    await expect.poll(gap, { timeout: 1400 }).toBe(0);
    await page.getByTestId("sidebar-toggle").click();
    const about = sidebar.getByTestId("about-nav");
    await expect(about).toHaveAccessibleName("About Underwritten");
    expect((await about.boundingBox())!.height).toBeGreaterThanOrEqual(36);
    await expect(sidebar.locator("footer")).not.toContainText("Not saved yet");
    const mode = await page.getByTestId("mode-write").boundingBox();
    const tools = await page.getByTestId("open-settings").boundingBox();
    expect(Math.abs(mode!.y - tools!.y)).toBeLessThan(5);
    await sidebar.getByTestId("about-nav").click();
    await expect(page.getByTestId("about-page")).toContainText("Create share link");
  });
test("small screens keep two tool rows and drawer navigation", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 });
  await gotoEditor(page);
  await expect(page.getByTestId("mode-write")).toBeVisible();
  const height = await page.getByTestId("editor-tools").evaluate((el) => el.clientHeight);
  expect(height).toBeLessThan(100);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  const drawer = page.getByTestId("file-sidebar");
  if ((await drawer.getAttribute("data-collapsed")) === "true")
    await page.getByTestId("sidebar-toggle").click();
  await expect(drawer.getByTestId("about-nav")).toBeVisible();
});
