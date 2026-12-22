import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, editor } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function connect(host: Page, guest: Page) {
  for (const page of [host, guest]) {
    await page.getByTestId("workspace-collaborate").click();
    await page.getByText("Manual connection", { exact: true }).click();
  }
  await host.getByRole("checkbox", { name: /Live visual editing/ }).check({ timeout: 3000 });
  await button(host, "Create invite").click();
  await guest.getByLabel("Paste invite").fill(await host.getByLabel("Your invite").inputValue());
  await button(guest, "Create answer").click();
  await host.getByLabel("Paste answer").fill(await guest.getByLabel("Your answer").inputValue());
  await button(host, "Connect").click();
  for (const page of [host, guest])
    await expect(page.getByTestId("live-session")).toBeVisible({ timeout: 15000 });
}

test("prose caret follows peer selection without stealing focus and clears on blur", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await Promise.all([
    gotoEditor(host, createDraft(["Opening", ...Array(40).fill("More")])),
    gotoEditor(guest),
  ]);
  await connect(host, guest);
  await editor(guest).click({ position: { x: 1, y: 10 } });
  await editor(host).click({ position: { x: 1, y: 10 } });
  await host.keyboard.press("Home");
  const caret = guest.getByTestId("peer-cursor");
  await expect(caret).toHaveText("Host");
  await expect(caret).toHaveCSS("pointer-events", "none");
  await expect(editor(guest)).toBeFocused();
  const start = await editor(guest).boundingBox();
  await expect.poll(async () => (await caret.boundingBox())?.x).toBeCloseTo(start!.x, 0);
  await host.keyboard.press("End");
  await expect.poll(async () => (await caret.boundingBox())?.x).toBeGreaterThan(start!.x + 20);
  const end = (await caret.boundingBox())!;
  await host.keyboard.insertText(" line");
  await expect.poll(async () => (await caret.boundingBox())?.x).toBeGreaterThan(end.x + 20);
  await guest.mouse.move(start!.x + 50, start!.y + 50);
  await guest.mouse.wheel(0, 400);
  await expect.poll(async () => (await editor(guest).boundingBox())?.y).toBeLessThan(0);
  await expect(caret).toBeHidden();
  await guest.mouse.wheel(0, -400);
  await expect(caret).toBeVisible();
  await editor(host).blur();
  await expect(caret).toBeHidden();
  await guest.close();
});

test("guest cursor follows visual cells and multiline code on the host", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  const draft = createDraft(["Opening", "[TABLE:table-1]", "[CODEBLOCK:code-block-demo]", "End"], {
    tables: [
      {
        data: [
          ["Name", "Role"],
          ["Ada", "Writer"],
        ],
        id: "table-1",
        position: 1,
      },
    ],
    codeBlocks: [{ code: "hello\nworld", id: "code-block-demo", position: 2, language: null }],
  });
  await Promise.all([gotoEditor(host, draft), gotoEditor(guest)]);
  await connect(host, guest);
  const caret = host.getByTestId("peer-cursor");
  for (const id of ["header-cell-1", "body-cell-1-2", "code-block-input"]) {
    const target = guest.getByTestId(id);
    await target.click({ position: { x: 5, y: 10 }, timeout: 5000 });
    await target.press("Home");
    const box = (await host.getByTestId(id).boundingBox())!;
    await expect(caret).toHaveText("Guest");
    await expect
      .poll(async () => {
        const mark = await caret.boundingBox();
        return (
          mark && mark.x >= box.x && mark.x < box.x + 22 && mark.y >= box.y && mark.y < box.y + 30
        );
      })
      .toBe(true);
    await target.press("Control+End");
    await expect.poll(async () => (await caret.boundingBox())?.x).toBeGreaterThan(box.x + 30);
    if (id === "code-block-input")
      await expect.poll(async () => (await caret.boundingBox())?.y).toBeGreaterThan(box.y + 35);
    await target.blur();
    await expect(caret).toBeHidden();
  }
  await guest.close();
});
