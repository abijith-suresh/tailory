import { readFile } from "node:fs/promises";

import { type Agent, connectAgent, ensureProfile, firstPass, NORTHWIND, profileIds } from "./agent";
import { eraseAll, FIRST_RUN, fillProfile, holdSaves } from "./helpers";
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

  await page.getByRole("button", { name: "Erase all data…" }).click();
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
      text.replace('"version": 3', '"version": 4'),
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

test("other open tabs show what a restore, its undo and an erase leave", async ({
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

  const open = async (path: string) => {
    const tab = await context.newPage();
    await tab.goto(path);
    return tab;
  };
  const [board, profile, application, settings] = await Promise.all(
    ["/", "/profile", `/applications/${id}`, "/settings/data"].map(open)
  );
  const card = board.getByRole("link", { name: NORTHWIND.company });
  const name = profile.getByLabel("Name", { exact: true }).first();
  const notes = application.getByLabel("Notes");
  const gone = application.getByRole("heading", { name: "Application not found" });
  const undoable = settings.getByText("Undo the last restore");
  await expect(card).toBeVisible();
  await expect(name).toHaveValue("Old Name");
  // A caret left in a field of something that is gone doesn't keep it on the page.
  await notes.click();
  await expect(undoable).toHaveCount(0);

  await pick(page, file);
  await confirm(page, restoreDialog(page), "Restore");
  await expect(name).toHaveValue("Restored Name");
  await expect(card).toHaveCount(0);
  await expect(gone).toBeVisible();
  await expect(undoable).toBeVisible();

  await page.getByRole("button", { name: "Undo…" }).click();
  await confirm(page, undoDialog(page), "Undo restore");
  await expect(name).toHaveValue("Old Name");
  await expect(card).toBeVisible();
  await expect(notes).toBeVisible();

  await eraseAll(page);
  await expect(profile.getByRole("heading", { name: "Start your profile" })).toBeVisible();
  await expect(board.getByRole("heading", { level: 1, name: FIRST_RUN })).toBeVisible();
  await expect(gone).toBeVisible();
  await expect(undoable).toHaveCount(0);
});

const EXPORTED = { headline: "Exported headline", notes: "Exported notes", line: "Exported line." };
const NEWER = { headline: "Newer headline", notes: "Newer notes", line: "Newer line." };

/** An export with one version of three texts, and Tailory with a newer one of each. */
async function twoVersions(page: Page, baseURL: string, path: string) {
  const { agent, id } = await agentWork(page, baseURL);
  const { work, bullet } = await profileIds(agent);
  const itemId = bullet(work("Cartwheel"), "Lead the web");
  const write = async ({ headline, notes, line }: typeof NEWER) => {
    await agent.call("profile update", { basics: { label: headline } });
    await agent.call("application update", { id, notes });
    await agent.call("application tailor", { id, reword: [{ itemId, field: "text", text: line }] });
  };
  await write(EXPORTED);
  const file = await exportTo(page, path);
  await write(NEWER);
  return { file, id };
}

const clash = (tab: Page) => tab.getByRole("dialog");

test("text half typed in another tab isn't saved over what a restore brought", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const path = testInfo.outputPath("export.json");
  const { file, id } = await twoVersions(page, baseURL as string, path);

  const profile = await context.newPage();
  await profile.goto("/profile");
  const saveHeadline = await holdSaves(profile, "saveProfileEdit");
  const headline = profile.getByRole("textbox", { name: "Headline" });
  await expect(headline).toHaveValue(NEWER.headline);
  await headline.fill("Half typed headline");

  const application = await context.newPage();
  await application.goto(`/applications/${id}`);
  const saveNotes = await holdSaves(application);
  const notes = application.getByRole("textbox", { name: "Notes" });
  await expect(notes).toHaveValue(NEWER.notes);
  await notes.fill("Half typed notes");

  const tailor = await context.newPage();
  await tailor.goto(`/applications/${id}/tailor?sec=work`);
  await tailor.getByRole("button", { name: /^Senior frontend engineer/ }).click();
  const line = tailor.locator(".tailor-line").first();
  await expect(line).toContainText(NEWER.line);
  await line.getByRole("button").click();
  const box = tailor.getByRole("textbox", { name: "Bullet for this application" });
  await box.fill("Half typed line.");

  await pick(page, file);
  await confirm(page, restoreDialog(page), "Restore");
  saveHeadline();
  saveNotes();
  await box.press("Enter");
  for (const [tab, typed, restored] of [
    [profile, "Half typed headline", EXPORTED.headline],
    [application, "Half typed notes", EXPORTED.notes],
    [tailor, "Half typed line.", EXPORTED.line],
  ] as const) {
    await expect(clash(tab)).toContainText(typed);
    await expect(clash(tab)).toContainText(restored);
  }
  const after = () => exportTo(page, testInfo.outputPath("after.json")).then(contents);
  expect(await after()).toEqual(await contents(file));

  for (const tab of [profile, application, tailor]) {
    await clash(tab).getByRole("button", { name: "Use theirs" }).click();
  }
  await expect(headline).toHaveValue(EXPORTED.headline);
  await expect(notes).toHaveValue(EXPORTED.notes);
  await expect(line).toContainText(EXPORTED.line);
  expect(await after()).toEqual(await contents(file));
});

test("text half typed in another tab isn't saved over what an undo or an erase left", async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  const path = testInfo.outputPath("export.json");
  const { file, id } = await twoVersions(page, baseURL as string, path);
  await pick(page, file);
  await confirm(page, restoreDialog(page), "Restore");

  const profile = await context.newPage();
  await profile.goto("/profile");
  const headline = profile.getByRole("textbox", { name: "Headline" });
  await expect(headline).toHaveValue(EXPORTED.headline);
  const saveHeadline = await holdSaves(profile, "saveProfileEdit");
  await headline.fill("Half typed headline");
  const application = await context.newPage();
  await application.goto(`/applications/${id}`);
  const notes = application.getByRole("textbox", { name: "Notes" });
  await expect(notes).toHaveValue(EXPORTED.notes);
  await notes.click();

  await page.getByRole("button", { name: "Undo…" }).click();
  await confirm(page, undoDialog(page), "Undo restore");
  saveHeadline();
  await expect(clash(profile)).toContainText(NEWER.headline);
  await clash(profile).getByRole("button", { name: "Use theirs" }).click();
  await expect(headline).toHaveValue(NEWER.headline);
  // The caret was in the notes, which keep their text until it is typed on.
  await notes.press("End");
  await notes.pressSequentially(" and more");
  await expect(clash(application)).toContainText(NEWER.notes);
  const agent = await connectAgent(baseURL as string);
  expect(await agent.call("application get", { id })).toMatchObject({ notes: NEWER.notes });
  await clash(application).getByRole("button", { name: "Use theirs" }).click();
  await expect(notes).toHaveValue(NEWER.notes);

  await profile.unrouteAll();
  const saveLast = await holdSaves(profile, "saveProfileEdit");
  await headline.fill("Typed before the erase");
  const saveNotes = await holdSaves(application);
  await notes.fill("Typed before the erase");
  await eraseAll(page);
  saveLast();
  saveNotes();
  await expect(clash(profile)).toContainText("The headline changed too");
  await expect(application.locator(".toast--error")).toContainText(
    "This application no longer exists."
  );
  expect(await agent.call("application list")).toMatchObject({ applications: [] });
  expect(await agent.call("profile get")).toEqual({ profile: {}, updatedAt: null });
});
