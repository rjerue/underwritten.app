import { gzipSync } from "node:zlib";
import { test, expect } from "@playwright/test";
import { createDraft, gotoEditor, rawMode } from "./helpers";

test.use({ launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } });
const text = "# Café 🌐\n\n![pixel](https://tracker.invalid/x)\n\n```plantuml\nA -> B\n```\n";
const hash = "#import=v1." + gzipSync(text).toString("base64url");

for (const native of [false, true]) {
  test(`imports an inert unsaved tab in ${native ? "native" : "OPFS"}`, async ({ page }) => {
    await page.addInitScript(() =>
      Object.assign(window, {
        showDirectoryPicker: async () =>
          (await navigator.storage.getDirectory()).getDirectoryHandle("Folder", { create: true }),
      }),
    );
    await gotoEditor(page, createDraft(["private draft"]));
    if (native) {
      await page.getByTestId("open-settings").click();
      await page.getByTestId("settings-section-storage").click();
      await page.getByRole("button", { name: /^Native Folder/ }).click();
      await expect(page.getByTestId("native-folder-name")).toContainText("Folder");
      await page.keyboard.press("Escape");
    }
    const requests: string[] = [];
    await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, (route) => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.evaluate((fragment) => {
      location.hash = fragment;
    }, hash);
    await expect(rawMode(page)).toHaveValue(text);
    await expect(page.getByRole("tab")).toHaveCount(2);
    await expect(page.getByRole("tab", { selected: true })).toHaveAttribute("data-dirty", "true");
    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await expect(rawMode(page)).toHaveValue(text);
    await page.getByRole("tab").first().click();
    await expect(page.getByTestId("editor-surface")).toContainText("private draft");
    await page.getByRole("tab").last().click();
    await expect(rawMode(page)).toHaveValue(text);
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.getByTestId("mode-read").click();
    await expect(rawMode(page)).toHaveValue(text);
    expect(requests).toEqual([]);
    expect(
      await page.evaluate(async (native) => {
        const root = await navigator.storage.getDirectory();
        const folder = native ? await root.getDirectoryHandle("Folder") : root;
        const files = [];
        for await (const name of (
          folder as FileSystemDirectoryHandle & { keys(): AsyncIterable<string> }
        ).keys())
          files.push(name);
        return files;
      }, native),
    ).toEqual([]);

    const file = (name: string, seed?: string) =>
      page.evaluate(
        async ({ native, name, seed }) => {
          const root = await navigator.storage.getDirectory();
          const folder = native ? await root.getDirectoryHandle("Folder") : root;
          const handle = await folder.getFileHandle(name, { create: seed !== undefined });
          if (seed !== undefined) {
            const writer = await handle.createWritable();
            await writer.write(seed);
            await writer.close();
          }
          return (await handle.getFile()).text();
        },
        { native, name, seed },
      );
    await file("existing.md", "original");
    const save = async (name: string) => {
      page.once("dialog", (dialog) => dialog.accept(name));
      await page.getByRole("button", { name: "Save file", exact: true }).click();
    };
    await save("existing.md");
    await expect(page.getByText(/already exists/).first()).toBeVisible();
    expect(await file("existing.md")).toBe("original");
    await save("fresh.md");
    await expect(page.getByRole("tab", { name: "fresh.md" })).toBeVisible();
    expect(await file("fresh.md")).toBe(text);
    expect(requests).toEqual([]);
  });
}

test("import preferences persist without replacing shared file metadata", async ({ page }) => {
  await gotoEditor(page, createDraft(["private draft"]));
  page.once("dialog", (dialog) => dialog.accept("private.md"));
  await page.getByTestId("sidebar-save").click({ button: "right" });
  await expect(page.getByRole("tab", { name: "private.md" })).toBeVisible();
  const workspace = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("underwritten.markdown-editor.workspace")!),
    );
  const before = await workspace();
  expect(before).toMatchObject({
    currentFileName: "private.md",
    lastSavedFingerprint: expect.any(String),
    autosaveEnabled: false,
  });
  await page.evaluate((fragment) => {
    location.hash = fragment;
  }, hash);
  await expect(rawMode(page)).toHaveValue(text);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-section-storage").click();
  await page.getByTestId("autosave-toggle").click();
  await page.reload();
  await expect(rawMode(page)).toHaveValue(text);
  expect(await workspace()).toEqual({ ...before, autosaveEnabled: true });
});

test("storage change in another browser tab detaches parked edits on reload", async ({
  page,
  context,
}) => {
  await gotoEditor(page, createDraft(["private draft"]));
  page.once("dialog", (dialog) => dialog.accept("private.md"));
  await page.getByTestId("sidebar-save").click({ button: "right" });
  await expect(page.getByRole("tab", { name: "private.md" })).toBeVisible();
  await page.getByTestId("editor-surface").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" edited");
  await page.evaluate((fragment) => {
    location.hash = fragment;
  }, hash);
  await expect(rawMode(page)).toHaveValue(text);

  const other = await context.newPage();
  await other.addInitScript(() =>
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Folder", { create: true }),
    }),
  );
  await other.goto("/");
  await other.getByTestId("open-settings").click();
  await other.getByTestId("settings-section-storage").click();
  await other.getByRole("button", { name: /^Native Folder/ }).click();
  await expect(other.getByTestId("native-folder-name")).toContainText("Folder");
  await other.close();
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-section-storage").click();
  await page.getByTestId("autosave-toggle").click();

  await page.reload();
  await expect(rawMode(page)).toHaveValue(text);
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByRole("tab").first().click();
  await expect(page.getByTestId("editor-surface")).toContainText("private draft edited");
  await expect(page.getByRole("tab", { selected: true })).toHaveAttribute("data-dirty", "true");
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("underwritten.markdown-editor.workspace")!),
    ),
  ).toMatchObject({
    storageMode: "native-folder",
    currentFileName: null,
    lastSavedFingerprint: null,
  });
});

test("changing storage during import preserves parked edits on reload", async ({ page }) => {
  await page.addInitScript(() =>
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("Folder", { create: true }),
    }),
  );
  await gotoEditor(page, createDraft(["private draft"]));
  await page.getByTestId("editor-surface").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText(" edited");
  await page.evaluate((fragment) => {
    location.hash = fragment;
  }, hash);
  await expect(rawMode(page)).toHaveValue(text);
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-section-storage").click();
  await page.getByRole("button", { name: /^Native Folder/ }).click();
  await expect(page.getByTestId("native-folder-name")).toContainText("Folder");
  await page.reload();
  await expect(rawMode(page)).toHaveValue(text);
  await expect(page.getByRole("tab")).toHaveCount(2);
  await page.getByRole("tab").first().click();
  await expect(page.getByTestId("editor-surface")).toContainText("private draft edited");
});

test("literal table placeholders survive import reloads unchanged", async ({ page }) => {
  const source = "[TABLE:table-1]";
  await page.goto("/#import=v1." + gzipSync(source).toString("base64url"));
  await expect(rawMode(page)).toHaveValue(source);
  await page.reload();
  await expect(rawMode(page)).toHaveValue(source);
});

test("trusting the preview does not overwrite the private draft", async ({ page }) => {
  await gotoEditor(page, createDraft(["private draft"]));
  const source = "# New draft";
  await page.evaluate(
    (fragment) => {
      location.hash = fragment;
    },
    "#import=v1." + gzipSync(source).toString("base64url"),
  );
  await expect(rawMode(page)).toHaveValue(source);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId("mode-write").click();
  await expect(page.getByTestId("editor-surface")).toContainText("New draft");
  expect(
    await page.evaluate(() => localStorage.getItem("underwritten.markdown-editor.draft")),
  ).toContain("private draft");
});

test("initial import and malformed follow-up preserve path, query and tabs", async ({ page }) => {
  await page.goto("/?test=1" + hash);
  await expect(rawMode(page)).toHaveValue(text);
  await page.evaluate(() => {
    location.hash = "#import=v2.bad";
  });
  await expect(page.getByRole("alert")).toContainText("Could not import");
  await expect(page).toHaveURL(/\/\?test=1$/);
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expect(rawMode(page)).toHaveValue(text);
});
