import { expect, test } from "@playwright/test";
import { gotoEditor, rawMode } from "./helpers";

test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ["--enable-experimental-web-platform-features"],
  },
});

test("WebMCP exposes only saved browser files with guarded writes and revocable access", async ({
  page,
}) => {
  await gotoEditor(page);
  const tools = () =>
    page.evaluate(async () => {
      const api = (
        document as Document & { modelContext?: { getTools?: () => Promise<{ name: string }[]> } }
      ).modelContext;
      return (await api?.getTools?.())?.map((tool) => tool.name).sort();
    });
  test.skip((await tools()) === undefined, "Requires WebMCP discovery in Chromium");
  expect(await tools()).toEqual([]);
  const call = (name: string, args: Record<string, string> = {}) =>
    page.evaluate(
      async ({ name, args }) => {
        const api = (
          document as Document & {
            modelContext: {
              getTools: () => Promise<{ name: string }[]>;
              executeTool: (tool: unknown, args: unknown) => Promise<string>;
            };
          }
        ).modelContext;
        const tool = (await api.getTools()).find((t) => t.name === name);
        return JSON.parse(await api.executeTool(tool, args));
      },
      { name, args },
    );
  await page.getByTestId("open-settings").click();
  await page.getByTestId("settings-section-bridge").click();
  const toggle = page.getByTestId("webmcp-toggle");
  await expect(toggle).toBeEnabled({ timeout: 2000 });
  await toggle.click();
  await expect
    .poll(tools)
    .toEqual(["underwritten_list", "underwritten_read", "underwritten_write"]);
  await page.keyboard.press("Escape");
  const path = "notes/intro.txt";
  expect(await call("underwritten_write", { path, content: "First" })).toEqual({ path });
  await expect(page.getByTestId(`tree-entry-${path}`)).toBeVisible();
  expect(await call("underwritten_list", { path: "notes" })).toMatchObject({
    entries: [{ path, kind: "file" }],
  });
  expect(await call("underwritten_read", { path })).toEqual({ path, content: "First" });
  expect(await call("underwritten_write", { path, content: "Bad" })).toHaveProperty("error");
  expect(
    await call("underwritten_write", { path, content: "Bad", expectedContent: "Wrong" }),
  ).toHaveProperty("error");
  expect(await call("underwritten_write", { path: "../escape", content: "Bad" })).toHaveProperty(
    "error",
  );
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByTestId(`tree-entry-${path}`).click();
  await expect(rawMode(page)).toHaveValue("First");
  expect(
    await call("underwritten_write", { path, content: "Next", expectedContent: "First" }),
  ).toEqual({ path });
  await expect(rawMode(page)).toHaveValue("Next");
  await rawMode(page).fill("Local draft");
  expect(
    await call("underwritten_write", { path, content: "Bad", expectedContent: "Next" }),
  ).toHaveProperty("error");
  await expect(rawMode(page)).toHaveValue("Local draft");
  await page.getByTestId("open-settings").click();
  if (!(await toggle.isVisible())) await page.getByTestId("settings-section-bridge").click();
  await toggle.click();
  await expect.poll(tools).toEqual([]);
  await toggle.click();
  await expect.poll(tools).toHaveLength(3);
  await page.evaluate(
    () =>
      Object.assign(window, {
        showDirectoryPicker: async () => navigator.storage.getDirectory(),
      }) && true,
  );
  await page.getByTestId("settings-section-storage").click();
  await page.getByRole("button", { name: /^Native Folder/ }).click();
  await expect.poll(tools).toEqual([]);
  await expect(toggle).toBeDisabled();
});
