import { readFile } from "node:fs/promises";

import { type Agent, connectAgent, ensureProfile, firstPass, NORTHWIND } from "./agent";
import { eraseAll, fillProfile } from "./helpers";
import { expect, type Page, test } from "./test";

/**
 * Restoring from an export in Settings › Data. Every test starts from the state it needs, because
 * the projects share one database.
 */

/** A profile and an application the agent wrote, all of it waiting for review. */
async function agentWork(page: Page, baseURL: string) {
  await eraseAll(page);
  const agent = await connectAgent(baseURL);
  await ensureProfile(agent);
  const id = await firstPass(agent, NORTHWIND);
  return { agent, id };
}

/** What the commands say the data is. */
const answers = async (agent: Agent, id: string) => ({
  profile: await agent.call("profile get"),
  list: await agent.call("application list"),
  application: await agent.call("application get", { id }),
});

/** Saves an export through Settings › Data, and returns where. */
async function exportTo(page: Page, path: string) {
  await page.goto("/settings/data");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  // CI connects to a remote browser, where a download has no path().
  await (await download).saveAs(path);
  return path;
}

const contents = async (path: string) => {
  const { exportedAt: _, ...data } = JSON.parse(await readFile(path, "utf8"));
  return data;
};

const restoreDialog = (page: Page) => page.getByRole("dialog", { name: "Restore this export?" });
const undoDialog = (page: Page) => page.getByRole("dialog", { name: "Undo the last restore?" });
const picker = (page: Page) => page.getByLabel("Export file");

/** Picks `file` with the Restore button, the way a person would. */
async function pick(page: Page, file: string) {
  await page.goto("/settings/data");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Restore…" }).click();
  await (await chooser).setFiles(file);
}

/** Presses `button` in `dialog` and waits for the page it loads afresh. */
async function confirm(page: Page, dialog: ReturnType<typeof restoreDialog>, button: string) {
  const loaded = page.waitForEvent("load");
  await dialog.getByRole("button", { name: button }).click();
  await loaded;
  await expect(page.getByRole("button", { name: "Restore…" })).toBeVisible();
}

test("export, erase, restore gives back the same data, with the agent's changes still waiting", async ({
  page,
  baseURL,
}, testInfo) => {
  const { agent, id } = await agentWork(page, baseURL as string);
  const before = await answers(agent, id);
  const file = await exportTo(page, testInfo.outputPath("export.json"));
  await eraseAll(page);

  await pick(page, file);
  const dialog = restoreDialog(page);
  await expect(dialog.getByRole("definition")).toHaveText([
    "Maya Fernandes",
    /^\d+$/,
    "1",
    /^\d+ changes$/,
    /\d{4}/,
  ]);
  // Nothing is replaced until the person says so.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await agent.call("application list")).toMatchObject({ applications: [] });

  await pick(page, file);
  await confirm(page, restoreDialog(page), "Restore");
  // Restored into an empty Tailory, so there is nothing to go back to.
  await expect(page.getByText("Undo the last restore")).toHaveCount(0);

  expect(await answers(agent, id)).toEqual(before);
  const after = await exportTo(page, testInfo.outputPath("again.json"));
  expect(await contents(after)).toEqual(await contents(file));
  for (const path of ["/profile", `/applications/${id}`]) {
    await page.goto(path);
    await expect(page.getByRole("group", { name: "Changes to review" })).toBeVisible();
  }
});

test("a restore can be undone, with what was waiting still waiting", async ({
  page,
  baseURL,
}, testInfo) => {
  const { agent, id } = await agentWork(page, baseURL as string);
  const before = await answers(agent, id);
  await eraseAll(page);
  await fillProfile(page, "Someone Else");
  const other = await exportTo(page, testInfo.outputPath("other.json"));
  await eraseAll(page);
  await ensureProfile(agent);
  const mine = await firstPass(agent, NORTHWIND);
  const kept = await answers(agent, mine);
  expect(kept.application.pendingChanges).toBe(before.application.pendingChanges);

  await pick(page, other);
  await confirm(page, restoreDialog(page), "Restore");
  expect(await agent.call("application list")).toMatchObject({ applications: [] });

  await page.getByRole("button", { name: "Undo…" }).click();
  await expect(undoDialog(page).getByRole("definition").first()).toHaveText("Maya Fernandes");
  await confirm(page, undoDialog(page), "Undo restore");
  expect(await answers(agent, mine)).toEqual(kept);
  await page.goto(`/applications/${mine}`);
  await expect(page.getByRole("group", { name: "Changes to review" })).toBeVisible();
});

test("a damaged, newer or other file is refused and changes nothing", async ({
  page,
  baseURL,
}, testInfo) => {
  await agentWork(page, baseURL as string);
  const file = await exportTo(page, testInfo.outputPath("export.json"));
  const text = await readFile(file, "utf8");
  const refused = [
    [text.slice(0, text.length / 2), "This export is damaged and can’t be restored."],
    [
      text.replace('"version": 2', '"version": 3'),
      "This export is from a newer Tailory, so update Tailory to restore it.",
    ],
    [JSON.stringify({ basics: { name: "Ada" } }), "That isn’t a Tailory export."],
  ] as const;

  for (const [body, message] of refused) {
    await picker(page).setInputFiles({
      name: "export.json",
      mimeType: "application/json",
      buffer: Buffer.from(body),
    });
    await expect(page.getByRole("alert").filter({ hasText: message })).toHaveCount(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  const after = await exportTo(page, testInfo.outputPath("after.json"));
  expect(await contents(after)).toEqual(await contents(file));
});

test("a tab left open from before a restore doesn't write its old copy back", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  await eraseAll(page);
  await fillProfile(page, "Restored Name");
  const file = await exportTo(page, testInfo.outputPath("export.json"));
  await eraseAll(page);
  await fillProfile(page, "Old Name");
  const agent = await connectAgent(baseURL as string);
  const { id } = await agent.call("application create", NORTHWIND);
  const profileTab = await context.newPage();
  await profileTab.goto("/profile");
  const name = profileTab.getByLabel("Name", { exact: true }).first();
  await expect(name).toHaveValue("Old Name");
  const applicationTab = await context.newPage();
  await applicationTab.goto(`/applications/${id}`);
  await expect(applicationTab.getByLabel("Notes")).toBeVisible();

  await pick(page, file);
  await confirm(page, restoreDialog(page), "Restore");

  await profileTab.getByLabel("Headline").fill("Typed in the old tab");
  await expect(profileTab.getByRole("dialog")).toBeVisible();
  await applicationTab.getByLabel("Notes").fill("Typed in the old tab");
  await applicationTab.getByLabel("Notes").blur();
  await expect(
    applicationTab.getByRole("alert").filter({ hasText: "Couldn’t save your notes" })
  ).toHaveCount(1);

  const restored = await exportTo(page, testInfo.outputPath("after.json"));
  expect(await contents(restored)).toEqual(await contents(file));
});
