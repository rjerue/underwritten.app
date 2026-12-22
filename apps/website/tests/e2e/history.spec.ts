import { expect, test, type Page } from "@playwright/test";
import { startUnderwrittenBridge } from "underwritten-bridge";
import { createDraft, gotoEditor, rawMode } from "./helpers";

test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--enable-experimental-web-platform-features"],
  },
});
async function file(page: Page, native: boolean, text?: string) {
  return page.evaluate(
    async ({ native, text }) => {
      let root = await navigator.storage.getDirectory();
      if (native) root = await root.getDirectoryHandle("Folder", { create: true });
      const handle = await root.getFileHandle("note.txt", { create: true });
      if (text !== undefined) {
        const writer = await handle.createWritable();
        await writer.write(text);
        await writer.close();
      }
      return (await handle.getFile()).text();
    },
    { native, text },
  );
}

async function open(page: Page, native: boolean) {
  await page.addInitScript(() =>
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Folder"),
    }),
  );
  await gotoEditor(page, createDraft());
  await file(page, native, "Original");
  if (native) {
    await page.getByTestId("open-settings").click();
    await page.getByTestId("settings-section-storage").click();
    await page.getByRole("button", { name: /^Native Folder/ }).click();
    await expect(page.getByTestId("native-folder-name")).toContainText("Folder");
    await page.keyboard.press("Escape");
  } else await page.reload();
  await page.getByTestId("tree-entry-note.txt").click();
  await expect(rawMode(page)).toHaveValue("Original");
}

for (const native of [false, true]) {
  test(`checkpoint survives reload: ${native ? "native" : "OPFS"}`, async ({ page }) => {
    await open(page, native);
    await rawMode(page).fill("Draft version");
    const history = page.getByTestId("workspace-history");
    await expect(history).toBeVisible({ timeout: 1500 });
    await history.click();
    await page.getByRole("button", { name: "Create checkpoint" }).click();
    const checkpoint = page.getByRole("button", { name: /^Checkpoint/ });
    await expect(checkpoint).toBeVisible();
    await page.reload();
    await history.click();
    await expect(checkpoint).toBeVisible();
  });
}
test("restore automatic snapshot preserves current draft and clear removes history", async ({
  page,
}) => {
  await open(page, false);
  await rawMode(page).fill("My work");
  const history = page.getByTestId("workspace-history");
  await history.click();
  const snapshot = page.getByRole("button", { name: /^Automatic/ }).last();
  await expect(snapshot).toBeVisible({ timeout: 1500 });
  await snapshot.click();
  await expect(page.getByTestId("version-diff")).toContainText("- My work");
  await expect(page.getByTestId("version-diff")).toContainText("+ Original");
  await page.getByRole("button", { name: "Restore as draft" }).click();
  await expect(rawMode(page)).toHaveValue("Original");
  await history.click();
  await page.getByRole("button", { name: /^Before restore/ }).click();
  await expect(page.getByTestId("version-diff")).toContainText("+ My work");
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Clear history" }).click();
  await expect(snapshot).toHaveCount(0);
});
async function enableReview(page: Page) {
  await page.getByTestId("workspace-history").click();
  const review = page.getByRole("checkbox", { name: "Review external edits" });
  await expect(review).toBeVisible({ timeout: 1500 });
  await expect(review).not.toBeChecked();
  await review.check();
  await page.keyboard.press("Escape");
}

for (const native of [false, true]) {
  test(`oversized draft requires confirmation: ${native ? "native" : "OPFS"}`, async ({ page }) => {
    await open(page, native);
    await enableReview(page);
    await file(page, native, "External");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    const review = page.getByRole("button", { name: "Review changes" });
    await expect(review).toBeVisible();
    const size = 6 * 1024 * 1024 + 1;
    await rawMode(page).fill("x".repeat(size));
    await review.click();
    const accept = page.getByRole("button", { name: "Accept" });
    const prompts: string[] = [];
    page.on("dialog", (dialog) => {
      prompts.push(dialog.message());
      return prompts.length === 1 ? dialog.dismiss() : dialog.accept();
    });
    await accept.click();
    await expect(accept).toBeEnabled();
    expect(prompts[0]).toMatch(/too large.*without a backup/i);
    expect(await rawMode(page).evaluate((el: HTMLTextAreaElement) => el.value.length)).toBe(size);
    await expect(page.getByRole("alert")).not.toBeVisible();
    await accept.click();
    await expect(rawMode(page)).toHaveValue("External");
    expect(prompts).toHaveLength(2);
  });

  test(`external review guards disk and draft: ${native ? "native" : "OPFS"}`, async ({ page }) => {
    await open(page, native);
    await enableReview(page);
    const focus = () =>
      page.evaluate(() => {
        window.dispatchEvent(new Event("focus"));
      });
    await file(page, native, "External");
    await focus();
    const review = page.getByRole("button", { name: "Review changes" });
    await review.click();
    await expect(rawMode(page)).toHaveValue("Original");
    await expect(page.getByTestId("version-diff")).toContainText("+ External");
    await expect(page.getByRole("dialog")).toContainText("Already written");
    await page.getByRole("button", { name: "Reject" }).click();
    await rawMode(page).fill("My draft");
    expect(await file(page, native)).toBe("External");
    await review.click();
    await file(page, native, "Newer");
    const accept = page.getByRole("button", { name: "Accept" });
    if (await accept.isEnabled()) await accept.click();
    await expect(page.getByRole("dialog")).toContainText("changed again");
    await expect(rawMode(page)).toHaveValue("My draft");
    await page.keyboard.press("Escape");
    await focus();
    await review.click();
    await expect(page.getByTestId("version-diff")).toContainText("+ Newer");
    await accept.click();
    await expect(rawMode(page)).toHaveValue("Newer");
    await page.getByTestId("workspace-history").click();
    await page.getByRole("button", { name: /^Before review/ }).click();
    await expect(page.getByTestId("version-diff")).toContainText("+ My draft");
  });
}
test("history write errors block review without offering a bypass", async ({ page }) => {
  await open(page, false);
  await enableReview(page);
  await file(page, false, "External");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.getByRole("button", { name: "Review changes" }).click();
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("Storage full", "QuotaExceededError");
    };
  });
  const prompts: string[] = [];
  page.on("dialog", (dialog) => {
    prompts.push(dialog.message());
    return dialog.dismiss();
  });
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByRole("alert")).toContainText("No changes applied");
  expect(prompts).toEqual([]);
  await expect(rawMode(page)).toHaveValue("Original");
  expect(await file(page, false)).toBe("External");
});

test.describe("WebMCP review", () => {
  test("a saved WebMCP edit waits for review", async ({ page }) => {
    await open(page, false);
    test.skip(
      !(await page.evaluate(
        () => typeof Reflect.get(document, "modelContext")?.getTools === "function",
      )),
      "Requires WebMCP discovery in Chromium",
    );
    await enableReview(page);
    await page.getByTestId("open-settings").click();
    await page.getByTestId("settings-section-bridge").click();
    await page.getByTestId("webmcp-toggle").click();
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      async () => {
        const api = (
          document as Document & { modelContext: { getTools: () => Promise<{ name: string }[]> } }
        ).modelContext;
        return (await api.getTools()).some((t) => t.name === "underwritten_write");
      },
      undefined,
      { timeout: 3000 },
    );
    const result = await page.evaluate(async () => {
      const api = (
        document as Document & {
          modelContext: {
            getTools: () => Promise<{ name: string }[]>;
            executeTool: (tool: unknown, args: unknown) => Promise<string>;
          };
        }
      ).modelContext;
      const tool = (await api.getTools()).find((t) => t.name === "underwritten_write");
      return JSON.parse(
        await api.executeTool(tool, {
          path: "note.txt",
          expectedContent: "Original",
          content: "Web change",
        }),
      );
    });
    expect(result).toEqual({ path: "note.txt" });
    expect(await file(page, false)).toBe("Web change");
    await expect(page.getByTestId("edit-review")).toBeVisible({ timeout: 2000 });
    await expect(rawMode(page)).toHaveValue("Original");
  });
});
test("live bridge proposals require approval and stale edits cannot replace typing", async ({
  page,
}) => {
  const bridge = await startUnderwrittenBridge({ portRange: { start: 0, end: 0 } });
  try {
    await page.addInitScript(
      (port) => localStorage.setItem("underwritten.bridgePorts", JSON.stringify([port])),
      bridge.port,
    );
    await open(page, true);
    await enableReview(page);
    await page.getByTestId("open-settings").click();
    await page.getByTestId("settings-section-bridge").click();
    await page.getByTestId("bridge-enabled-toggle").click();
    await expect(page.getByText("Connected to local bridge")).toBeVisible({ timeout: 15000 });
    await page.keyboard.press("Escape");
    await expect
      .poll(() => bridge.service.callTool("get_workspace_status", {}).catch(() => null))
      .toMatchObject({ activeFilePath: "note.txt" });
    const propose = () =>
      bridge.service.callTool("replace_current_document", { markdown: "Bridge proposal" });
    await expect(propose()).rejects.toThrow(/review/i);
    await expect(rawMode(page)).toHaveValue("Original");
    await rawMode(page).fill("New typing");
    const review = page.getByRole("button", { name: "Review changes" });
    await review.click();
    const accept = page.getByRole("button", { name: "Accept" });
    await expect(accept).toBeDisabled();
    await page.getByRole("button", { name: "Reject" }).click();
    await expect(rawMode(page)).toHaveValue("New typing");
    await expect(propose()).rejects.toThrow(/review/i);
    await review.click();
    await expect(page.getByTestId("version-diff")).toContainText("+ Bridge proposal");
    await accept.click();
    await expect(rawMode(page)).toHaveValue("Bridge proposal");
    expect(await file(page, true)).toBe("Original");
    await page.getByTestId("workspace-history").click();
    await expect(page.getByRole("button", { name: /^Before review/ })).toBeVisible({
      timeout: 800,
    });
  } finally {
    await bridge.close();
  }
});
test("same-name native folders and origin storage do not share checkpoints", async ({ page }) => {
  await open(page, true);
  const history = page.getByTestId("workspace-history");
  await history.click();
  await page.getByRole("button", { name: "Create checkpoint" }).click();
  const checkpoint = page.getByRole("button", { name: /^Checkpoint/ });
  await expect(checkpoint).toBeVisible();
  await page.keyboard.press("Escape");
  await file(page, false, "Browser");
  await page.evaluate(async () => {
    const other = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle("other", { create: true });
    const folder = await other.getDirectoryHandle("Folder", { create: true });
    const writer = await (
      await folder.getFileHandle("note.txt", { create: true })
    ).createWritable();
    await writer.write("Other");
    await writer.close();
    Object.assign(window, { showDirectoryPicker: async () => folder });
  });
  for (const [button, text] of [
    ["Choose Folder", "Other"],
    ["Origin Storage", "Browser"],
  ]) {
    await page.getByTestId("open-settings").click();
    await page.getByTestId("settings-section-storage").click();
    await page.getByRole("button", { name: new RegExp("^" + button) }).click();
    await page.keyboard.press("Escape");
    await page.getByTestId("tree-entry-note.txt").click();
    await expect(rawMode(page)).toHaveValue(text);
    await history.click();
    await expect(page.getByRole("button", { name: /^Automatic/ })).toBeVisible();
    await expect(checkpoint).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
});
test("reject allows saving a separate draft without reverting disk", async ({ page }) => {
  await open(page, false);
  await enableReview(page);
  await file(page, false, "External");
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
  });
  await page.getByRole("button", { name: "Review changes" }).click();
  await page.getByRole("button", { name: "Reject" }).click();
  const copy = page.getByRole("button", { name: "Save As" });
  await expect(copy).toBeVisible({ timeout: 1500 });
  page.once("dialog", (d) => d.accept("copy.txt"));
  await copy.click();
  await expect(page.getByTestId("tree-entry-copy.txt")).toBeVisible();
  expect(await file(page, false)).toBe("External");
  expect(
    await page.evaluate(async () =>
      (
        await (await (await navigator.storage.getDirectory()).getFileHandle("copy.txt")).getFile()
      ).text(),
    ),
  ).toBe("Original");
});
