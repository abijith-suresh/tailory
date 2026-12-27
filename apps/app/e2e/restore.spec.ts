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

  await page.goto("/settings/data");
  await expect(
    page.getByText(
      "Your profile, applications and recent changes, including deleted text, in one JSON file."
    )
  ).toBeVisible();
  await pick(page, file);
  const dialog = restoreDialog(page);
  // Nothing is here to keep, so nothing is said about undoing.
  await expect(dialog).toContainText("This replaces everything here.");
  await expect(dialog).not.toContainText("ndo");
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

test("the copy Undo holds goes only when the person has been told", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const fileOf = async (name: string) => {
    await eraseAll(page);
    await fillProfile(page, name);
    return exportTo(page, testInfo.outputPath(`${name}.json`));
  };
  const wrong = await fileOf("Wrong Name");
  const right = await fileOf("Right Name");
  await eraseAll(page);
  await fillProfile(page, "My Name");
  const agent = await connectAgent(baseURL as string);

  await pick(page, wrong);
  await expect(restoreDialog(page)).toContainText("You can undo it afterwards.");
  await confirm(page, restoreDialog(page), "Restore");

  // Nothing changed since, so what was mine stays the thing to go back to.
  await pick(page, right);
  await expect(restoreDialog(page)).toContainText("Undo will still bring back what was here until");
  await expect(restoreDialog(page)).not.toContainText("It deletes");
  await restoreDialog(page).getByRole("button", { name: "Cancel" }).click();

  await agent.call("application create", NORTHWIND);
  await pick(page, right);
  await expect(restoreDialog(page)).toContainText(
    "It deletes the copy Undo holds now: My Name, 0 applications, here until"
  );
  await restoreDialog(page).getByRole("button", { name: "Cancel" }).click();

  await page.getByRole("button", { name: "Erase…" }).click();
  const erase = page.getByRole("dialog", { name: "Erase all data?" });
  await expect(erase).toContainText(
    "The copy Undo holds goes too, and an export doesn’t include it: My Name, 0 applications"
  );
  await erase.getByRole("button", { name: "Cancel" }).click();

  // This tab shows one copy while another one puts a second in its place.
  const other = await context.newPage();
  await other.goto("/settings/data");
  await page.getByRole("button", { name: "Undo…" }).click();
  await expect(undoDialog(page).getByRole("definition").first()).toHaveText("My Name");
  await pick(other, right);
  await confirm(other, restoreDialog(other), "Restore");

  const confirmUndo = undoDialog(page).getByRole("button", { name: "Undo restore" });
  await confirmUndo.click();
  await expect(undoDialog(page).getByRole("alert")).toHaveText(
    "What Undo brings back changed since you looked, so nothing was undone."
  );
  // The dialog still shows the copy that is gone, so pressing again does no more.
  await expect(undoDialog(page).getByRole("definition").first()).toHaveText("My Name");
  const answered = page.waitForResponse((response) => response.url().includes("undoLastRestore"));
  await confirmUndo.click();
  await answered;
  await expect(undoDialog(page).getByRole("alert")).toHaveText(
    "What Undo brings back changed since you looked, so nothing was undone."
  );
  expect(await agent.call("profile get")).toMatchObject({
    profile: { basics: { name: "Right Name" } },
  });
  await undoDialog(page).getByRole("button", { name: "Cancel" }).click();
  // What Undo holds now is what the row offers.
  await page.getByRole("button", { name: "Undo…" }).click();
  await expect(undoDialog(page).getByRole("definition").first()).toHaveText("Wrong Name");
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
