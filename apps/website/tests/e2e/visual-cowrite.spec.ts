import { test, expect, type Page } from "@playwright/test";
import { gotoEditor, createDraft, editor } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function connect(host: Page, guest: Page) {
  for (const page of [host, guest]) {
    await page.getByTestId("workspace-collaborate").click();
    await page.getByText("Manual connection", { exact: true }).click();
  }
  const live = host.getByRole("checkbox", { name: "Live visual editing" });
  await expect(live).toBeVisible();
  await expect(live).not.toBeChecked();
  await live.check();
  await button(host, "Create invite").click();
  await guest.getByLabel("Paste invite").fill(await host.getByLabel("Your invite").inputValue());
  await button(guest, "Create answer").click();
  await host.getByLabel("Paste answer").fill(await guest.getByLabel("Your answer").inputValue());
  await button(host, "Connect").click();
  for (const page of [host, guest]) {
    await expect(page.getByTestId("live-session")).toBeVisible({ timeout: 15000 });
    await expect(page.getByLabel("Shared Markdown")).toBeHidden();
  }
}

for (const native of [false, true])
  test(`live guest edits save only to the shared ${native ? "native" : "OPFS"} document`, async ({
    page: host,
    browser,
  }) => {
    const guest = await browser.newPage();
    await host.addInitScript(
      () =>
        Object.assign(window, {
          showDirectoryPicker: async () =>
            (await navigator.storage.getDirectory()).getDirectoryHandle("Workspace"),
        }) && true,
    );
    await Promise.all([gotoEditor(host), gotoEditor(guest)]);
    await host.evaluate(async (native) => {
      const root = await navigator.storage.getDirectory();
      const folder = native ? await root.getDirectoryHandle("Workspace", { create: true }) : root;
      const stream = await (
        await folder.getFileHandle("shared.md", { create: true })
      ).createWritable();
      await stream.write("Opening");
      await stream.close();
    }, native);
    await host.getByTestId("open-settings").click();
    await host.getByTestId("settings-section-storage").click();
    const toggle = host.getByTestId("autosave-toggle");
    if ((await toggle.getAttribute("aria-checked")) !== "true") await toggle.click();
    if (native) {
      await host.getByRole("button", { name: /^Native Folder/ }).click();
      await expect(host.getByTestId("native-folder-name")).toContainText("Workspace");
    }
    await host.keyboard.press("Escape");
    await button(host, "Refresh files").click();
    await host.getByTestId("tree-entry-shared.md").click();
    await expect(editor(host)).toHaveText("Opening");
    await connect(host, guest);
    await editor(guest).click();
    await guest.keyboard.press("End");
    await guest.keyboard.insertText(" together");
    await expect(editor(host)).toHaveText("Opening together");
    await expect
      .poll(() =>
        host.evaluate(async (native) => {
          const root = await navigator.storage.getDirectory();
          const folder = native ? await root.getDirectoryHandle("Workspace") : root;
          return (await (await folder.getFileHandle("shared.md")).getFile()).text();
        }, native),
      )
      .toContain("Opening together");
    await expect(host.getByTestId("live-session")).toBeVisible();
    await guest.close();
  });

test("visual peers keep their caret and disconnect before sharing another tab", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await Promise.all([
    gotoEditor(host, createDraft(["Opening"])),
    gotoEditor(guest, createDraft(["Secret"], { title: "Private" })),
  ]);
  await connect(host, guest);
  await expect(guest.getByRole("tab")).toHaveCount(2);
  await expect(host.getByRole("tab")).toHaveCount(1);
  await expect(editor(guest)).toHaveText("Opening");
  await editor(guest).click();
  await guest.keyboard.press("End");
  await editor(host).click();
  await host.keyboard.press("Home");
  await host.keyboard.insertText("First ");
  await expect(editor(guest)).toHaveText("First Opening");
  await expect(editor(guest)).toBeFocused();
  await guest.keyboard.insertText("!");
  await expect(editor(host)).toHaveText("First Opening!");
  await guest.getByRole("tab", { name: /Private/ }).click();
  await expect(editor(guest)).toHaveText("Secret");
  for (const page of [host, guest]) await expect(button(page, "Disconnect")).toBeHidden();
  await expect(editor(host)).toHaveText("First Opening!");
  await guest.getByRole("tab").last().click();
  await expect(editor(guest)).toHaveText("First Opening!");
  await guest.close();
});
test("mounted tables receive edits in both directions without losing the active cell", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  const draft = createDraft(["[TABLE:table-local]", ""], {
    tables: [
      {
        id: "table-local",
        position: 0,
        data: [
          ["Name", "Role"],
          ["Ada", "Writer"],
        ],
      },
    ],
  });
  await Promise.all([gotoEditor(host, draft), gotoEditor(guest, createDraft())]);
  await connect(host, guest);
  const name = (page: Page) => page.getByTestId("body-cell-1-1");
  const role = (page: Page) => page.getByTestId("body-cell-1-2");
  await expect(name(guest)).toHaveValue("Ada");
  await role(host).focus();
  await name(guest).fill("Grace");
  await expect(name(host)).toHaveValue("Grace");
  await expect(role(host)).toBeFocused();
  await role(host).fill("Editor");
  await expect(role(guest)).toHaveValue("Editor");
  await expect(name(guest)).toBeFocused();
  await name(guest).fill("Grace ");
  await expect(name(host)).toHaveValue("Grace ");
  await button(guest, "Disconnect").click();
  await guest.close();
});
test("mounted code blocks retain the local selection through a peer edit", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  const draft = createDraft(["[CODEBLOCK:code-block-local]", ""], {
    codeBlocks: [{ id: "code-block-local", position: 0, language: "js", code: "one two" }],
  });
  await Promise.all([gotoEditor(host, draft), gotoEditor(guest, createDraft())]);
  await connect(host, guest);
  const code = (page: Page) => page.getByTestId("code-block-input");
  await expect(code(guest)).toHaveValue("one two");
  await code(host).focus();
  await code(host).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 7));
  await code(guest).fill("zero one two");
  await expect(code(host)).toHaveValue("zero one two");
  await expect(code(host)).toBeFocused();
  await host.keyboard.insertText("three");
  await expect(code(guest)).toHaveValue("zero one three");
  await guest.close();
});
test("opening a stored file ends live sharing before the new content arrives", async ({
  page: host,
  browser,
}) => {
  const guest = await browser.newPage();
  await Promise.all([gotoEditor(host, createDraft(["Shared"])), gotoEditor(guest, createDraft())]);
  await host.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const writer = await (
      await root.getFileHandle("private.md", { create: true })
    ).createWritable();
    await writer.write("Private notes");
    await writer.close();
  });
  await connect(host, guest);
  await expect(editor(guest)).toHaveText("Shared");
  await host.keyboard.press("Meta+p");
  const files = host.getByRole("combobox", { name: "Quick Open" });
  await files.fill("private.md");
  await expect(host.getByRole("option", { name: "private.md" })).toBeVisible();
  await files.press("Enter");
  await expect(editor(host)).toHaveText("Private notes");
  for (const page of [host, guest]) await expect(page.getByTestId("live-session")).toHaveCount(0);
  await expect(editor(guest)).toHaveText("Shared");
  await guest.close();
});
