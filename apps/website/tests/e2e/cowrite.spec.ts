import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, rawMode, editor, createTable } from "./helpers";
import { connect } from "./share-link";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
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
  await connect(host, guest);
  await expect(guest.getByTestId("body-cell-1-2")).toHaveValue("Writer");
  await guest.getByTestId("body-cell-1-2").fill("Editor");
  await expect(host.getByTestId("body-cell-1-2")).toHaveValue("Editor");
  await button(host, "Disconnect").click();
  for (const peer of [host, guest]) {
    await expect(peer.getByTestId("header-cell-2")).toHaveValue("Role");
    await expect(peer.getByTestId("body-cell-1-1")).toHaveValue("Ada");
    await expect(peer.getByTestId("body-cell-1-2")).toHaveValue("Editor");
  }
  await host.getByTestId("mode-raw").click();
  await expect(rawMode(host)).toHaveValue(source.replace("Writer", "Editor"));
  await guest.close();
});

async function expectManuscript(page: Page, expected: string) {
  await expect
    .poll(
      () => rawMode(page).evaluate((el: HTMLTextAreaElement, text) => el.value === text, expected),
      {
        timeout: 15000,
      },
    )
    .toBe(true);
}

test("large Unicode manuscripts and pastes sync without truncation", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  test.setTimeout(90000);
  const initial = "x".repeat(4095) + "📚" + "The quick brown fox. ".repeat(12000).trimEnd();
  await Promise.all([gotoEditor(host, createDraft([initial])), gotoEditor(guest)]);
  await connect(host, guest);
  await Promise.all([host, guest].map((p) => p.getByTestId("mode-raw").click()));
  await expectManuscript(guest, initial);
  const paste = "🌙你好!".repeat(60000);
  await guest.context().grantPermissions(["clipboard-write"]);
  await guest.bringToFront();
  await rawMode(guest).focus();
  await guest.keyboard.press("Control+End");
  await guest.evaluate((text) => navigator.clipboard.writeText(text), paste);
  await guest.keyboard.press("Control+v");
  await expectManuscript(host, initial + paste);
  await rawMode(host).focus();
  await host.keyboard.press("Control+End");
  await host.keyboard.insertText("!");
  await expectManuscript(guest, initial + paste + "!");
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
  await Promise.all(
    pages.map(async (page, i) => {
      await editor(page).click();
      await page.keyboard.press("Control+End");
      await page.keyboard.insertText(i === 0 ? " A" : " B");
    }),
  );
  await Promise.all(
    pages.map((page) => page.evaluate(() => window.dispatchEvent(new Event("release")))),
  );
  for (const page of pages) await expect(editor(page)).toHaveText("Opening A B");
  await guest.keyboard.press("Control+Home");
  await guest.keyboard.insertText("New ");
  await expect(editor(host)).toHaveText("New Opening A B");
  await guest.close();
});

test("oversized peer edits leave the last good draft and remove the offending peer", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await Promise.all([gotoEditor(host, createDraft(["Opening"])), gotoEditor(guest)]);
  await connect(host, guest);
  await expect(editor(guest)).toHaveText("Opening");
  await guest.evaluate(() => {
    const send = Reflect.get(RTCDataChannel.prototype, "send");
    RTCDataChannel.prototype.send = function (this: RTCDataChannel) {
      Reflect.apply(send, this, [JSON.stringify({ from: 0, to: 0, insert: "x".repeat(10001) })]);
    };
  });
  await editor(guest).click();
  await guest.keyboard.insertText("Untrusted");
  await expect(host.getByText(/invalid or oversized/i)).toBeVisible();
  await expect(host.getByTestId("participant-count")).toHaveText("1 connected");
  await expect(editor(host)).toHaveText("Opening");
  await guest.close();
});
