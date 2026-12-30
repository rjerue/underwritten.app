import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { createDraft, editor, gotoEditor, rawMode, selectEditorText } from "./helpers";

const source = "Before café after";
for (const mode of ["raw", "write"]) {
  for (const modifier of ["Meta", "Control"]) {
    test(`${modifier} formatting toggles on imported ${mode} selections`, async ({ page }) => {
      await gotoEditor(page);
      await page.evaluate(
        (hash) => {
          location.hash = hash;
        },
        "#import=v1." + gzipSync(source).toString("base64url"),
      );
      const raw = rawMode(page);
      await expect(raw).toHaveValue(source);
      if (mode === "write") {
        page.once("dialog", (dialog) => dialog.accept());
        await page.getByTestId("mode-write").click();
        await expect(editor(page)).toHaveText(source);
        await selectEditorText(page, "café");
      } else {
        await raw.focus();
        await raw.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 11));
      }
      for (const [key, marked] of [
        ["b", "**café**"],
        ["i", "*café*"],
        ["u", "<u>café</u>"],
        ["Shift+x", "~~café~~"],
      ]) {
        for (const expected of [source.replace("café", marked), source]) {
          await page.keyboard.press(`${modifier}+${key}`);
          if (mode === "write") {
            await expect(editor(page)).toHaveText(expected);
            await expect
              .poll(() => page.evaluate(() => window.getSelection()?.toString()))
              .toBe("café");
          } else {
            await expect(raw).toHaveValue(expected);
            expect(
              await raw.evaluate((el: HTMLTextAreaElement) =>
                el.value.slice(el.selectionStart, el.selectionEnd),
              ),
            ).toBe("café");
          }
        }
      }
    });
  }
}
test("formatting a whole document preserves embedded blocks and toggles off", async ({ page }) => {
  await gotoEditor(page);
  await page.getByTestId("mode-raw").click();
  const raw = rawMode(page);
  const code = "```jsx\nlet x = 1;\n```";
  await raw.fill(`one\n${code}\ntwo`);
  await page.getByTestId("mode-write").click();
  await editor(page).focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Meta+b");
  await page.getByTestId("mode-raw").click();
  await expect(raw).toHaveValue(`**one**\n${code}\n**two**`);
  await page.getByTestId("mode-write").click();
  await editor(page).focus();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await page.getByTestId("mode-raw").click();
  await expect(raw).toHaveValue(`one\n${code}\ntwo`);
});

test("formatting ignores unrelated inputs and other chords", async ({ page }) => {
  await gotoEditor(page, createDraft([source]));
  await selectEditorText(page, "café");
  const accepts = (el: HTMLElement, init: KeyboardEventInit) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        metaKey: true,
        key: "b",
        ...init,
      }),
    );
  for (const init of [{ key: "k" }, { shiftKey: true }, { altKey: true }, { isComposing: true }]) {
    expect(await editor(page).evaluate(accepts, init)).toBe(true);
  }
  await page.keyboard.press("Control+f");
  const input = page.getByTestId("editor-find-input");
  await expect(input).toBeFocused();
  expect(await input.evaluate(accepts, {})).toBe(true);
  await expect(editor(page)).toHaveText(source);
});
test("a collapsed caret stays between markers in Write and Raw Markdown", async ({ page }) => {
  await gotoEditor(page);
  await editor(page).focus();
  await page.keyboard.press("Control+b");
  await page.keyboard.type("word");
  await page.getByTestId("mode-raw").click();
  const raw = rawMode(page);
  await expect(raw).toHaveValue("**word**");
  await raw.focus();
  await raw.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 6, "backward"));
  await page.keyboard.press("Meta+b");
  await expect(raw).toHaveValue("word");
  expect(await raw.evaluate((el: HTMLTextAreaElement) => el.selectionDirection)).toBe("backward");
  await page.keyboard.press("End");
  await page.keyboard.press("Meta+i");
  await page.keyboard.type("more");
  await expect(raw).toHaveValue("word*more*");
});
