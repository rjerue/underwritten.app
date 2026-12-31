import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, editor } from "./helpers";
import { createShareLink, joinShareLink } from "./share-link";
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const count = (p: Page) => p.getByTestId("participant-count");
test("group co-writing: late join, edits and departures", async ({ page: host, browser }) => {
  test.setTimeout(240000);
  const size = 13;
  const peers = [host];
  const check = (p: Page, text: string) => expect(editor(p)).toHaveText(text);
  async function append(p: Page, text: string) {
    await editor(p).click();
    await p.keyboard.press("Control+End");
    await p.keyboard.insertText(text);
  }
  try {
    await gotoEditor(host, createDraft(["Start"]));
    const link = await createShareLink(host, "River");
    for (let n = 2; n <= size; n++) {
      const guest = await browser.newPage();
      peers.push(guest);
      await gotoEditor(guest, createDraft(["Private"]));
      await joinShareLink(guest, link, `Writer ${n}`);
      for (const page of [host, guest]) await expect(count(page)).toHaveText(`${n} connected`);
      await check(guest, n === 2 ? "Start" : "Start!");
      if (n === 2) {
        await append(guest, "!");
        await check(host, "Start!");
      }
    }
    await expect(button(host, "Copy link")).toBeEnabled();
    for (const page of [host, peers[1]]) {
      await count(page).click();
      const list = page.getByRole("dialog", { name: "Participants" });
      await expect(list.getByRole("listitem")).toHaveCount(size);
      await expect(list).toContainText("River");
      await expect(list).toContainText("Writer 13");
      await page.keyboard.press("Escape");
      await expect(list).toBeHidden();
    }
    await append(peers[size - 1], " last");
    await Promise.all(peers.map((p) => check(p, "Start! last")));
    await expect(
      peers[1].getByTestId("peer-cursor").filter({ hasText: "Writer 13" }),
    ).toBeVisible();
    await button(peers[1], "Disconnect").click();
    await expect(count(host)).toHaveText(`${size - 1} connected`);
    await expect(button(host, "Copy link")).toBeEnabled();
    await append(host, " end");
    await check(peers[2], "Start! last end");
    await check(peers[1], "Start! last");
    // All remaining writers type in parallel. Every insertion must survive,
    // in the same order on every participant, regardless of delivery order.
    const remaining = [host, ...peers.slice(2)];
    await Promise.all(
      remaining.map(async (page) => {
        await check(page, "Start! last end");
        await editor(page).click();
        await page.keyboard.press("Control+End");
      }),
    );
    await Promise.all(
      remaining.map((page, i) => page.keyboard.insertText(String.fromCharCode(65 + i))),
    );
    const body = (page: Page) => editor(page).innerText();
    await expect
      .poll(async () =>
        (await body(host)).slice("Start! last end".length).split("").sort().join(""),
      )
      .toBe("ABCDEFGHIJKL");
    const result = await body(host);
    await Promise.all(remaining.map((page) => check(page, result)));
    await button(host, "Disconnect").click();
    await expect(count(peers[2])).toHaveCount(0);
  } finally {
    await Promise.all(peers.slice(1).map((p) => p.close()));
  }
});
