// Every `tailory` command: its argument, its fields and one example. The command line is read by
// this table, help is printed from it, and the server checks its input against it.

/**
 * What a field holds. A list of words is a choice between them. "long" text can also come from a
 * file or a pipe. "json" fields are the larger changes, given together in `--input`; every other
 * field is a flag.
 */
export type FieldType =
  | "text"
  | "long"
  | "url"
  | "date"
  | "count"
  | "switch"
  | "json"
  | readonly string[];

export type Field = {
  type: FieldType;
  help: string;
  /** What to call the value in help, when its type doesn't say. */
  value?: string;
  required?: true;
  many?: true;
  /** An empty value removes what is stored. */
  clears?: true;
  /** A switch that can also be turned off, with `--no-`. */
  off?: true;
  /** The command uses it itself: the server never sees it. */
  local?: true;
};

export type Command = {
  does: string;
  argument?: string;
  fields: Record<string, Field>;
  /** Set when it changes something: the command that shows whether the change was saved. */
  writes?: string;
  /** What else to know, for `tailory help <command>`. */
  notes?: string;
  /** What `data` holds in its answer. Left out by the commands that print plain text. */
  answers?: string;
  example: string;
};

const STATUSES = ["drafting", "applied", "interviewing", "closed"] as const;
const OUTCOMES = ["accepted", "declined", "rejected", "withdrawn"] as const;
const TEMPLATES = ["modern", "minimal", "compact-ats"] as const;

/**
 * What each part of the profile holds. "bullets" are the lines with their own ids, "list" is a
 * list of texts, and the rest is text.
 */
export const PROFILE_FIELDS = {
  basics: {
    name: "text",
    label: "text",
    image: "url",
    email: "text",
    phone: "text",
    url: "url",
    summary: "text",
  },
  location: {
    address: "text",
    postalCode: "text",
    city: "text",
    countryCode: "text",
    region: "text",
  },
  link: { network: "text", username: "text", url: "url" },
  work: {
    name: "text",
    position: "text",
    location: "text",
    description: "text",
    url: "url",
    startDate: "text",
    endDate: "text",
    summary: "text",
    highlights: "bullets",
  },
  projects: {
    name: "text",
    description: "text",
    highlights: "bullets",
    keywords: "list",
    startDate: "text",
    endDate: "text",
    url: "url",
    roles: "list",
    entity: "text",
    type: "text",
  },
  education: {
    institution: "text",
    url: "url",
    area: "text",
    studyType: "text",
    startDate: "text",
    endDate: "text",
    score: "text",
    courses: "list",
  },
  volunteer: {
    organization: "text",
    position: "text",
    url: "url",
    startDate: "text",
    endDate: "text",
    summary: "text",
    highlights: "bullets",
  },
  awards: { title: "text", date: "text", awarder: "text", summary: "text" },
  certificates: { name: "text", date: "text", issuer: "text", url: "url" },
  skills: { name: "text", level: "text", keywords: "list" },
  languages: { language: "text", fluency: "text" },
  publications: {
    name: "text",
    publisher: "text",
    releaseDate: "text",
    url: "url",
    summary: "text",
  },
  interests: { name: "text", keywords: "list" },
  references: { name: "text", reference: "text" },
} as const satisfies Record<string, Record<string, "text" | "url" | "list" | "bullets">>;

const { basics, location, link, ...entries } = PROFILE_FIELDS;
const names = (fields: object) => Object.keys(fields).join(", ");

const SECTION_ORDER_NOTE = `sectionOrder takes summary, ${names(entries)}.
Sections you leave out follow in the order they had, and the summary stays first unless you place it.`;

const PROFILE_NOTES = `In basics, location takes ${names(location)}, and profiles is
the whole list of links, each with ${names(link)}; the url alone is enough.
countryCode is two letters, such as GB.

The sections, and the fields of their entries:
${Object.entries(entries)
  .map(([section, fields]) => `  ${section.padEnd(13)} ${names(fields)}`)
  .join("\n")}
highlights are the bullets. They, keywords, roles and courses are lists of text; the rest is text.
A skill with keywords is a group, which prints as "name: keywords", or with no name as the keywords.
A skill on its own takes only a name.
Write dates as "2022-03", "Mar 2022" or "2022", and "Present" for the end of what still goes on.
A new entry goes where its dates put it, newest first.

${SECTION_ORDER_NOTE}

What you change waits for review, also in a profile that was empty.
All changes are saved together, or none is. Clear a text with "". Ids come from tailory profile get.`;

const PORT: Field = {
  type: "text",
  value: "number",
  help: "Port to listen on, if it has to start. 4413 unless PORT says otherwise",
  local: true,
};

const EXPORT = {
  format: {
    type: ["pdf", "json"],
    help: "json is a JSON Resume file. pdf, unless --output ends in .json",
  },
  output: {
    type: "text",
    value: "file",
    help: "Where to write it. In the current folder, named after the resume, if left out",
    local: true,
  },
  force: { type: "switch", help: "Replace the file if there is one", local: true },
} as const satisfies Command["fields"];

export const COMMANDS = {
  ui: {
    does: "Open Tailory in the browser",
    fields: {
      print: { type: "switch", help: "Print the address without opening it", local: true },
      port: PORT,
    },
    notes: `Starts Tailory in the background if it isn't running. It stops by itself once nothing has used it
for 30 minutes.`,
    answers: "url",
    example: "tailory ui",
  },
  "server status": {
    does: "Say whether Tailory is running",
    fields: {},
    answers: "running, dataDir, and url and version while it runs",
    example: "tailory server status",
  },
  "server stop": {
    does: "Stop Tailory, once it has finished its work",
    fields: {},
    notes: "Waits up to 15 seconds for a save or an export under way.",
    answers: "stopped, false if it wasn't running, and cutOff, the requests that took too long",
    example: "tailory server stop",
  },
  "server run": {
    does: "Run Tailory in this terminal until Ctrl+C",
    fields: { port: PORT },
    notes: `Every other command starts Tailory by itself, so you rarely need this. It prints its JSON once it
is ready, then keeps running. Its notes go to stderr.`,
    answers: "url and dataDir",
    example: "tailory server run --port 4500",
  },
  guide: {
    does: "How to do the work well. Agents: read this first",
    fields: {},
    example: "tailory guide",
  },
  help: {
    does: "List the commands, or say what one takes",
    argument: "command",
    fields: {},
    example: "tailory help application tailor",
  },
  "profile get": {
    does: "The profile: the whole career, with an id on every entry and bullet",
    fields: {},
    answers: "profile, in JSON Resume shape without its empty fields, and updatedAt",
    example: "tailory profile get",
  },
  "profile update": {
    does: "Change the profile. Only when the person asks",
    writes: "tailory profile get",
    fields: {
      replace: {
        type: "json",
        help: "A whole JSON Resume, or what profile get returned, in place of everything",
      },
      basics: { type: "json", help: `{ fields to change }: ${names(basics)}, location, profiles` },
      add: {
        type: "json",
        help: "[{ section, entry }] for entries and [{ entryId, bullet }] for bullets",
      },
      change: {
        type: "json",
        help: "[{ id, fields }] for entries. A bullet's only field is text",
      },
      remove: { type: "json", help: "[ids] of entries and bullets" },
      sectionOrder: {
        type: "json",
        help: "[sections], first to last, for new applications",
      },
    },
    notes: PROFILE_NOTES,
    answers: `changed (how many entries and bullets were added, edited and removed), newIds for what
add added, in its order, entries, bullets, page and url. ignoredFields lists what replace held and
Tailory doesn't keep`,
    example: `tailory profile update --input - <<'EOF'
{
  "basics": { "label": "Staff engineer" },
  "add": [
    { "entryId": "<entry id>", "bullet": "Led the team's move to TypeScript." },
    { "section": "skills", "entry": { "name": "TypeScript" } }
  ],
  "change": [{ "id": "<bullet id>", "fields": { "text": "Cut the site's load time by 40%." } }]
}
EOF`,
  },
  "profile export": {
    does: "Write the whole profile to a PDF or JSON Resume file",
    fields: EXPORT,
    answers: "path and format",
    example: "tailory profile export --output resume.json",
  },
  "application list": {
    does: "The applications, most recently changed first",
    fields: {
      search: { type: "text", help: "Text the company or role contains" },
      status: { type: STATUSES, many: true, help: "Only this status" },
      archived: { type: ["exclude", "include", "only"], help: "exclude, unless you say otherwise" },
    },
    answers: "applications, without their empty fields",
    example: 'tailory application list --search "Lumen" --archived include',
  },
  "application create": {
    does: "Start an application for a job. Its resume prints the whole profile",
    writes: "tailory application list",
    fields: {
      company: { type: "text", required: true, help: "Who is hiring" },
      role: { type: "text", required: true, help: "The job's title" },
      postingUrl: { type: "url", help: "Where the posting is" },
      jobDescription: { type: "long", help: "The posting's text" },
      pageTarget: { type: "count", help: "Pages the resume should fit on" },
      template: { type: TEMPLATES, help: "How it looks. modern, unless you say otherwise" },
    },
    answers: "id, saved (what was given, long text cut short), page and url",
    example: `tailory application create --company "Lumen" --role "Staff engineer" --page-target 1 --job-description - <<'EOF'
You'll lead the team's checkout work.

We're looking for someone who's done this before.
EOF`,
  },
  "application get": {
    does: "One application: the job, what its resume leaves out and rewords, and the page fit",
    argument: "id",
    fields: { resume: { type: "switch", help: "Include the wording of the resume" } },
    answers: `the job's fields without the empty ones, tailoring, page, pendingChanges and url.
page is there while drafting. Later the resume is the one that was sent.
pendingChanges counts what waits for review: starting the application, each thing left out, put back
or reworded, and each detail set. Changes to the profile can wait too, and aren't counted.
A rewording has profileText if the profile's text changed after it was written`,
    example: "tailory application get <id>",
  },
  "application tailor": {
    does: "Choose and word what one application's resume prints",
    argument: "id",
    writes: "tailory application get <id>",
    fields: {
      pageTarget: { type: "count", clears: true, help: "Pages the resume should fit on" },
      autoFit: {
        type: "switch",
        off: true,
        help: "Let Tailory tighten the spacing to meet the page target. On from the start",
      },
      template: { type: TEMPLATES, help: "How it looks" },
      exclude: { type: "json", help: "[ids] of entries and bullets to leave out" },
      include: { type: "json", help: "[ids] to put back" },
      reword: {
        type: "json",
        help: "[{ itemId, field, text }], for this resume only. A bullet's field is text",
      },
      sectionOrder: { type: "json", help: "[sections], first to last" },
    },
    notes: `Only while drafting: a resume that was sent stays as it is.

Ids come from tailory profile get. These can be left out too: basics:summary, contact:email,
contact:phone, contact:url, contact:location, and contact:profile:<link id>.

An entry's lists are each left out or reworded like a bullet, with commas between: <entry id>:courses
for a school, <entry id>:roles and <entry id>:keywords for a project, and <entry id>:keywords for a
skill group or interest.

To reword the summary or the headline, or give this resume one the profile doesn't have, use the
itemId basics and the field summary or label. Rewording to the profile's own text takes the rewording
away. The profile never changes.

${SECTION_ORDER_NOTE}`,
    answers: "changed, page and url. staleRewordings counts those to look at with application get",
    example: `tailory application tailor <id> --page-target 1 --input - <<'EOF'
{
  "exclude": ["<entry id>", "contact:phone"],
  "reword": [{ "itemId": "<bullet id>", "field": "text", "text": "Led the team's checkout rebuild." }]
}
EOF`,
  },
  "application update": {
    does: "Record how an application is going, or correct its job details",
    argument: "id",
    writes: "tailory application get <id>",
    fields: {
      status: { type: STATUSES, help: "Where it stands" },
      outcome: { type: OUTCOMES, help: "How it ended. Needed to close it, and only then" },
      offer: {
        type: "switch",
        off: true,
        help: "An offer waits for the person's answer. Only while interviewing",
      },
      nextStep: {
        type: "text",
        clears: true,
        help: "What comes next, in a few words. A new one has no day without --next-step-at",
      },
      nextStepAt: {
        type: "date",
        clears: true,
        help: "The day of the next step, any day. Alone, it moves the step there is",
      },
      notes: { type: "long", help: "Your notes, in place of the ones there" },
      appliedAt: {
        type: "date",
        clears: true,
        help: "The day they applied. Set on leaving drafting if left out: today, or an earlier --closed-at",
      },
      closedAt: {
        type: "date",
        clears: true,
        help: "The day it closed. Set to today by --status closed if left out",
      },
      archived: { type: "switch", off: true, help: "Hide it from the board" },
      company: { type: "text", help: "Who is hiring" },
      role: { type: "text", help: "The job's title" },
      postingUrl: { type: "url", clears: true, help: "Where the posting is" },
      jobDescription: { type: "long", clears: true, help: "The posting's text" },
    },
    notes: `Leaving drafting keeps the resume as it prints then, with changes that still wait for review,
and later changes to the profile don't reach it. Moving it back to drafting lets go of that resume:
it follows the profile again, with its own tailoring.

The applied and closed dates are days, and can't be in the future. The closed date can't be before
the applied date. A date that was cleared stays empty until the application is moved to drafting or
reopened, and out again.

An application has one next step, such as "Interview" on a day or "Send the task" without one. The
board shows it, soonest first. Closing the application clears it, and a closed one can't have any.`,
    answers: "changed and url, and page while drafting",
    example: "tailory application update <id> --status closed --outcome declined",
  },
  "application export": {
    does: "Write an application's resume to a PDF or JSON Resume file",
    argument: "id",
    fields: EXPORT,
    answers: "path and format",
    example: "tailory application export <id> --output lumen.pdf",
  },
} as const satisfies Record<string, Command>;

export type CommandName = keyof typeof COMMANDS;

export type ServerCommand = Extract<CommandName, `profile ${string}` | `application ${string}`>;
export type LocalCommand = Exclude<CommandName, ServerCommand | "guide" | "help">;

export const COMMAND_NAMES = Object.keys(COMMANDS) as CommandName[];

export const isServerCommand = (name: string): name is ServerCommand =>
  /^(profile|application) /.test(name) && Object.hasOwn(COMMANDS, name);

/** `pageTarget` is typed `--page-target`. */
export const flagOf = (field: string) =>
  `--${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

export const jsonFields = ({ fields }: Command) =>
  Object.keys(fields).filter((name) => fields[name]?.type === "json");

/** The next step when nobody can say whether a command did its work. */
export const whenUnsure = (name: CommandName, id = "") => {
  const { writes }: Command = COMMANDS[name];
  return writes
    ? `Run \`${writes.replace("<id>", id)}\` to see whether the change was saved, before you send it again.`
    : "Run it again.";
};
