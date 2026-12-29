import { expect, type Page } from "./test";

// Finding what waits for review, and answering it, on either page.

/** What waits, over the resume. On a phone the profile's is behind the button that opens it. */
export const bar = (page: Page) =>
  page.getByRole("group", { name: "Changes to review", includeHidden: true });
export const popover = (page: Page) => page.locator(".change-pop:popover-open");
/** What opens a change: a mark on the resume, or the bar's button for what isn't on it. */
export const marks = (page: Page) => page.locator("button[data-mark]");
/** The button that opens the profile's pages over its form on a phone, when something waits. */
export const reviewButton = (page: Page) =>
  page.getByRole("button", { name: /^Review \d+ changes?$/ });
const closePages = (page: Page) => page.locator("[data-preview-open] .section-editor__close");

/** Goes to where the changes are. On a phone the profile's pages open on the first of them. */
export const toChanges = async (page: Page) => {
  await expect(bar(page)).toBeAttached();
  if (await bar(page).isVisible()) return;
  await reviewButton(page).click();
  await expect(bar(page)).toBeVisible();
};

/** Back to the form, where the pages lie over it. */
export const toForm = async (page: Page) => {
  if (!(await closePages(page).isVisible())) return;
  await closePages(page).click();
  await expect(closePages(page)).toHaveCount(0);
  await expect(page.locator(".section-editor__preview")).toBeHidden();
};

/** Keeps everything that waits. */
export const keepAll = async (page: Page) => {
  await toChanges(page);
  await bar(page)
    .getByRole("button", { name: /^Keep( all)?$/ })
    .click();
  await expect(bar(page)).toHaveCount(0);
  await toForm(page);
};

/** Undoes everything that waits. */
export const undoAll = async (page: Page) => {
  await toChanges(page);
  await bar(page)
    .getByRole("button", { name: /^Undo( all)?$/ })
    .click();
};

/** Opens the first change nobody has looked at, or any. */
export const review = async (page: Page) => {
  await expect(bar(page)).toBeAttached();
  // A phone's button for the profile's pages opens the first change with them.
  if (!(await bar(page).isVisible())) await reviewButton(page).click();
  else if (await popover(page).isVisible()) return;
  // Review, or once that was pressed the arrow in its place.
  else await bar(page).locator(".stage-bar__next").click();
  await expect(popover(page)).toBeVisible();
};

/** What the marks are for, once they are drawn: "Claude Code changed the phone". */
export const expectMarks = async (page: Page, names: (string | RegExp)[]) => {
  await toChanges(page);
  const said = () =>
    marks(page).evaluateAll((all) =>
      all.map((mark) => mark.getAttribute("aria-label") ?? mark.textContent)
    );
  await expect
    .poll(said)
    .toEqual(names.map((name) => (name instanceof RegExp ? expect.stringMatching(name) : name)));
  await toForm(page);
};
