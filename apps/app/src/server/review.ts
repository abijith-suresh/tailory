// What agents changed in the profile or an application that waits for the person, in words, and
// the person's answers to it. The Profile page, the Application page and the board all show what
// comes from here, so they can't disagree about whether something waits.

import {
  type ApplicationOutcome,
  dayOf,
  ENTRY_SECTIONS,
  type EntrySection,
  formatDateRange,
  indexProfileItems,
  listLines,
  type NextStep,
  profileSectionOrder,
  type ResumeSchema,
  type ResumeSectionKey,
  type Rewording,
  readProfileText,
  splitList,
  TEMPLATE_OPTIONS,
} from "@tailory/core";
import { z } from "zod";

import { sectionSpec } from "../components/profile/sections";
import { dayText, stepText } from "../lib/applications";
import { ORDER, type Path, sameJson } from "../lib/edits";
import { factKind, type Known, knownFrom, newFacts } from "../lib/facts";
import { plural, preview, quote, sentence } from "../lib/review";
import {
  acceptedProfile,
  applicationTree,
  type ChangeTarget,
  type DataContext,
  DataError,
  type DataExport,
  getApplication,
  getProfile,
  keepEdits,
  listWaiting,
  profileTree,
  type Reviewed,
  readPending,
  type ShownEdit,
  type Standing,
  undoChange,
  undoEdits,
  type WaitingEdit,
  waitingEdits,
} from "./data";
import type { WriteResult } from "./pages";
import {
  type AnyEntry,
  entriesOf,
  entryTitle,
  isEntrySection,
  itemText,
  joined,
  SECTION_LABELS,
  SECTION_NAMES,
  str,
} from "./resume-words";

type ReadContext = Pick<DataContext, "db">;

type Words = {
  /** What it changed: "the notes", "Engineer, Acme", or the line itself in quotes. */
  name: string;
  /** What the agent did, after its name: "changed the notes", "reworded this". */
  title: string;
  /** The same with what it is about: "reworded: Led the…", "changed the role of Engineer, Acme". */
  label: string;
  /** What it said before and says now. Null for a side with nothing to say, as in an order. */
  before: string | null;
  after: string | null;
  /** What the bar counts it under. */
  group: "reworded" | "left out" | "put back" | null;
  /** What the bar says was changed, once for all of its edits: "the notes", "work". */
  part: string | null;
  /** The section of the profile it is in. */
  section: string | null;
  /** The profile entry it is in, so that an entry's changes can be shown together. */
  entry: { id: string; name: string } | null;
  /** The application's own wording of a line, which the person can edit. */
  wording: { itemId: string; field: string } | null;
};

/** One thing an agent changed, for the person to keep or undo. */
export type ReviewItem = Words &
  ShownEdit & {
    /** Unique in its review. */
    key: string;
    /** The agents that made it what it is, oldest first. */
    who: string[];
    at: string;
    /** What it states that the profile didn't hold before it: "6%", "Globex". */
    facts: string[];
  };

type Change = Pick<WaitingEdit, "path" | "before" | "after">;

const words = (name: string, more: Partial<Words> = {}): Words => ({
  name,
  title: `changed ${name}`,
  label: `changed ${name}`,
  before: null,
  after: null,
  group: null,
  part: null,
  section: null,
  entry: null,
  wording: null,
  ...more,
});

const aboutLine = (text: string, title: string, verb: string, more: Partial<Words>): Words =>
  words(quote(text), { title, label: `${verb}: ${preview(text, 80)}`, ...more });

/** What each side says in short, or in full where that is the same for both. */
const tellApart = <T>(
  sides: readonly [unknown, unknown],
  short: (side: unknown) => T,
  full: (side: unknown) => T
): { before: T; after: T } => {
  const [before, after] = sides.map(short) as [T, T];
  if (before !== after) return { before, after };
  const [wasFull, nowFull] = sides.map(full) as [T, T];
  return { before: wasFull, after: nowFull };
};

/** The sections that print, or all of them where only the empty ones moved. */
const sectionOrders = (before: unknown, after: unknown, profile: ResumeSchema) => {
  const text = (order: unknown, all: boolean) =>
    order
      ? (order as ResumeSectionKey[])
          .filter(
            (key) => all || (key === "summary" ? profile.basics.summary : profile[key]?.length)
          )
          .map((key) => SECTION_LABELS[key])
          .join(", ")
      : null;
  return tellApart(
    [before, after],
    (order) => text(order, false),
    (order) => text(order, true)
  );
};

// ── An application ───────────────────────────────────────────────────────────────────────────

const day = (date: string) => dayText(dayOf(date) ?? date);

const statusText = (status: string, outcome: ApplicationOutcome | null) =>
  outcome ? `${sentence(status)}, ${outcome}` : sentence(status);

/** Where an application stands, with its next step where the change took or brought that. */
type Stood = Standing & { nextStep?: NextStep | null };

const standingText = (standing: Stood, resent = false) =>
  [
    statusText(standing.status, standing.outcome),
    standing.offer && "offer",
    standing.appliedAt && `applied ${day(standing.appliedAt)}`,
    standing.closedAt && `closed ${day(standing.closedAt)}`,
    standing.nextStep && `next step: ${stepText(standing.nextStep)}`,
    resent && "a new resume",
  ]
    .filter(Boolean)
    .join(" · ");

const describeStanding = (was: Stood, now: Stood): Words => {
  const moved = was.status !== now.status || was.outcome !== now.outcome;
  // Moved to drafting and out again, which keeps another resume.
  const resent = Boolean(was.sent && now.sent) && !sameJson(was.sent, now.sent);
  const title = moved
    ? `moved it to ${statusText(now.status, now.outcome)}`
    : resent
      ? "sent it again with a new resume"
      : was.offer !== now.offer
        ? now.offer
          ? "marked an offer"
          : "cleared the offer"
        : "changed its dates";
  return words("the status", {
    title,
    label: title,
    before: standingText(was),
    after: standingText(now, resent),
  });
};

export const APPLICATION_FIELDS: Record<
  string,
  {
    name: string;
    /** A value short enough to show where the change is named, as the page says it. */
    text?: (value: unknown) => string;
    /** What an agent did when it left none. "removed" if it doesn't say. */
    gone?: string;
  }
> = {
  company: { name: "the company" },
  role: { name: "the role" },
  postingUrl: { name: "the posting link" },
  jobDescription: { name: "the job description" },
  notes: { name: "the notes" },
  appliedAt: { name: "the applied date" },
  closedAt: { name: "the closed date" },
  nextStep: {
    name: "the next step",
    text: (step) => stepText(step as NextStep | null),
    gone: "cleared",
  },
  templateId: {
    name: "the template",
    text: (id) => TEMPLATE_OPTIONS.find((template) => template.id === id)?.label ?? str(id),
  },
  pageTarget: {
    name: "the page target",
    text: (pages) => (typeof pages === "number" ? plural(pages, "page") : ""),
  },
};

/** An application's edit in words. Null when it is about an item the profile no longer has. */
const describeApplicationEdit = (
  { path, before, after }: Change,
  profile: ResumeSchema
): Words | null => {
  const [key = "", inner = ""] = path;
  const own = (name: string, title: string) => words(name, { title, label: title });
  switch (key) {
    case "id":
      return own("the application", "added this application");
    case "archived":
      return own("the archive", after ? "archived it" : "put it back on the board");
    case "autoFit":
      return own("tightening", after ? "turned tightening on" : "turned tightening off");
    case "standing":
      return before && after
        ? describeStanding(before as Stood, after as Stood)
        : words("the status");
    case "excluded": {
      const text = itemText(profile, inner);
      if (text === null) return null;
      return after
        ? aboutLine(text, "left this out", "left out", { before: text, group: "left out" })
        : aboutLine(text, "put this back", "put back", { after: text, group: "put back" });
    }
    case "rewordings": {
      const { itemId, field } = (after ?? before ?? splitWording(inner)) as Rewording;
      const own = readProfileText(indexProfileItems(profile), itemId, field);
      if (own === null) return null;
      const [was, now] = [before, after].map(
        (side) => (side as Rewording | undefined)?.text ?? own
      );
      const list = listSection(profile, itemId);
      return aboutLine(now as string, "reworded this", "reworded", {
        before: was as string,
        after: now as string,
        ...(field === "text" && !list
          ? { group: "reworded" }
          : {
              part:
                itemId === "basics" ? BASICS_NAMES[field] : list ? SECTION_NAMES[list] : "an entry",
            }),
        wording: { itemId, field },
      });
    }
    case "sectionOrder":
      return words("the section order", {
        part: "the section order",
        ...sectionOrders(before, after, profile),
      });
    default: {
      const { name, text, gone = "removed" } = APPLICATION_FIELDS[key] ?? { name: key };
      if (!text) return aboutField(name, str(before), str(after), { part: name });
      const [was, now] = [text(before), text(after)];
      return aboutField(name, was, now, {
        part: name,
        title: `${!was ? "set" : now ? "changed" : gone} ${name}`,
        label: `${name.replace(/^the /, "")}: ${now || "none"}${was && `, was ${was}`}`,
      });
    }
  }
};

/** The section of a list line, such as the skills of a group. Undefined for anything else. */
const listSection = (profile: ResumeSchema, id: string) =>
  ENTRY_SECTIONS.find((section) =>
    entriesOf(profile, section).some((entry) =>
      listLines(section, entry).some((line) => line.id === id)
    )
  );

/** The item and field of a rewording, from its key. */
const splitWording = (key: string) => {
  const at = key.lastIndexOf("/");
  return { itemId: key.slice(0, at), field: key.slice(at + 1) };
};

// ── The profile ──────────────────────────────────────────────────────────────────────────────

const BASICS_NAMES: Record<string, string> = {
  name: "the name",
  label: "the headline",
  email: "the email",
  phone: "the phone",
  url: "the website",
  image: "the photo",
  summary: "the summary",
  location: "the location",
};

const LOCATION_NAMES: Record<string, string> = {
  address: "the address",
  postalCode: "the postal code",
  city: "the city",
  region: "the region",
  countryCode: "the country",
};

/** A field as it prints: a date is reformatted, other text is as written. */
const fieldText = (value: unknown): string =>
  Array.isArray(value) ? value.join(", ") : (formatDateRange(str(value)) ?? "");

/** A field as it is kept, where that prints the same: a day in a month, a comma in a skill. */
const keptText = (value: unknown): string => (Array.isArray(value) ? value.join("\n") : str(value));

/** An entry with all it says, a line each. */
const entryText = (section: Parameters<typeof entryTitle>[0], entry: AnyEntry) =>
  [
    entryTitle(section, entry),
    formatDateRange(str(entry.startDate), str(entry.endDate)),
    ...[entry.summary, entry.description, entry.reference].map(str),
    ...(entry.highlights ?? []).map((line) => `• ${line.text}`),
  ]
    .filter(Boolean)
    .join("\n");

/** What to call each entry in a list: its title, and what tells it from another of that title. */
const entryLines = (section: EntrySection, entries: readonly AnyEntry[]) => {
  const dates = sectionSpec(section)?.dates;
  const names = [
    (entry: AnyEntry) => entryTitle(section, entry),
    (entry: AnyEntry) => {
      const when = dates && formatDateRange(str(entry[dates.start]), str(entry[dates.end ?? ""]));
      return joined(", ", entryTitle(section, entry), when);
    },
    ({ id: _, highlights, ...fields }: AnyEntry) =>
      [...Object.values(fields).map(fieldText), ...(highlights ?? []).map((line) => line.text)]
        .filter(Boolean)
        .join(", "),
  ].map((name) => entries.map(name));
  return entries.map(({ id }, at) => {
    const own = names.find((all) => all[at] && all.indexOf(all[at]) === all.lastIndexOf(all[at]));
    return { id, text: (own ?? names.at(-1))?.[at] ?? "" };
  });
};

const verbFor = (before: unknown, after: unknown) =>
  before ? (after ? "changed" : "removed") : "added";

/** One field: "added the role", with what it said before and says now. */
const aboutField = (name: string, before: string, after: string, more: Partial<Words>): Words => {
  const title = `${verbFor(before, after)} ${name}`;
  return words(name, { title, label: title, before, after, ...more });
};

const describeBasics = ([, field = "", id]: Path, { before, after }: Change): Words => {
  const section = field === "summary" ? "summary" : "basics";
  const more = { section, part: field === "summary" ? "the summary" : SECTION_NAMES.basics };
  if (field === "profiles") {
    if (id === ORDER) return words("the order of the links", more);
    type Link = { network?: string; username?: string; url?: string };
    const link = (after ?? before) as Link | undefined;
    const name = link?.network ? `the ${link.network} link` : "a link";
    const title = `${verbFor(before, after)} ${name}`;
    // A link without an address prints its network and username. An export has all three.
    const text = (full: boolean) => (side: unknown) => {
      if (!side) return null;
      const { network, username, url } = side as Link;
      const named = joined(": ", network, username);
      const inUrl = str(url).toLowerCase().includes(str(username).toLowerCase());
      return full || !inUrl ? joined("\n", url, named) : str(url) || named;
    };
    const sides = tellApart([before, after], text(false), text(true));
    return words(name, { ...more, title, label: title, ...sides });
  }
  if (field === "location" && id) {
    return aboutField(LOCATION_NAMES[id] ?? id, str(before), str(after), more);
  }
  return aboutField(BASICS_NAMES[field] ?? field, str(before), str(after), more);
};

/** A profile edit in words. Null when it is about an entry or a line that is gone from both sides. */
export const describeProfileEdit = (change: Change, resume: ResumeSchema): Words | null => {
  const { path, before, after } = change;
  const [section = "", id, field, lineId] = path;
  if (section === "sectionOrder") {
    const [was, now] = [before, after].map((sectionOrder) => profileSectionOrder({ sectionOrder }));
    return words("the section order", {
      part: "the section order",
      ...sectionOrders(was, now, resume),
    });
  }
  if (!isEntrySection(section)) return describeBasics(path, change);

  const inSection = { section, part: SECTION_NAMES[section] };
  /** Before and after, for an order: what it orders, a line each. */
  const orders = (items: { id: string; text: string }[]) => {
    const text = (ids: unknown) =>
      (Array.isArray(ids) ? (ids as string[]) : [])
        .map((itemId) => items.find((item) => item.id === itemId)?.text)
        .filter(Boolean)
        .join("\n");
    return { before: text(before), after: text(after) };
  };
  const entries = entriesOf(resume, section);
  if (id === ORDER) {
    const lines = orders(entryLines(section, entries));
    return words(`the order of ${SECTION_NAMES[section]}`, { ...inSection, ...lines });
  }
  const entry =
    entries.find((other) => other.id === id) ??
    (field ? undefined : ((after ?? before) as AnyEntry | undefined));
  if (!entry) return null;
  const entryName = entryTitle(section, entry) || "an entry";
  const more = { ...inSection, entry: { id: id ?? "", name: sentence(entryName) } };
  if (!field) {
    const text = (side: unknown) => (side ? entryText(section, side as AnyEntry) : null);
    const title = `${verbFor(before, after)} ${preview(entryName, 60)}`;
    return words(entryName, {
      ...more,
      title,
      label: title,
      before: text(before),
      after: text(after),
    });
  }
  if (field !== "highlights") {
    const label = sectionSpec(section)?.fields.find((spec) => spec.key === field)?.label ?? field;
    const name = `the ${label.toLowerCase()} of ${entryName}`;
    const title = `${verbFor(before, after)} the ${label.toLowerCase()}`;
    const { before: was, after: now } = tellApart([before, after], fieldText, keptText);
    return { ...aboutField(name, was, now, more), title };
  }
  if (lineId === ORDER) {
    const lines = orders(entry.highlights ?? []);
    const title = "changed the order of the bullets";
    return words(`the order of the bullets in ${entryName}`, { ...more, ...lines, title });
  }
  // A whole line that came or went, or new words for one.
  const text = (side: unknown) => (side ? str((side as { text?: string }).text ?? side) : null);
  const [was, now] = [text(before), text(after)];
  const line = now ?? was ?? entry.highlights?.find((other) => other.id === lineId)?.text;
  if (line === undefined) return null;
  const verb = path.length > 4 ? "reworded" : verbFor(before, after);
  return aboutLine(line, `${verb} this bullet`, verb, { ...more, before: was, after: now });
};

// ── New facts ────────────────────────────────────────────────────────────────────────────────

/** Whether `section` had an entry by name in `resume`. */
export const hadSection = (resume: ResumeSchema, section: EntrySection) =>
  entriesOf(resume, section).some((entry) => entryTitle(section, entry));

const hadAny = (resume: ResumeSchema) =>
  ENTRY_SECTIONS.some((section) => hadSection(resume, section));

type Facts = (edit: Change) => string[];

/**
 * What a profile edit states that `accepted`, the profile without what waits, didn't hold. Nothing
 * in a section that is new as a whole, where everything would be.
 */
const profileFacts = (accepted: ResumeSchema): Facts => {
  if (!hadAny(accepted)) return () => [];
  const known = knownFrom(accepted);
  return ({ path: [section = "", id = "", field], after }) => {
    if (!isEntrySection(section)) {
      const kind = section === "basics" && factKind(section, id);
      return kind ? newFacts(kind, after, known) : [];
    }
    if (id === ORDER || !hadSection(accepted, section)) return [];
    const inField = (name: string, value: unknown) => {
      const kind = name === "highlights" ? "prose" : factKind(section, name);
      return kind ? newFacts(kind, value, known) : [];
    };
    // An order lists ids, which say nothing.
    if (field) return Array.isArray(after) && field === "highlights" ? [] : inField(field, after);
    const fields = Object.entries((after ?? {}) as AnyEntry);
    return [...new Set(fields.flatMap(([name, value]) => inField(name, value)))];
  };
};

/** The same for an application's own wording. The job's own names are no news. */
const applicationFacts = (
  { accepted, resume }: { accepted: ResumeSchema; resume: ResumeSchema },
  job: { company?: unknown; role?: unknown }
): Facts => {
  const items = indexProfileItems(resume);
  const base = hadAny(accepted) ? accepted : resume;
  const names = [str(job.company), str(job.role)];
  let known: Known | undefined;
  return ({ path, before, after }) => {
    if (path[0] !== "rewordings" || !after) return [];
    const { itemId, field, text } = after as Rewording;
    const { kind = "" } = items.get(itemId) ?? {};
    const list = kind === "list";
    const states = list ? "list" : field === "text" ? "prose" : factKind(kind, field);
    if (!states) return [];
    known ??= knownFrom(base, names);
    const of = (against: Known) => newFacts(states, list ? splitList(text) : text, against);
    const facts = of(known);
    // What the person kept in the wording before is no news either.
    const kept = (before as Rewording | undefined)?.text;
    return kept && facts.length > 0 ? of(knownFrom(base, [...names, kept])) : facts;
  };
};

// ── What waits ───────────────────────────────────────────────────────────────────────────────

const PROFILE = { kind: "profile" } as const;

/** Kept with a time or a note of their own, which can differ where nothing the person sees does. */
const WITH_NOTES: ReadonlySet<string | undefined> = new Set([
  "standing",
  "rewordings",
  "sectionOrder",
]);

/** The waiting edits of a profile or an application, in words, against `resume`, the profile. */
const itemsOf = (
  kind: ChangeTarget["kind"],
  edits: readonly WaitingEdit[],
  resume: ResumeSchema,
  facts: Facts = () => []
): ReviewItem[] => {
  const describe = kind === "profile" ? describeProfileEdit : describeApplicationEdit;
  return edits.flatMap((edit) => {
    const said = describe(edit, resume);
    // Nothing to review in a status moved there and back, or the usual section order spelled out.
    // Anything else that differs is shown, even where its words come out the same.
    if (
      !said ||
      (WITH_NOTES.has(edit.path[0]) && said.before !== null && said.before === said.after)
    )
      return [];
    const { path, version, agents, at } = edit;
    const who = agents.map((name) => name ?? "Your agent");
    return { ...said, key: path.join("/"), path, version, who, at, facts: facts(edit) };
  });
};

/** How many changes wait in an export, counted as the pages show them. */
export const countWaiting = ({ profile, applications }: DataExport) => {
  const { resume } = profile;
  const inProfile = waitingEdits({ current: profileTree(resume), pending: profile.pending });
  return applications.reduce(
    (count, { updatedAt: _, pending, ...application }) => {
      const edits = waitingEdits({ current: applicationTree(application), pending });
      return count + itemsOf("application", edits, resume).length;
    },
    itemsOf("profile", inProfile, resume).length
  );
};

/** What agents changed in the profile that the person hasn't kept or undone. */
export const reviewProfile = (ctx: ReadContext) => {
  const waiting = listWaiting(ctx.db, PROFILE);
  if (waiting.length === 0) return [];
  return itemsOf("profile", waiting, getProfile(ctx).resume, profileFacts(acceptedProfile(ctx)));
};

/** The same in an application. */
export const reviewApplication = (ctx: ReadContext, id: string) => {
  const waiting = listWaiting(ctx.db, { kind: "application", id });
  if (waiting.length === 0) return [];
  const { resume } = getProfile(ctx);
  const profiles = { accepted: acceptedProfile(ctx), resume };
  return itemsOf(
    "application",
    waiting,
    resume,
    applicationFacts(profiles, getApplication(ctx, id))
  );
};

/** What waits in each application that has something waiting, by its id. */
export const reviewApplications = (ctx: ReadContext): Record<string, ReviewItem[]> =>
  Object.fromEntries(
    readPending(ctx.db)
      .map((id) => [id, reviewApplication(ctx, id)] as const)
      .filter(([, items]) => items.length > 0)
  );

// ── The person's answers ─────────────────────────────────────────────────────────────────────

const shownInput = z.array(
  z.object({ path: z.array(z.string()).min(1).max(10), version: z.string() })
);

const answerInput = z.object({
  target: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("profile") }),
    z.object({ kind: z.literal("application"), id: z.string().max(100) }),
  ]),
  items: shownInput.min(1),
  seen: shownInput.optional(),
});

type Answered = Omit<Reviewed, "yours"> & {
  /** What the person has changed themselves since, which stays: "the headline". */
  stays: string[];
};

/** What went wrong with a review, for the page to say. */
const failure = (error: unknown): { ok: false; error: string } => {
  if (error instanceof DataError) return { ok: false, error: `${error.message}.` };
  throw error;
};

/** Keeps or undoes the edits the page showed, as they were when it showed them. */
export const answerReview = (
  ctx: DataContext,
  verdict: "keep" | "undo",
  input: unknown
): WriteResult<Answered> => {
  const parsed = answerInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "That change isn't valid." };
  const { target, items, seen } = parsed.data;
  try {
    const { yours, ...reviewed } =
      verdict === "keep" ? keepEdits(ctx, target, items) : undoEdits(ctx, target, items, seen);
    const describe = target.kind === "profile" ? describeProfileEdit : describeApplicationEdit;
    const { resume } = getProfile(ctx);
    const stays = yours.flatMap(
      (path) => describe({ path, before: undefined, after: undefined }, resume)?.name ?? []
    );
    return { ok: true, value: { ...reviewed, stays: [...new Set(stays)] } };
  } catch (error) {
    return failure(error);
  }
};

/** Takes back a logged change: an answer, an import, a move on the board, or another undo. */
export const takeBackChange = (ctx: DataContext, changeId: string): WriteResult => {
  try {
    undoChange(ctx, changeId);
    return { ok: true, value: undefined };
  } catch (error) {
    return failure(error);
  }
};
