import { test, expect } from "@playwright/test";
import { gotoEditor, createDraft, rawMode } from "./helpers";
test("open files stay distinct, protect edits and support keyboard navigation", async ({
  page,
}) => {
  await gotoEditor(page, createDraft([""]));
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    for (const name of ["a.txt", "b.txt"]) {
      const stream = await (await root.getFileHandle(name, { create: true })).createWritable();
      await stream.write(name);
      await stream.close();
    }
  });
  await page.reload();
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  await page.getByTestId("tree-entry-a.txt").click();
  await expect(tab("a.txt")).toBeVisible({ timeout: 1800 });
  await rawMode(page).fill("edited A");
  await page.getByTestId("tree-entry-b.txt").click();
  await expect(rawMode(page)).toHaveValue("b.txt");
  await expect(tab("a.txt")).toHaveAttribute("data-dirty", "true");
  await tab("b.txt").press("ArrowLeft");
  await expect(rawMode(page)).toHaveValue("edited A");
  await page.getByTestId("tree-entry-b.txt").click();
  await page.reload();
  await tab("a.txt").click();
  await expect(rawMode(page)).toHaveValue("edited A");
  await page.getByTestId("tree-entry-b.txt").focus();
  await page.keyboard.press("F2");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("renamed.txt");
  await page.keyboard.press("Enter");
  await expect(tab("renamed.txt")).toBeVisible();
  await page.getByRole("button", { name: "Close renamed.txt", exact: true }).click();
  await expect(tab("b.txt")).toHaveCount(0);
  await expect(rawMode(page)).toHaveValue("edited A");
});

test("a late first save cannot rename or dirty a new tab", async ({ page }) => {
  await gotoEditor(page, createDraft(["first draft"]));
  await page.evaluate(() => {
    const prototype = FileSystemWritableFileStream.prototype;
    const close = Reflect.get(prototype, "close");
    prototype.close = async function () {
      prototype.close = close;
      await close.call(this);
      await new Promise<void>((resolve) => {
        window.addEventListener("release-save", () => resolve(), { once: true });
        document.body.dataset.savePending = "true";
      });
    };
  });
  page.once("dialog", (dialog) => dialog.accept("first.txt"));
  await page.getByRole("button", { name: "Save file", exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-save-pending", "true");
  await page.getByRole("button", { name: "New tab" }).click();
  const active = page.getByRole("tab", { selected: true });
  await expect(active).toHaveAccessibleName("Untitled");
  const saved = await page.evaluate(async () => {
    window.dispatchEvent(new Event("release-save"));
    const root = await navigator.storage.getDirectory();
    return (await (await root.getFileHandle("first.txt")).getFile()).text();
  });
  expect(saved).toContain("first draft");
  await expect(active).toHaveAccessibleName("Untitled");
  await expect(active).toHaveAttribute("data-dirty", "false");
});
