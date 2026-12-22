import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, editor } from "./helpers";
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const count = (p: Page) => p.getByTestId("participant-count");
const invite = (p: Page) => button(p, "Invite guest");
async function add(host: Page, guest: Page, n: number, live: boolean) {
  await guest.getByTestId("workspace-collaborate").click();
  await guest.getByText("Manual connection", { exact: true }).click();
  if (n === 2) {
    await host.getByTestId("workspace-collaborate").click();
    await host.getByText("Manual connection", { exact: true }).click();
    await host.getByLabel("Display name").fill("River");
    if (live) await host.getByLabel("Live visual editing").check();
    await button(host, "Create invite").click();
  } else await invite(host).click();
  await guest.getByLabel("Display name").fill(`Writer ${n}`);
  await guest.getByLabel("Paste invite").fill(await host.getByLabel("Your invite").inputValue());
  await button(guest, "Create answer").click();
  await host.getByLabel("Paste answer").fill(await guest.getByLabel("Your answer").inputValue());
  await button(host, "Connect").click();
  for (const page of [host, guest])
    await expect(count(page)).toHaveText(`${n} connected`, { timeout: 10000 });
}
for (const live of [true, false])
  test(`group co-writing ${live ? "visual" : "scratchpad"}: late join, edits and departures`, async ({
    page: host,
    browser,
  }) => {
    test.setTimeout(240000);
    const size = 13;
    const peers = [host];
    const pad = (p: Page) => p.getByLabel("Shared Markdown");
    const check = async (p: Page, text: string) =>
      live ? expect(editor(p)).toHaveText(text) : expect(pad(p)).toHaveValue(text);
    async function append(p: Page, text: string) {
      // Use a real insertion: reading then filling the whole textarea would
      // explicitly delete any peer input received between those two events.
      await (live ? editor(p) : pad(p)).click();
      await p.keyboard.press("Control+End");
      await p.keyboard.insertText(text);
    }
    try {
      await gotoEditor(host, createDraft(["Start"]));
      for (let n = 2; n <= size; n++) {
        const guest = await browser.newPage();
        peers.push(guest);
        await gotoEditor(guest, createDraft(["Private"]));
        await add(host, guest, n, live);
        await check(guest, n === 2 ? "Start" : "Start!");
        if (n === 2) {
          await append(guest, "!");
          await check(host, "Start!");
        }
      }
      await expect(invite(host)).toBeEnabled();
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
      if (live)
        await expect(
          peers[1].getByTestId("peer-cursor").filter({ hasText: "Writer 13" }),
        ).toBeVisible();
      await button(peers[1], "Disconnect").click();
      await expect(count(host)).toHaveText(`${size - 1} connected`);
      await expect(invite(host)).toBeEnabled();
      await append(host, " end");
      await check(peers[2], "Start! last end");
      await check(peers[1], "Start! last");
      // All remaining writers type in parallel. Every insertion must survive,
      // in the same order on every participant, regardless of delivery order.
      const remaining = [host, ...peers.slice(2)];
      await Promise.all(remaining.map((page, i) => append(page, String.fromCharCode(65 + i))));
      const body = (page: Page) => (live ? editor(page).innerText() : pad(page).inputValue());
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
