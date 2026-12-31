import { expect, type Page } from "@playwright/test";

export async function createShareLink(host: Page, name?: string) {
  await host.getByTestId("workspace-collaborate").click();
  if (name) await host.getByLabel("Display name").fill(name);
  await host.getByRole("button", { name: "Create share link" }).click();
  await host.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await host.bringToFront();
  await host.getByRole("button", { name: "Copy link" }).click();
  await expect(host.getByTitle("Link copied")).toBeVisible();
  const link = await host.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/#join=[a-f0-9]{32}$/);
  return link;
}

export async function joinShareLink(guest: Page, link: string, name?: string) {
  // Follow the copied fragment without reloading the guest's open drafts.
  await guest.evaluate((url) => (location.hash = new URL(url).hash), link);
  if (name) await guest.getByLabel("Display name").fill(name);
  await guest.getByRole("button", { name: "Join", exact: true }).click();
  await expect(guest.getByTestId("live-session")).toBeVisible({ timeout: 20000 });
}

export async function connect(host: Page, guest: Page) {
  await joinShareLink(guest, await createShareLink(host));
  await expect(host.getByTestId("participant-count")).toHaveText("2 connected");
}
