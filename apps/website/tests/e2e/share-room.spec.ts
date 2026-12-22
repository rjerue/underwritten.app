import { expect, test, type Page } from "@playwright/test";
import { createDraft, editor, gotoEditor } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

function observeSignaling(page: Page) {
  const frames: string[] = [];
  page.on("websocket", (socket) => {
    if (!new URL(socket.url()).pathname.startsWith("/api/cowrite/")) return;
    socket.on("framesent", ({ payload }) => frames.push(payload.toString()));
    socket.on("framereceived", ({ payload }) => frames.push(payload.toString()));
  });
  return frames;
}

async function join(page: Page, url: string, name: string) {
  await page.goto(url);
  await page.getByLabel("Display name").fill(name);
  await button(page, "Join").click();
}

test("one private link joins two WebRTC guests and expires when the host disconnects", async ({
  page: host,
  browser,
}) => {
  test.setTimeout(60000);
  const opening = "PrivateOpeningCanary";
  const revision = "HostRevisionCanary";
  const first = await browser.newPage();
  const second = await browser.newPage();
  const peers = [host, first, second];
  const signaling = peers.map(observeSignaling);
  try {
    await gotoEditor(host, createDraft([opening]));
    await host.getByTestId("workspace-collaborate").click();
    await host.getByLabel("Display name").fill("River");
    await button(host, "Create share link").click();
    const link = host.getByLabel("Share link", { exact: true });
    await expect(link).toHaveValue(/\/#join=[a-f0-9]{32}$/);
    const inviteUrl = await link.inputValue();
    expect(inviteUrl).not.toContain(opening);
    const url = new URL(inviteUrl);
    expect(inviteUrl).toBe(`${new URL(host.url()).origin}/${url.hash}`);

    await join(first, inviteUrl, "Willow");
    await expect(first.getByTestId("live-session")).toBeVisible({ timeout: 15000 });
    await expect(editor(first)).toHaveText(opening);
    await expect(host.getByTestId("participant-count")).toHaveText("2 connected");
    await join(second, inviteUrl, "Ash");
    for (const peer of peers) {
      await expect(peer.getByTestId("live-session")).toBeVisible({ timeout: 15000 });
      await expect(peer.getByTestId("participant-count")).toHaveText("3 connected", {
        timeout: 15000,
      });
      await expect(editor(peer)).toHaveText(opening);
    }

    await editor(host).click();
    await host.keyboard.press("Control+End");
    await host.keyboard.insertText(` ${revision}`);
    for (const peer of peers) await expect(editor(peer)).toHaveText(`${opening} ${revision}`);

    await button(host, "Disconnect").click();
    for (const peer of peers) await expect(peer.getByTestId("live-session")).toBeHidden();
    for (const frames of signaling) {
      expect(frames.length).toBeGreaterThan(0);
      expect(frames.join("")).not.toContain(opening);
      expect(frames.join("")).not.toContain(revision);
    }

    const late = await browser.newPage();
    try {
      await join(late, inviteUrl, "Birch");
      await expect(late.getByText(/expired|no longer available|room not found/i)).toBeVisible();
      await expect(late.getByTestId("live-session")).toBeHidden();
      await expect(editor(late)).not.toContainText(opening);
    } finally {
      await late.close();
    }
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});
