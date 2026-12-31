import { expect, test, type Page, type WebSocketRoute } from "@playwright/test";
import { createDraft, editor, gotoEditor } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const room = "ab".repeat(16);
async function copyLink(page: Page) {
  await page.bringToFront();
  await button(page, "Copy link").click();
  await expect(page.getByTitle("Link copied")).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

test("one private link connects simultaneous writers only after Join and survives departures", async ({
  page: host,
  browser,
}) => {
  test.setTimeout(60000);
  const guests = await Promise.all([browser.newPage(), browser.newPage()]);
  for (const page of [host, ...guests]) {
    await page.addInitScript(() => {
      window.RTCPeerConnection = class extends RTCPeerConnection {
        constructor(config?: RTCConfiguration) {
          super(config);
          document.body.dataset.iceServers = JSON.stringify(config?.iceServers);
        }
      };
    });
  }
  // Exercise automatic offers and answers with large SDP payloads.
  const pad = (sdp: string) => sdp + "a=x-padding:" + "x".repeat(20000) + "\r\n";
  const sockets = new Map<string, WebSocketRoute>();
  const frames: string[] = [];
  let owner: WebSocketRoute | undefined;
  await host.routeWebSocket("**/api/cowrite/new", (socket) => {
    owner = socket;
    socket.send(JSON.stringify({ type: "created", room }));
    socket.onMessage((raw) => {
      frames.push(String(raw));
      const { type, id, sdp } = JSON.parse(String(raw));
      sockets.get(id)?.send(JSON.stringify({ type, sdp: pad(sdp) }));
    });
    socket.onClose(() => {
      owner = undefined;
    });
  });
  await gotoEditor(host, createDraft(["Private opening"]));
  await button(host, "Co-write").click();
  await expect(button(host, "Create share link")).toBeVisible();
  await expect(host.getByText("Manual connection", { exact: true })).toHaveCount(0);
  await expect(host.getByRole("dialog")).toContainText(/autosave/i);
  await host.getByLabel("Display name", { exact: true }).fill("Writer Zero");
  await button(host, "Create share link").click();
  await host.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const link = await copyLink(host);
  expect(link).toBe(new URL(`/#join=${room}`, host.url()).href);
  await expect(button(host, "Copy link")).toBeVisible();
  await Promise.all(
    guests.map(async (guest, i) => {
      const id = String(i + 1);
      await guest.routeWebSocket(`**/api/cowrite/${room}`, (socket) => {
        sockets.set(id, socket);
        owner?.send(JSON.stringify({ type: "join", id }));
        socket.onMessage((raw) => {
          frames.push(String(raw));
          const { type, sdp } = JSON.parse(String(raw));
          owner?.send(JSON.stringify({ type, id, sdp: pad(sdp) }));
        });
        socket.onClose(() => {
          sockets.delete(id);
          owner?.send(JSON.stringify({ type: "leave", id }));
        });
      });
      await guest.goto(link);
      await expect(guest.getByRole("dialog")).toContainText(/new tab.*autosave/i);
      await expect(guest.getByText("Manual connection", { exact: true })).toHaveCount(0);
      await guest.getByLabel("Display name", { exact: true }).fill(`Writer ${id}`);
    }),
  );
  expect(sockets.size).toBe(0);
  await Promise.all(guests.map((guest) => button(guest, "Join").click()));
  for (const page of [host, ...guests]) {
    await expect(page.getByTestId("participant-count")).toHaveText("3 connected", {
      timeout: 35000,
    });
    await expect(editor(page)).toHaveText("Private opening");
    await expect(page.locator("body")).toHaveAttribute(
      "data-ice-servers",
      JSON.stringify([{ urls: "stun:stun.cloudflare.com:3478" }]),
    );
  }
  await expect.poll(() => sockets.size).toBe(0);
  expect(owner).toBeDefined();
  expect(frames).toHaveLength(4);
  for (const frame of frames) {
    expect(frame).not.toMatch(/Writer|Private opening|typ relay/);
    expect(JSON.parse(frame).sdp).toMatch(/^v=0/);
  }
  expect(await copyLink(host)).toBe(link);
  await expect(button(host, "Copy link")).toBeVisible();
  await host.getByTestId("participant-count").click();
  for (const name of ["Writer Zero", "Writer 1", "Writer 2"])
    await expect(host.getByText(name, { exact: true })).toBeVisible();
  await button(host, "Close").click();
  // Once joined, fragment navigation must not tear down the WebRTC session.
  await guests[0].evaluate(() => (location.hash = ""));
  await editor(guests[0]).click();
  await guests[0].keyboard.press("Control+End");
  await guests[0].keyboard.insertText(" edited");
  await expect(editor(guests[1])).toHaveText("Private opening edited");
  for (const guest of guests) {
    await guest.getByRole("tab", { selected: false }).click();
    await expect(guest.getByTestId("live-session")).toHaveCount(0);
    await guest.close();
  }
  await expect(host.getByTestId("participant-count")).toHaveText("1 connected");
  expect(await copyLink(host)).toBe(link);
  await button(host, "Disconnect").click();
  await expect.poll(() => owner === undefined).toBe(true);
});

test("removing the invite fragment before Join dismisses the invitation", async ({ page }) => {
  await page.goto(`/#join=${room}`);
  await expect(button(page, "Join")).toBeVisible();
  await page.evaluate(() => (location.hash = ""));
  await expect(button(page, "Join")).toBeHidden();
  await expect(button(page, "Co-write")).toBeVisible();
});

test("Join uses the latest invite fragment", async ({ page }) => {
  const next = "cd".repeat(16);
  const attempts: string[] = [];
  await page.routeWebSocket("**/api/cowrite/*", async (socket) => {
    attempts.push(new URL(socket.url()).pathname);
    await socket.close();
  });
  await page.goto(`/#join=${room}`);
  await expect(button(page, "Join")).toBeVisible();
  await page.evaluate((id) => (location.hash = `join=${id}`), next);
  await button(page, "Join").click();
  await expect(page.getByText(/expired or unavailable/i)).toBeVisible();
  expect(attempts).toEqual([`/api/cowrite/${next}`]);
  await button(page, "Close").click();
  await expect(page).toHaveURL("/");
});

test("an invite starts idle and explains expiry only after confirmation", async ({ page }) => {
  let attempts = 0;
  await page.routeWebSocket(`**/api/cowrite/${room}`, async (socket) => {
    attempts++;
    await socket.close();
  });
  await page.goto(`/#join=${room}`);
  await expect(button(page, "Join")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("status")).toHaveCount(0);
  expect(attempts).toBe(0);
  await button(page, "Join").click();
  await expect(page.getByText(/expired or unavailable/i)).toBeVisible();
  expect(attempts).toBe(1);
  await button(page, "Close").click();
  await expect(page).toHaveURL("/");
});

test("switching documents revokes an unused share link", async ({ page }) => {
  let closed = false;
  await page.routeWebSocket("**/api/cowrite/new", (socket) => {
    socket.onClose(() => {
      closed = true;
    });
    socket.send(JSON.stringify({ type: "created", room }));
  });
  await gotoEditor(page, createDraft(["Opening"]));
  await page.getByTestId("mode-raw").click();
  await button(page, "Co-write").click();
  await button(page, "Create share link").click();
  await expect(button(page, "Copy link")).toBeVisible();
  await page.getByTestId("sidebar-new-file").click();
  await expect(button(page, "Copy link")).toBeHidden();
  await expect.poll(() => closed).toBe(true);
});
