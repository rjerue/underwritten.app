import { expect, test, type Page } from "@playwright/test";

import { gotoEditor, rawMode } from "./helpers";

async function changeFile(page: Page, path: string, text: string | null) {
  await page.evaluate(
    async ({ path, text }) => {
      let directory = await navigator.storage.getDirectory();
      const segments = ["Harness", ...path.split("/")];
      const name = segments.pop()!;
      for (const segment of segments) {
        directory = await directory.getDirectoryHandle(segment, { create: true });
      }
      if (text === null) return directory.removeEntry(name);
      const handle = await directory.getFileHandle(name, { create: true });
      const stream = await handle.createWritable();
      await stream.write(text);
      await stream.close();
    },
    { path, text },
  );
}

async function focusWindow(page: Page) {
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
  });
}

test.beforeEach(async ({ page }) => {
  // Substitute only the OS picker; exercise real Chromium filesystem handles and IndexedDB.
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Harness"),
    });
  });
  await gotoEditor(page);
  await changeFile(page, "note.txt", "Baseline");
  await changeFile(page, "notes/old.md", "Old");
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-section-storage").click();
  await page.getByTestId("autosave-toggle").click();
  await page.getByRole("button", { name: /^Native Folder/ }).click();
  await expect(page.getByTestId("native-folder-name")).toContainText("Harness");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tree-entry-note.txt")).toBeVisible();
});

test("focus refreshes root and expanded folders without a loading flash", async ({ page }) => {
  const notes = page.getByTestId("tree-entry-notes");
  await notes.click();
  await expect(page.getByTestId("tree-entry-notes/old.md")).toBeVisible();
  await notes.evaluate((node) => {
    new MutationObserver(() => {
      if (node.textContent?.includes("Loading")) node.setAttribute("data-flashed", "true");
    }).observe(node, { childList: true, subtree: true });
  });
  await changeFile(page, "new.md", "New");
  await changeFile(page, "notes/old.md", null);
  await changeFile(page, "notes/new.md", "New");
  await focusWindow(page);
  await expect(page.getByTestId("tree-entry-new.md")).toBeVisible({ timeout: 1500 });
  await expect(page.getByTestId("tree-entry-notes/new.md")).toBeVisible({ timeout: 1500 });
  await expect(page.getByTestId("tree-entry-notes/old.md")).toHaveCount(0);
  await expect(notes).not.toHaveAttribute("data-flashed", "true");
  await changeFile(page, "notes/new.md", null);
  await expect(page.getByTestId("tree-entry-notes/new.md")).toHaveCount(0, { timeout: 6500 });
  await expect(notes).not.toHaveAttribute("data-flashed", "true");
});
test("autosave preserves the draft without recreating an externally deleted file", async ({
  page,
}) => {
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("tree-entry-note.txt").click();
  await expect(rawMode(page)).toHaveValue("Baseline");
  await rawMode(page).fill("My draft");
  await changeFile(page, "note.txt", null);
  await expect(page.getByTestId("file-error")).toContainText("deleted", { timeout: 2500 });
  await expect(rawMode(page)).toHaveValue("My draft");
  await expect(page.getByTestId("tree-entry-note.txt")).toHaveCount(0, { timeout: 6500 });
  page.once("dialog", (dialog) => dialog.accept("recovered.txt"));
  await page.getByTestId("sidebar-save").click();
  await expect(page.getByTestId("tree-entry-recovered.txt")).toBeVisible();
});
test("focus follows clean file changes and preserves local edits during conflicts", async ({
  page,
}) => {
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("tree-entry-note.txt").click();
  await expect(rawMode(page)).toHaveValue("Baseline");
  await changeFile(page, "note.txt", "Harness edit");
  await focusWindow(page);
  await expect(rawMode(page)).toHaveValue("Harness edit", { timeout: 1200 });
  await rawMode(page).fill("Local edit");
  await changeFile(page, "note.txt", "Second edit");
  await focusWindow(page);
  await expect(page.getByTestId("disk-conflict-banner")).toBeVisible();
  await expect(rawMode(page)).toHaveValue("Local edit");
  await page.getByTestId("disk-conflict-open-disk").click();
  await expect(rawMode(page)).toHaveValue("Second edit");
  await changeFile(page, "note.txt", null);
  await focusWindow(page);
  await expect(page.getByTestId("file-error")).toContainText("deleted", { timeout: 1200 });
  await expect(rawMode(page)).toHaveValue("Second edit");
});
test("a harness edit during autosave is not overwritten", async ({ page }) => {
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("tree-entry-note.txt").click();
  await expect(rawMode(page)).toHaveValue("Baseline");
  await page.evaluate(() => {
    // oxlint-disable-next-line typescript-eslint/unbound-method -- both calls explicitly bind the original file handle.
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      FileSystemFileHandle.prototype.createWritable = open;
      const external = await open.call(this);
      await external.write("Last moment change");
      await external.close();
      return open.call(this, options);
    };
  });
  await rawMode(page).fill("My draft");
  await expect(page.getByTestId("disk-conflict-banner")).toBeVisible({ timeout: 3500 });
  await expect(rawMode(page)).toHaveValue("My draft");
  const saved = await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const directory = await root.getDirectoryHandle("Harness");
    const handle = await directory.getFileHandle("note.txt");
    return (await handle.getFile()).text();
  });
  expect(saved).toBe("Last moment change");
});
test("autosave leaves folders collapsed and the caret in the draft", async ({ page }) => {
  const notes = page.getByTestId("tree-entry-notes");
  await notes.click();
  page.once("dialog", (dialog) => dialog.accept());
  const entry = page.getByTestId("tree-entry-notes/old.md");
  await entry.click();
  await page.getByTestId("mode-raw").click();
  await expect(rawMode(page)).toHaveValue("Old");
  await notes.click();
  await expect(entry).toHaveCount(0);
  await rawMode(page).fill("Still writing");
  await rawMode(page).press("ArrowLeft");
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const directory = await root.getDirectoryHandle("Harness");
        const notes = await directory.getDirectoryHandle("notes");
        const handle = await notes.getFileHandle("old.md");
        return (await handle.getFile()).text();
      }),
    )
    .toContain("Still writing");
  await focusWindow(page);
  await expect(entry).toHaveCount(0);
  await expect(rawMode(page)).toBeFocused();
  await expect(rawMode(page)).toHaveJSProperty("selectionStart", "Still writin".length);
});
