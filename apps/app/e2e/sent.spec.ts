import { readFileSync } from "node:fs";

import { firstPass, PROFILE, profileIds } from "./agent";
import { claude, expect, type Page, test } from "./tailory";

/**
 * A resume stays as it was sent. Each way an application leaves drafting is taken in the browser or
 * by a command, and what it prints and exports afterwards doesn't follow the profile.
 */

test.beforeEach(() => claude.call("profile update", { replace: PROFILE }));

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 720;
const pill = (page: Page) => page.locator(".status-pill");
const toast = (page: Page) => page.locator(".toast:not([data-leaving])");
const card = (page: Page, company: string) =>
  page.locator(".board-card").filter({ has: page.getByRole("link", { name: company }) });

const open = async (page: Page, id: string) => {
  await page.goto(`/applications/${id}`);
  await expect(page.locator(".sheet canvas").first()).toBeVisible();
};

const choose = async (page: Page, status: string) => {
  await pill(page).click();
  await page.getByRole("menuitemcheckbox", { name: status, exact: true }).click();
  await expect(toast(page)).toContainText(`Moved to ${status}`);
};

/** The files the page downloads, without the times a PDF says it was made. */
const downloads = async (page: Page) => {
  const save = async (press: () => Promise<void>) => {
    const [file] = await Promise.all([page.waitForEvent("download"), press()]);
    // Saved, not read where the browser put it: in CI the browser runs elsewhere.
    const path = test.info().outputPath(file.suggestedFilename());
    await file.saveAs(path);
    return readFileSync(path, "latin1");
  };
  const pdf = await save(() => page.getByRole("button", { name: "Download PDF" }).click());
  const json = await save(async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Download JSON" }).click();
  });
  return {
    pdf: pdf.replace(/\(D:\d+Z\)/, "").replace(/\/ID \[[^\]]*\]/, ""),
    json,
  };
};

const changeProfile = async () => {
  const { work } = await profileIds(claude);
  await claude.call("profile update", {
    basics: { name: "Someone Else" },
    remove: [work("Cartwheel").id],
    add: [{ section: "awards", entry: { title: "Speaker of the year" } }],
    sectionOrder: ["skills", "education"],
  });
};

const WAYS: Record<string, (page: Page, id: string, company: string) => Promise<void>> = {
  "the status menu on its page": async (page, id) => {
    await open(page, id);
    await choose(page, "Interviewing");
  },
  "its card's menu": async (page, _id, company) => {
    await page.goto("/");
    await card(page, company).getByRole("button", { name: "Actions for" }).click();
    await page.getByRole("menuitemcheckbox", { name: "Applied" }).click();
    await expect(page.locator('[data-column="applied"]').getByText(company)).toBeVisible();
  },
  "a drag on the board": async (page, _id, company) => {
    test.skip(isPhone(page), "A finger holds still first; the drop is the same");
    await page.goto("/");
    const from = await card(page, company).boundingBox();
    const to = await page.locator('[data-column="applied"]').boundingBox();
    if (!from || !to) throw new Error("The board isn't there");
    await page.mouse.move(from.x + 20, from.y + from.height - 12);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('[data-column="applied"]').getByText(company)).toBeVisible();
  },
  "an agent's command": async (_page, id) => {
    await claude.call("application update", { id, status: "closed", outcome: "rejected" });
  },
};

for (const [way, send] of Object.entries(WAYS)) {
  test(`stays as it was sent by ${way}`, async ({ page }) => {
    const company = "Harbour Labs";
    const id = await firstPass(claude, { company, role: "Engineer" });
    await open(page, id);
    const drafted = await downloads(page);
    await send(page, id, company);
    await expect
      .poll(async () => (await claude.call("application get", { id })).status)
      .not.toBe("drafting");

    await changeProfile();
    await open(page, id);
    expect(await downloads(page)).toEqual(drafted);
  });
}

test("says when it was sent, and is edited once it is back in Drafting", async ({ page }) => {
  const id = await firstPass(claude, { company: "Harbour Labs", role: "Engineer" });
  await open(page, id);
  await page.getByRole("button", { name: "Keep all" }).click();
  await expect(page.getByRole("group", { name: "Changes to review" })).toHaveCount(0);
  const tailor = page.getByRole("link", { name: "Tailor", exact: true });
  await expect(tailor).toBeVisible();

  await choose(page, "Applied");
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
  const note = page.locator(".sent-note");
  await expect(note).toHaveText(
    `Sent ${day.format(new Date())}. Move it back to Drafting to change it.`
  );
  await expect(tailor).toHaveCount(0);
  await expect(page.getByText("Page fit")).toHaveCount(0);

  // The job is still edited, and nothing else is offered there.
  await page.goto(`/applications/${id}/tailor`);
  await expect(page.locator(".sidenav__link")).toHaveText(["Job"]);
  // A phone shows the resume, and the note over it, once asked to.
  if (isPhone(page)) await page.getByRole("button", { name: "Preview" }).click();
  await expect(note).toBeVisible();
  if (isPhone(page)) await page.keyboard.press("Escape");
  const role = page.getByLabel("Role", { exact: true });
  await role.fill("Lead engineer");
  await expect
    .poll(async () => (await claude.call("application get", { id })).role)
    .toBe("Lead engineer");

  await changeProfile();
  await open(page, id);
  await choose(page, "Drafting");
  await expect(note).toHaveCount(0);
  await expect(tailor).toBeVisible();
  const { resume, tailoring } = await claude.call("application get", { id, resume: true });
  expect(resume).toMatchObject({ basics: { name: "Someone Else" } });
  expect((tailoring as { excluded: string[] }).excluded.length).toBeGreaterThan(0);

  // Undo brings back what was sent.
  await toast(page).hover();
  await toast(page).getByRole("button", { name: "Undo" }).click();
  await expect(note).toBeVisible();
  const back = await claude.call("application get", { id, resume: true });
  expect(back.resume).toMatchObject({ basics: PROFILE.basics });
});

test("an agent's changes go along when it is sent, and wait for an answer", async ({ page }) => {
  const id = await firstPass(claude, { company: "Harbour Labs", role: "Engineer" });
  await open(page, id);
  const bar = page.getByRole("group", { name: "Changes to review" });
  await choose(page, "Applied");
  const sent = await downloads(page);

  await page.locator("button[data-mark]").first().click();
  const popover = page.locator(".change-pop:popover-open");
  await popover.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(toast(page)).toContainText("This resume was sent");
  await page.keyboard.press("Escape");
  await expect(bar).toBeVisible();

  await bar.getByRole("button", { name: "Keep all" }).click();
  await expect(bar).toHaveCount(0);
  expect(await downloads(page)).toEqual(sent);
});
