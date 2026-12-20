import { expect, test } from "@playwright/test";

test("theme picker persists each palette and follows the OS only in System", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  const toggle = page.getByRole("button", { name: "Toggle theme" });
  const root = page.locator("html");
  const colors = new Set<string>();
  const accents = new Set<string>();
  await toggle.click();
  for (const name of ["Dracula", "Paper", "Sage", "Light", "Midnight", "Nord", "Plum", "Dark"]) {
    const option = page.getByRole("menuitemradio", { name, exact: true });
    await expect(option).toBeVisible();
    await option.click();
    const scheme = ["Paper", "Sage", "Light"].includes(name) ? "light" : "dark";
    await expect(root).toHaveCSS("color-scheme", scheme);
    await page.reload();
    await toggle.click();
    await expect(option).toBeChecked();
    await expect(root).toHaveClass(new RegExp(`\\b${scheme}\\b`));
    const color = await page
      .locator("body")
      .evaluate((body) => getComputedStyle(body).backgroundColor);
    const accent = await root.evaluate((el) =>
      getComputedStyle(el).getPropertyValue("--tab-accent"),
    );
    if (name === "Dracula") {
      expect(color).toBe("rgb(40, 42, 54)");
      expect(accent.trim()).toBe("#ff79c6");
    }
    expect(accent.trim()).not.toBe("");
    expect(colors.has(color)).toBe(false);
    expect(accents.has(accent)).toBe(false);
    colors.add(color);
    accents.add(accent);
  }
  await page.getByRole("menuitemradio", { name: "System" }).click();
  await expect(root).toHaveCSS("color-scheme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("color-scheme", "dark");
});
