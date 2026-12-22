import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, editor } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function invite(host: Page, guest: Page) {
  await Promise.all([
    gotoEditor(host, createDraft(["Opening"])),
    gotoEditor(guest, createDraft(["Private"])),
  ]);
  for (const page of [host, guest]) {
    await page.getByTestId("workspace-collaborate").click();
    await page.getByText("Manual connection", { exact: true }).click();
  }
  const toggle = host.getByLabel("Live visual editing");
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(host.getByText(/autosave/i)).toBeVisible();
  await button(host, "Create invite").click();
  const code = await host.getByLabel("Your invite").inputValue();
  expect(code).not.toContain("Opening");
  await guest.getByLabel("Paste invite").fill(code);
  await expect(guest.getByText(/live visual editing.*new tab/i)).toBeVisible();
}

test("live visual invitations disclose autosave and the guest tab before answering", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await invite(host, guest);
  // A scratchpad answer must not activate a live host.
  const code = JSON.parse(await guest.getByLabel("Paste invite").inputValue());
  delete code.live;
  await guest.getByLabel("Paste invite").fill(JSON.stringify(code));
  await expect(guest.getByText(/live visual editing.*new tab/i)).toBeHidden();
  await button(guest, "Create answer").click();
  await host.getByLabel("Paste answer").fill(await guest.getByLabel("Your answer").inputValue());
  await button(host, "Connect").click();
  await expect(host.getByText(/could not connect/i)).toBeVisible();
  await expect(host.getByTestId("live-session")).toHaveCount(0);
  await guest.close();
});

async function connectLive(host: Page, guest: Page) {
  await invite(host, guest);
  await button(guest, "Create answer").click();
  const answer = await guest.getByLabel("Your answer").inputValue();
  expect(answer).not.toContain("Private");
  await host.getByLabel("Paste answer").fill(answer);
  await button(host, "Connect").click();
  for (const page of [host, guest]) {
    await expect(page.getByTestId("live-session")).toBeVisible();
    await expect(page.getByRole("dialog", { name: /Co-write/ })).not.toBeVisible();
    await expect(editor(page)).toHaveText("Opening");
  }
}

async function add(page: Page, suffix: string) {
  await editor(page).click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(suffix);
}

test("live peers edit in place and stop sharing before returning to a private tab", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await guest.addInitScript(() => {
    const send = Reflect.get(RTCDataChannel.prototype, "send");
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: string) {
      if (data.includes("Private")) document.body.dataset.leaked = "true";
      Reflect.apply(send, this, [data]);
    } as typeof send;
  });
  await connectLive(host, guest);
  await add(host, " A");
  await expect(editor(guest)).toHaveText("Opening A");
  await add(guest, " B");
  await expect(editor(host)).toHaveText("Opening A B");
  await guest.getByRole("tab", { selected: false }).click();
  await expect(editor(guest)).toHaveText("Private");
  for (const page of [guest, host]) await expect(page.getByTestId("live-session")).toHaveCount(0);
  await expect(editor(host)).toHaveText("Opening A B");
  expect(await guest.locator("body").getAttribute("data-leaked")).toBeNull();
  await guest.close();
});

test("live cursor frames stay separate from Markdown and disappear on disconnect", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await connectLive(host, guest);
  await editor(guest).click();
  await guest.keyboard.press("Control+End");
  await expect(host.getByTestId("peer-cursor")).toBeVisible();
  await expect(editor(host)).toHaveText("Opening");
  await button(guest, "Disconnect").click();
  for (const page of [guest, host]) {
    await expect(page.getByTestId("live-session")).toHaveCount(0);
    await expect(page.getByTestId("peer-cursor")).toHaveCount(0);
    await expect(editor(page)).toHaveText("Opening");
  }
  await guest.close();
});
test("delayed live edits converge without echoing remote changes", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await connectLive(host, guest);
  // Delay one direction so the guest receives a simultaneous insert before
  // the host can acknowledge the guest's own insertion.
  await guest.evaluate(() => {
    const send = Reflect.get(RTCDataChannel.prototype, "send");
    const queue: Array<() => void> = [];
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: string) {
      queue.push(() => Reflect.apply(send, this, [data]));
    } as typeof send;
    window.addEventListener(
      "release",
      () => {
        RTCDataChannel.prototype.send = send;
        queue.forEach((fn) => fn());
      },
      { once: true },
    );
  });
  await add(guest, " B");
  await expect(editor(guest)).toHaveText("Opening B");
  await add(host, " A");
  await expect(editor(guest)).toHaveText("Opening A B");
  await guest.evaluate(() => window.dispatchEvent(new Event("release")));
  await expect(editor(host)).toHaveText("Opening A B");
  await add(guest, "!");
  await expect(editor(host)).toHaveText("Opening A B!");
  await guest.close();
});
