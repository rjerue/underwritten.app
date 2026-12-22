import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, rawMode, editor, createTable } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const pad = (page: Page) => page.getByLabel("Shared Markdown");

async function prepareConnection(host: Page, guest: Page) {
  for (const page of [host, guest]) {
    await expect(page.getByTestId("workspace-collaborate")).toBeVisible();
    await page.getByTestId("workspace-collaborate").click();
    await page.getByText("Manual connection", { exact: true }).click();
  }
  await button(host, "Create invite").click();
  const invite = await host.getByLabel("Your invite").inputValue();
  expect(invite).not.toContain("Opening");
  await guest.getByLabel("Paste invite").fill(invite);
  await button(guest, "Create answer").click();
  const answer = await guest.getByLabel("Your answer").inputValue();
  await host.getByLabel("Paste answer").fill(answer);
}

test("scratchpad host sends nothing if the document changes after inviting", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await Promise.all([gotoEditor(host, createDraft(["Opening"])), gotoEditor(guest)]);
  await host.getByTestId("mode-raw").click();
  await prepareConnection(host, guest);
  // Simulate a content-only change behind the modal, without switching documents.
  await rawMode(host).evaluate((el: HTMLTextAreaElement) => {
    el.setRangeText("Private", 0, el.value.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(host.getByText(/The original document changed/)).toBeVisible();
  await host.evaluate(() => {
    const send = Reflect.get(RTCDataChannel.prototype, "send");
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: string) {
      document.body.dataset.sent = "yes";
      Reflect.apply(send, this, [data]);
    } as typeof send;
  });
  await button(host, "Connect").click();
  await expect(host.getByRole("status")).toHaveText(/^(Connected|Disconnected)$/);
  await expect(host.locator("body")).not.toHaveAttribute("data-sent", "yes");
  await expect(host.getByRole("status")).toHaveText("Disconnected");
  await expect(pad(guest)).toHaveCount(0);
  await guest.close();
});

async function connect(host: Page, guest: Page, expected = "Opening") {
  await prepareConnection(host, guest);
  await button(host, "Connect").click();
  await expect
    .poll(
      () => pad(guest).evaluate((el: HTMLTextAreaElement, text) => el.value === text, expected),
      { timeout: 15000 },
    )
    .toBe(true);
}

test("browser draft and native file share only a scratchpad until explicit apply", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await guest.addInitScript(() =>
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Fixture"),
    }),
  );
  await Promise.all([gotoEditor(host, createDraft(["Opening"])), gotoEditor(guest)]);
  await guest.evaluate(async () => {
    const directory = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("Fixture", { create: true });
    const stream = await (
      await directory.getFileHandle("private.txt", { create: true })
    ).createWritable();
    await stream.write("Private");
    await stream.close();
  });
  await guest.getByTestId("open-settings").click();
  await guest.getByTestId("settings-section-storage").click();
  await guest.getByRole("button", { name: /^Native Folder/ }).click();
  await expect(guest.getByTestId("native-folder-name")).toContainText("Fixture");
  await guest.keyboard.press("Escape");
  await guest.getByTestId("tree-entry-private.txt").click();
  await expect(rawMode(guest)).toHaveValue("Private");
  await connect(host, guest);
  await pad(host).fill("Opening line");
  await expect(pad(guest)).toHaveValue("Opening line");
  await pad(guest).fill("Opening line!");
  await expect(pad(host)).toHaveValue("Opening line!");
  await expect(rawMode(guest)).toHaveValue("Private");
  await button(host, "Disconnect").click();
  await expect(guest.getByText("Disconnected", { exact: true })).toBeVisible();
  await expect(host.getByTestId("editor-surface")).toHaveText("Opening");
  // Escape must not silently discard the only copy of a disconnected draft.
  host.once("dialog", (dialog) => dialog.dismiss());
  await host.keyboard.press("Escape");
  await expect(pad(host)).toBeVisible({ timeout: 1500 });
  await button(host, "Apply to editor").click();
  await expect(host.getByTestId("editor-surface")).toHaveText("Opening line!");
  await guest.evaluate(async () => {
    const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("Fixture");
    const stream = await (await directory.getFileHandle("private.txt")).createWritable();
    await stream.write("External");
    await stream.close();
    window.dispatchEvent(new Event("focus"));
  });
  await expect(rawMode(guest)).toHaveValue("External");
  await expect(button(guest, "Apply to editor")).toBeDisabled();
  await guest.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await button(guest, "Copy Markdown").click();
  await expect
    .poll(() => guest.evaluate(() => navigator.clipboard.readText()))
    .toBe("Opening line!");
  const download = guest.waitForEvent("download");
  await button(guest, "Download Markdown").click();
  expect((await download).suggestedFilename()).toBe("scratchpad.md");
  await guest.close();
});

test("co-writing round-trips a visual table through both peers", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await Promise.all([gotoEditor(host, createDraft([""])), gotoEditor(guest, createDraft([""]))]);
  await editor(host).click();
  await createTable(host, "3x2");
  await host.getByTestId("header-cell-1").fill("Name");
  await host.getByTestId("header-cell-2").fill("Role");
  await host.getByTestId("body-cell-1-1").fill("Ada");
  await host.getByTestId("body-cell-1-2").fill("Writer");
  await host.getByTestId("mode-raw").click();
  const source = await rawMode(host).inputValue();
  expect(source).toContain("| Ada | Writer |");
  await host.getByTestId("mode-write").click();
  await connect(host, guest, source);
  const updated = source.replace("Writer", "Editor");
  await pad(guest).fill(updated);
  await expect(pad(host)).toHaveValue(updated);
  await button(host, "Disconnect").click();
  for (const peer of [host, guest]) {
    await button(peer, "Apply to editor").click();
    await expect(peer.getByTestId("header-cell-2")).toHaveValue("Role");
    await expect(peer.getByTestId("body-cell-1-1")).toHaveValue("Ada");
    await expect(peer.getByTestId("body-cell-1-2")).toHaveValue("Editor");
  }
  await guest.close();
});

test("large Unicode manuscripts and pastes sync without truncation", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  test.setTimeout(90000);
  const initial = "x".repeat(4095) + "📚" + "The quick brown fox. ".repeat(12000);
  await Promise.all([gotoEditor(host, createDraft([initial])), gotoEditor(guest)]);
  await host.getByTestId("workspace-collaborate").click();
  await host.getByText("Manual connection", { exact: true }).click();
  await expect(button(host, "Create invite")).toBeEnabled({ timeout: 2000 });
  await button(host, "Close").click();
  await connect(host, guest, initial);
  const updated = initial + "\n" + "🌙你好!".repeat(60000);
  await pad(guest).fill(updated);
  await expect
    .poll(() => pad(host).evaluate((el: HTMLTextAreaElement, text) => el.value === text, updated), {
      timeout: 15000,
    })
    .toBe(true);
  await pad(host).fill(updated + "!");
  await expect
    .poll(
      () =>
        pad(guest).evaluate((el: HTMLTextAreaElement, text) => el.value === text, updated + "!"),
      { timeout: 15000 },
    )
    .toBe(true);
  await guest.close();
});

test("concurrent inserts both survive delayed delivery", async ({ page: host, browser }) => {
  const guest = await browser.newPage();
  await Promise.all([gotoEditor(host, createDraft(["Opening"])), gotoEditor(guest)]);
  await connect(host, guest);
  const pages = [host, guest];
  await Promise.all(
    pages.map((page) =>
      page.evaluate(() => {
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
      }),
    ),
  );
  await pad(host).fill("Opening A");
  await pad(guest).fill("Opening B");
  await Promise.all(
    pages.map((page) => page.evaluate(() => window.dispatchEvent(new Event("release")))),
  );
  for (const page of pages) await expect(pad(page)).toHaveValue("Opening A B");
  await pad(guest).fill("New Opening A B");
  await expect(pad(host)).toHaveValue("New Opening A B");
  await guest.close();
});

test("STUN is session-only, configurable and never accepts TURN", async ({ page }) => {
  await page.addInitScript(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config);
        document.body.dataset.urls = JSON.stringify(
          this.getConfiguration().iceServers?.map((s) => s.urls),
        );
      }
    };
  });
  await gotoEditor(page, createDraft(["Opening"]));
  const open = page.getByTestId("workspace-collaborate");
  await open.click();
  await page.getByText("Manual connection", { exact: true }).click();
  const toggle = page.getByRole("checkbox", { name: /Use STUN/ });
  await expect(toggle).not.toBeChecked();
  await toggle.check({ timeout: 2000 });
  const server = page.getByLabel("STUN server");
  await expect(server).toHaveValue("stun:stun.cloudflare.com:3478");
  const invite = button(page, "Create invite");
  for (const invalid of [
    "turn:example.org:3478",
    "turns:example.org",
    "stun:example.org:65536",
    "stun:example.org,turn:example.org",
    "stun:user@example.org",
  ]) {
    await server.fill(invalid);
    await expect(invite).toBeDisabled();
  }
  await server.fill("stun:127.0.0.1:3478");
  await invite.click();
  await expect(page.locator("body")).toHaveAttribute(
    "data-urls",
    JSON.stringify([["stun:127.0.0.1:3478"]]),
  );
  await button(page, "Close").click();
  await open.click();
  await page.getByText("Manual connection", { exact: true }).click();
  await expect(toggle).not.toBeChecked();
  await page.getByLabel("Paste invite").fill(
    JSON.stringify({
      type: "offer",
      sdp: "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=candidate:1 1 UDP 1 192.0.2.1 5555 typ relay\r\n",
    }),
  );
  await button(page, "Create answer").click();
  await expect(page.getByRole("status")).toContainText("relay");
  await expect(page.locator("body")).toHaveAttribute(
    "data-urls",
    JSON.stringify([["stun:127.0.0.1:3478"]]),
  );
});

test("invalid signaling never starts RTC; oversized peer edits leave the last good draft", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await guest.addInitScript(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config);
        document.body.dataset.rtc = JSON.stringify(config?.iceServers);
      }
    };
  });
  await Promise.all([gotoEditor(host, createDraft(["Opening"])), gotoEditor(guest)]);
  await guest.getByTestId("workspace-collaborate").click();
  await guest.getByText("Manual connection", { exact: true }).click();
  await guest.getByLabel("Paste invite").fill("not an invite");
  await button(guest, "Create answer").click();
  await expect(guest.getByText(/Could not connect/)).toBeVisible();
  expect(await guest.locator("body").getAttribute("data-rtc")).toBeNull();
  await button(guest, "Close").click();
  await connect(host, guest);
  await expect(guest.locator("body")).toHaveAttribute("data-rtc", "[]");
  await guest.evaluate(() => {
    const send = Reflect.get(RTCDataChannel.prototype, "send");
    RTCDataChannel.prototype.send = function (this: RTCDataChannel) {
      Reflect.apply(send, this, [JSON.stringify({ from: 0, to: 0, insert: "x".repeat(10001) })]);
    };
  });
  await pad(guest).fill("Untrusted");
  await expect(host.getByText(/invalid or oversized/i)).toBeVisible();
  await expect(pad(host)).toHaveValue("Opening");
  await expect(pad(host)).not.toBeEditable();
  await guest.close();
});
