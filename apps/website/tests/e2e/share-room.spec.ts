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

for (const native of [false, true])
  test(`host disconnect: save a guest copy in ${native ? "a native folder" : "browser storage"} or close`, async ({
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
      await expect(host.getByRole("dialog")).toHaveCount(0);
      await expect(host.getByTestId("participant-count")).toHaveText("1 connected");
      for (const width of [375, 1280]) {
        await host.setViewportSize({ width, height: 720 });
        if (width < 1024) {
          const drawer = host.locator('aside[data-mobile-layout="drawer"]');
          await expect(drawer).toBeVisible();
          if ((await drawer.getAttribute("data-collapsed")) === "false")
            await drawer.getByTestId("sidebar-toggle").click();
          await expect(drawer).toHaveAttribute("data-collapsed", "true");
        }
        const bar = host.getByTestId("live-session");
        await expect(bar).toHaveCSS("position", "fixed");
        const box = (await bar.boundingBox())!;
        expect(Math.abs(box.x + box.width / 2 - width / 2)).toBeLessThan(2);
        expect(box.y + box.height).toBeGreaterThan(width < 1024 ? 600 : 675);
        await button(host, "Copy link").click({ trial: true });
        expect(box.y + box.height).toBeLessThan(720);
      }
      await host.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await host.bringToFront();
      await button(host, "Copy link").click();
      await expect(host.getByTitle("Link copied")).toBeVisible();
      const inviteUrl = await host.evaluate(() => navigator.clipboard.readText());
      expect(inviteUrl).toMatch(/\/#join=[a-f0-9]{32}$/);
      await expect(host.getByLabel("Share link", { exact: true })).toHaveCount(0);
      await expect(editor(host)).toBeFocused();
      await host.keyboard.press("Control+End");
      await host.keyboard.insertText(" while waiting");
      const current = `${opening} while waiting`;
      await expect(editor(host)).toHaveText(current);
      expect(inviteUrl).not.toContain(opening);
      const url = new URL(inviteUrl);
      expect(inviteUrl).toBe(`${new URL(host.url()).origin}/${url.hash}`);

      if (native) {
        await first.addInitScript(() =>
          Object.assign(window, {
            showDirectoryPicker: async () =>
              (await navigator.storage.getDirectory()).getDirectoryHandle("Folder", {
                create: true,
              }),
          }),
        );
        await gotoEditor(first, createDraft());
        await first.getByTestId("open-settings").click();
        await first.getByTestId("settings-section-storage").click();
        await first.getByRole("button", { name: /^Native Folder/ }).click();
        await expect(first.getByTestId("native-folder-name")).toContainText("Folder");
        await first.keyboard.press("Escape");
        await first.evaluate((url) => (location.hash = new URL(url).hash), inviteUrl);
        await button(first, "Join").click();
      } else await join(first, inviteUrl, "Willow");
      await expect(first.getByTestId("live-session")).toBeVisible({ timeout: 15000 });
      await expect(editor(first)).toHaveText(current);
      await expect(host.getByTestId("participant-count")).toHaveText("2 connected");
      await join(second, inviteUrl, "Ash");
      for (const peer of peers) {
        await expect(peer.getByTestId("live-session")).toBeVisible({ timeout: 15000 });
        await expect(peer.getByTestId("participant-count")).toHaveText("3 connected", {
          timeout: 15000,
        });
        await expect(editor(peer)).toHaveText(current);
      }

      await expect(editor(host)).toBeFocused();
      await host.keyboard.press("Control+End");
      await host.keyboard.insertText(` ${revision}`);
      for (const peer of peers) await expect(editor(peer)).toHaveText(`${current} ${revision}`);

      await button(host, "Disconnect").click();
      for (const peer of peers) await expect(peer.getByTestId("live-session")).toBeHidden();
      const ended = (p: Page) => p.getByRole("dialog", { name: "Host disconnected" });
      await expect(ended(host)).toBeHidden();
      for (const guest of [first, second]) await expect(ended(guest)).toBeVisible();
      first.once("dialog", (d) => d.dismiss());
      await button(first, "Save a copy").click();
      await expect(ended(first)).toBeVisible();
      const existing = await first.evaluateHandle(async (native) => {
        const root = await navigator.storage.getDirectory();
        const dir = native ? await root.getDirectoryHandle("Folder") : root;
        const file = await dir.getFileHandle("existing.md", { create: true });
        const writer = await file.createWritable();
        await writer.write("Private draft");
        await writer.close();
        return file;
      }, native);
      first.once("dialog", (d) => d.accept("existing.md"));
      await button(first, "Save a copy").click();
      await expect(ended(first)).toContainText(/already exists.*choose a different name/i);
      expect(await existing.evaluate(async (file) => (await file.getFile()).text())).toBe(
        "Private draft",
      );
      await expect(editor(first)).toHaveText(`${current} ${revision}`);
      first.once("dialog", (d) => d.accept("copy.md"));
      await button(first, "Save a copy").click();
      await expect(ended(first)).toBeHidden();
      expect(
        await first.evaluate(async (native) => {
          const root = await navigator.storage.getDirectory();
          const dir = native ? await root.getDirectoryHandle("Folder") : root;
          return (await (await dir.getFileHandle("copy.md")).getFile()).text();
        }, native),
      ).toContain(revision);
      second.once("dialog", (d) => d.accept());
      await button(second, "Close tab").click();
      await expect(ended(second)).toBeHidden();
      await expect(editor(second)).not.toContainText(revision);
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
