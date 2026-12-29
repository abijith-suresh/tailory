// What the Application page shows, for one user: the resume as it prints, how it falls on its
// pages, and what an agent changed, with where on the page each change shows. The server functions
// in ./application-functions.ts check who is calling and hand the work here.

import {
  type Application,
  buildResumeRenderModel,
  contactItems,
  type Day,
  DEFAULT_TEMPLATE_ID,
  type EntrySection,
  findRewording,
  formatDateRange,
  indexProfileItems,
  isExcludable,
  leavesOutEntry,
  listLines,
  localDay,
  printedResume,
  profileSectionOrder,
  type ResumeSchema,
  readProfileText,
  resolveResumeDesignSettings,
  SUMMARY_KEY,
  validateResumeForExport,
} from "@tailory/core";

import {
  type ApplicationRecord,
  type DataContext,
  DataError,
  deleteApplication,
  getApplication,
  getProfile,
} from "./data";
import type { WriteResult } from "./pages";
import { printed } from "./prints";
import type { PageResult } from "./render";
import { entriesOf, isEntrySection, itemText, joined, movedSection, str } from "./resume-words";
import { type ReviewItem, reviewApplication } from "./review";

type ReadContext = Pick<DataContext, "db">;

/**
 * Where on the page an agent's change shows: on the text it left there, or in the margin just
 * after or before `text` for something that is gone. `start` says the text begins a run of its own
 * on the page, such as an entry's title, so a match inside a longer line doesn't count. A list's
 * words are short enough to print elsewhere too: `after` names what they are looked for under, and
 * `whole` says they fill their lines.
 */
export type Spot = {
  text: string;
  edge: "on" | "after" | "before";
  start: boolean;
  after?: string;
  whole?: boolean;
};

/** An agent's change, and where it shows. Null for one that isn't about a line, like a status. */
export type PlacedItem = ReviewItem & {
  spot: Spot | null;
  /** What is decided together: everything left out at one gap has the same. */
  step: string;
};

export type ApplicationPage = {
  application: ApplicationRecord;
  page: PageResult | null;
  /** The resume as it prints, base64, or null when there is nothing to print. */
  pdf: string | null;
  /** Why there is no PDF, in words, and whether that is because everything is left out. */
  printError: string | null;
  allLeftOut: boolean;
  /** Something was chosen for this job: a page target, what it leaves out, words or order. */
  tailored: boolean;
  /** Over the target with tightening off: whether tightening would fit it. */
  tightenFits: boolean | null;
  /** What agents changed that waits for the person. */
  review: PlacedItem[];
  /** The day here, which the page is drawn with until the browser says its own. */
  today: Day;
};

type Placed = Omit<Spot, "text" | "edge"> & { id: string; text: string | null };

/** The spot on or beside an item that prints. */
const spotAt = ({ id: _, text, ...where }: Placed, edge: Spot["edge"]): Spot => ({
  ...where,
  text: text ?? "",
  edge,
});

/**
 * Every item that can be left out, in the order the page prints it, with the text each prints
 * when it is in. Anchors walk back from a left-out item to the nearest one that prints.
 */
const printOrder = (profile: ResumeSchema, application: Application, resume: ResumeSchema) => {
  const items = indexProfileItems(profile);
  const printed = (itemId: string, field: string) =>
    str(findRewording(application, itemId, field)?.text ?? readProfileText(items, itemId, field));
  const excluded = new Set(application.excluded);
  // Entry titles as the template prints them, read from its render model.
  const titles = new Map<string, string>();
  const { templateId, sectionOrder } = printedResume(profile, application);
  const model = buildResumeRenderModel(
    resume,
    resolveResumeDesignSettings({ template: templateId })
  );
  for (const section of model.sections) {
    const entries = (resume[section.id as EntrySection] ?? []) as { id: string }[];
    section.entries?.forEach((entry, index) => {
      const id = entries[index]?.id;
      if (id && entry.title) titles.set(id, entry.title);
    });
  }

  const headings = new Map(model.sections.map(({ id, title }) => [id, title]));
  const order: Placed[] = [{ id: "basics:name", text: str(profile.basics.name), start: true }];
  for (const contact of contactItems(profile.basics)) {
    order.push({ id: contact.key, text: null, start: false });
  }
  for (const key of sectionOrder) {
    if (key === "summary") {
      const text = excluded.has(SUMMARY_KEY) ? null : printed("basics", "summary");
      order.push({ id: SUMMARY_KEY, text, start: false });
      continue;
    }
    if (!isEntrySection(key)) continue;
    for (const entry of entriesOf(profile, key)) {
      const out = leavesOutEntry(key, entry, (id) => excluded.has(id));
      // Skill groups and interests print one after another, with no heading of their own: each
      // line starts with its name, or without one, with its list.
      const inline = key === "skills" || key === "interests";
      const name = inline ? str(entry.name) : "";
      const title =
        titles.get(entry.id) ?? (inline ? name || printed(`${entry.id}:keywords`, "text") : "");
      const label = key === "languages" ? str(entry.language) : title;
      order.push({ id: entry.id, text: out ? null : label || null, start: !inline });
      for (const line of listLines(key, entry)) {
        const gone = out || excluded.has(line.id);
        const text = gone ? "" : printed(line.id, "text");
        if (inline) {
          // The whole of it, looked for under the section's heading.
          order.push({
            id: line.id,
            text: text ? joined(": ", name, text) : null,
            start: false,
            after: headings.get(key),
          });
          continue;
        }
        // As each prints: courses after their name, keywords on a line of their own, and roles
        // under the entry's name or, in one template, beside it.
        const shown = line.field === "courses" ? `${line.label}: ${text}` : text;
        order.push({
          id: line.id,
          text: text ? shown : null,
          start: line.field !== "roles",
          whole: line.field === "keywords",
          after: label,
        });
      }
      for (const bullet of entry.highlights ?? []) {
        const gone = out || excluded.has(bullet.id);
        order.push({
          id: bullet.id,
          text: gone ? null : printed(bullet.id, "text") || null,
          start: false,
        });
      }
    }
  }
  return { order, headings };
};

type Order = ReturnType<typeof printOrder>;
type Where = Pick<PlacedItem, "spot" | "step">;

/** The gap where a left-out item was: after the nearest thing before it that prints. */
const gapFor = (order: Placed[], id: string): Where => {
  const at = order.findIndex((placed) => placed.id === id);
  const last = order.slice(0, Math.max(at, 0)).findLast((placed) => placed.text);
  const next = last ? undefined : order.slice(at + 1).find((placed) => placed.text);
  const beside = last ?? next ?? (order[0] as Placed);
  const edge = next ? "before" : "after";
  return { spot: spotAt(beside, edge), step: `${edge} ${beside.id}` };
};

const whereIs = (item: ReviewItem, places: Order, profile: ResumeSchema): Where => {
  if (item.group === "left out") return gapFor(places.order, item.path[1] ?? "");
  return { spot: spotFor(item, places, profile), step: item.key };
};

const spotFor = (
  item: ReviewItem,
  { order, headings }: Order,
  profile: ResumeSchema
): Spot | null => {
  if (item.wording) {
    const line = order.find((placed) => placed.id === item.wording?.itemId);
    // Only a list line has `after`.
    if (line?.after !== undefined) return spotAt(line, "on");
    const text = item.after ?? "";
    // A date prints reformatted.
    const printed = /date$/i.test(item.wording?.field ?? "") ? formatDateRange(text) : text;
    return { text: printed ?? "", edge: "on", start: false };
  }
  const [key, id = ""] = item.path;
  if (key === "sectionOrder") {
    const section = movedSection(item);
    const heading = section && headings.get(section);
    return heading ? { text: heading, edge: "on", start: true, whole: true } : null;
  }
  if (item.group !== "put back") return null;
  const placed = order.find((other) => other.id === id);
  if (placed?.text) return spotAt(placed, "on");
  return { text: itemText(profile, id) ?? "", edge: "on", start: placed?.start ?? false };
};

/** Whether it prints by anything but the profile. What is left of an entry that is gone isn't. */
const isTailored = (profile: ResumeSchema, application: Application) => {
  const items = indexProfileItems(profile);
  const prints = (key: Application["sectionOrder"][number]) =>
    isEntrySection(key) ? entriesOf(profile, key).length > 0 : Boolean(profile.basics.summary);
  const order = (sections: Application["sectionOrder"]) => sections.filter(prints).join();
  return (
    application.pageTarget !== null ||
    application.templateId !== DEFAULT_TEMPLATE_ID ||
    application.excluded.some((id) => isExcludable(items.get(id))) ||
    application.rewordings.some(({ itemId, field }) => readProfileText(items, itemId, field)) ||
    order(application.sectionOrder) !== order(profileSectionOrder(profile))
  );
};

/** Everything the Application page shows. Null when the user has no application `id`. */
export const getApplicationPage = async (
  ctx: ReadContext,
  id: string
): Promise<ApplicationPage | null> => {
  let application: ApplicationRecord;
  try {
    application = getApplication(ctx, id);
  } catch (error) {
    if (error instanceof DataError) return null;
    throw error;
  }
  const { resume: profile, updatedAt } = getProfile(ctx);

  const { resume, page, pdf, problem } = await printed(profile, application);

  const { sent } = application;
  const allLeftOut = problem !== null && !sent && validateResumeForExport(profile).ok;
  let tightenFits: boolean | null = null;
  if (pdf && !page.fits && !application.autoFit && !sent) {
    tightenFits = (await printed(profile, { ...application, autoFit: true })).page.fits;
  }

  const places = printOrder(profile, application, resume);
  const review = reviewApplication(ctx, id).map((item) => ({
    ...item,
    ...whereIs(item, places, profile),
  }));

  return {
    application,
    page: pdf ? page : null,
    pdf,
    printError: allLeftOut
      ? "Everything is left out."
      : problem && sent
        ? "It was empty when it was sent."
        : updatedAt === null
          ? "Your profile is empty."
          : problem,
    allLeftOut,
    tailored: isTailored(profile, application),
    tightenFits,
    review,
    today: localDay(new Date()),
  };
};

/** Deletes the application. Its change log stays. */
export const removeApplication = (ctx: DataContext, id: string): WriteResult => {
  try {
    deleteApplication(ctx, id);
    return { ok: true, value: undefined };
  } catch (error) {
    if (error instanceof DataError) return { ok: false, error: "It was deleted already." };
    throw error;
  }
};
