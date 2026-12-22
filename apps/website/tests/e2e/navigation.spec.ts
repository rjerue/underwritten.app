import { test, expect } from "@playwright/test";
import { gotoEditor, createDraft, rawMode } from "./helpers";

test("command palette filters and runs editor actions from the keyboard", async ({ page }) => {
  await gotoEditor(page, createDraft(["draft"]));
  await page.keyboard.press("Control+Shift+p");
  const input = page.getByRole("combobox", { name: "Commands" });
  await expect(input).toBeFocused();
  await input.fill("new tab");
  await input.press("Enter");
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByLabel("Open command palette").click();
  await input.press("Escape");
  await expect(input).toBeHidden();
});
for (const native of [false, true]) {
  test(`Quick Open walks nested ${native ? "native" : "browser"} folders without opening binary files`, async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.assign(window, {
        showDirectoryPicker: async () =>
          (await navigator.storage.getDirectory()).getDirectoryHandle("Harness"),
      }),
    );
    await gotoEditor(page, createDraft(["draft"]));
    await page.evaluate(async (native) => {
      const root = await navigator.storage.getDirectory();
      const dir = native ? await root.getDirectoryHandle("Harness", { create: true }) : root;
      const notes = await dir.getDirectoryHandle("notes", { create: true });
      for (const name of ["first.txt", "second.txt", "binary.txt"]) {
        const writer = await (await notes.getFileHandle(name, { create: true })).createWritable();
        await writer.write(name.startsWith("binary") ? "\0needle" : name + "\nneedle");
        await writer.close();
      }
    }, native);
    if (native) {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("settings-section-storage").click();
      await page.getByTestId("autosave-toggle").click();
      await page.getByRole("button", { name: /^Native Folder/ }).click();
      await expect(page.getByTestId("native-folder-name")).toContainText("Harness");
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Meta+p");
    const files = page.getByRole("combobox", { name: "Quick Open" });
    await expect(files).toBeFocused();
    await files.fill("notes/");
    await expect(page.getByRole("option")).toHaveText(["notes/first.txt", "notes/second.txt"]);
    await files.press("ArrowDown");
    await files.press("Enter");
    await expect(rawMode(page)).toHaveValue("second.txt\nneedle");
    await rawMode(page).fill("new unsaved line");
    await page.keyboard.press("Control+Shift+f");
    const search = page.getByRole("combobox", { name: "Search workspace" });
    await expect(search).toBeFocused();
    await search.fill("NEEDLE");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.getByRole("option", { name: /notes\/first.txt/ }).click();
    await expect(rawMode(page)).toHaveValue("first.txt\nneedle");
    const selection = () =>
      rawMode(page).evaluate((el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      );
    await expect.poll(selection).toBe("needle");
    await page.keyboard.press("Meta+Shift+f");
    await search.fill("unsaved");
    await expect(page.getByRole("option")).toContainText("second.txt");
    await search.press("Enter");
    await expect.poll(selection).toBe("unsaved");
  });
}
test("Outline ignores fenced examples and selects headings in the writing surface", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 780 });
  await gotoEditor(
    page,
    createDraft(["# Title", "[CODEBLOCK:code-block-demo]", "## Chapter two"], {
      codeBlocks: [{ code: "# Not a heading", language: null, id: "code-block-demo", position: 1 }],
    }),
  );
  await page.getByLabel("Open command palette").click();
  await expect(page.getByRole("button", { name: "Outline" })).toBeVisible();
  await page.getByRole("button", { name: "Outline" }).click();
  await expect(page.getByRole("listbox", { name: "Results" }).getByRole("option")).toHaveCount(2);
  await page.getByRole("option", { name: /Chapter two/ }).click();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString()))
    .toBe("Chapter two");
  await expect(page.getByTestId("editor-surface")).toBeVisible();
  await page.keyboard.press("Control+Shift+f");
  await page.getByRole("combobox", { name: "Search workspace" }).fill("Chapter");
  await page.getByRole("option", { name: /Chapter/ }).click();
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Chapter");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
test("workspace search limits repeated hits, cancels stale queries and reports truncation", async ({
  page,
}) => {
  await gotoEditor(page, createDraft(["[*] ".repeat(125)]));
  await page.keyboard.press("Control+Shift+f");
  const dialog = page.getByRole("dialog", { name: "Workspace navigation" });
  const input = dialog.getByRole("combobox");
  await input.fill("absent");
  await input.fill("[*]");
  await expect(dialog.getByRole("option")).toHaveCount(100);
  await expect(dialog.getByRole("status")).toContainText("100");
  await input.fill("missing");
  await input.press("Escape");
  await page.keyboard.press("Control+p");
  await expect(dialog.getByRole("option")).toHaveCount(1);
});
test("palette hands off to history and collaboration", async ({ page }) => {
  await gotoEditor(page, createDraft(["draft"]));
  const commands = page.getByRole("combobox", { name: "Commands" });
  await page.keyboard.press("Meta+Shift+p");
  await commands.fill("history");
  await commands.press("Enter");
  await expect(page.getByRole("dialog", { name: /history/i })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Shift+p");
  await commands.fill("collab");
  await commands.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(/Co-write/i);
});
