import {
  APPLICATION_OUTCOMES,
  APPLICATION_STATUSES,
  type Application,
  CONTACT_KEYS,
  ENTRY_SECTIONS,
  type ItemKind,
  indexProfileItems,
  isExcludable,
  RESUME_SECTION_KEYS,
  REWORDABLE_FIELDS,
  type ResumeSchema,
  type Rewording,
  readProfileText,
  resolveApplication,
  SUMMARY_KEY,
  sameText,
  TEMPLATE_IDS,
  tidyWording,
  validateResumeForExport,
} from "@tailory/core";
import { z } from "zod";

import type { Operation } from "../protocol";
import {
  type ApplicationChanges,
  type ApplicationRecord,
  createApplication,
  type DataContext,
  DataError,
  getApplication,
  getProfile,
  listApplications,
  updateApplication,
  updateProfile,
} from "./data";
import { explainDataError } from "./db";
import { createDownloadLink } from "./downloads";
import { countItems, type EditedProfile, editProfile, ProfileEditError } from "./profile-edit";
import { basicsInput, either, strict } from "./profile-input";
import { type FittedResume, fitApplicationResult, fitProfileResult } from "./render";
import { reviewApplication } from "./review";
import { getConfig, getDb } from "./state";

// The resume tools an agent gets, as `tailory` commands on this computer
// (src/client/commands.ts). Every write acts as the agent, is logged with its name, waits in the
// change log for the person to keep or undo it, and answers with the page result and the link to
// open in the web app.

export type ToolContext = {
  /** Where the web app is, without a trailing slash. */
  origin: string;
  /** The agent's name, for the change log. */
  agent: string;
};

/** A tool's answer: a short line for the agent to read, then the same facts as JSON. */
const reply = (text: string, structured: Record<string, unknown>) =>
  `${text}\n${JSON.stringify(structured)}`;

/** What a tool is: the agent reads the description, and the input is checked against the schema. */
export type ToolSpec = {
  description: string;
  inputSchema: z.ZodObject;
};

/** Takes each tool as it is defined. */
type RegisterTool = (
  name: Operation,
  spec: ToolSpec,
  // biome-ignore lint/suspicious/noExplicitAny: each tool's handler takes its own schema's shape
  handler: (input: any) => Promise<string>
) => void;

/** An error the agent can act on. The command line prints it and exits with 1. */
export class ToolError extends Error {}

const run = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DataError) {
      throw new ToolError(
        error.code === "not_found"
          ? `${error.message}. Call list-applications for the ids you can use.`
          : error.message
      );
    }
    if (error instanceof ProfileEditError) throw new ToolError(error.message);
    throw error;
  }
};

const label = (application: Pick<Application, "company" | "role">) =>
  [application.company, application.role].filter(Boolean).join(", ") || "the application";

/**
 * How a write prints. The write is saved by now, so a page that can't be measured is a warning:
 * an error would have the agent do it again.
 */
const measure = async <T extends FittedResume>(changed: boolean, print: () => Promise<T>) => {
  try {
    const fitted = await print();
    return { fitted, page: fitted.page };
  } catch (error) {
    const saved = changed ? " The change is saved; don't make it again." : "";
    const warning = `Couldn't measure the page: ${(error as Error).message}.${saved}`;
    return { fitted: null, page: null, warning };
  }
};

const pageMessage = (fitted: FittedResume | null) =>
  fitted?.page.message ?? "the page couldn't be measured";

const ENTRY_SECTION = z.enum(ENTRY_SECTIONS);
const STATUS = z.enum(APPLICATION_STATUSES);
const OUTCOME = z.enum(APPLICATION_OUTCOMES);
const TEMPLATE = z.enum(TEMPLATE_IDS);
const PAGE_TARGET = z.number().int().min(1).nullable();
const NAME = z.string().trim().min(1);
const DATE = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), "must be a date such as 2026-11-26")
  .nullable();
const FIELDS = z.record(z.string(), z.unknown());

const describeItemFields = (kind: ItemKind) =>
  (REWORDABLE_FIELDS[kind] as readonly string[]).join(", ");

const registerResumeTools = (register: RegisterTool, tool: ToolContext) => {
  const data = (): DataContext => ({
    db: getDb(),
    actor: { kind: "agent", client: tool.agent },
  });

  const applicationUrl = (id: string) => `${tool.origin}/applications/${id}`;
  const profileUrl = `${tool.origin}/profile`;

  const summary = (application: ApplicationRecord) => ({
    id: application.id,
    company: application.company,
    role: application.role,
    status: application.status,
    outcome: application.outcome,
    offer: application.offer,
    archived: application.archived,
    statusChangedAt: application.statusChangedAt,
    postingUrl: application.postingUrl,
    createdAt: application.createdAt,
    appliedAt: application.appliedAt,
    closedAt: application.closedAt,
    updatedAt: application.updatedAt,
    url: applicationUrl(application.id),
  });

  /**
   * The answer to every application write: what it is now, whether that is new, and how it prints.
   */
  const afterWrite = async (done: string, application: ApplicationRecord, changed = true) => {
    const { fitted, ...page } = await measure(changed, async () => {
      const { resume } = getProfile(data());
      return fitApplicationResult(resume, application);
    });
    const url = applicationUrl(application.id);
    const said = changed ? done : `Nothing changed in ${label(application)}`;
    return reply(`${said}: ${pageMessage(fitted)}. ${url}`, {
      changed,
      application: summary(application),
      ...page,
      staleRewordings: fitted?.staleRewordings.length ?? null,
      url,
    });
  };

  register(
    "get_profile",
    {
      description:
        "The user's profile: their whole career history in JSON Resume shape. Every entry and bullet has an id; use the ids with update_profile and tailor_application.",
      inputSchema: strict({}),
    },
    () =>
      run(async () => {
        const { resume, updatedAt } = getProfile(data());
        const { entries, bullets } = countItems(resume);
        return reply(`Profile: ${entries} entries, ${bullets} bullets.`, {
          profile: resume,
          updatedAt,
        });
      })
  );

  register(
    "update_profile",
    {
      description: [
        "Edits the profile. All edits apply together, in this order, or none do:",
        "replace: a whole JSON Resume, or the profile as get_profile returns it; what is the same keeps its id, and ignoredFields lists what Tailory doesn't keep;",
        "basics: fields merged into basics (name, label, email, phone, url, summary, location, profiles); a profile link's network is read from its URL;",
        "add: new entries { section, entry } or new bullets { entryId, bullet };",
        "change: { id, fields } merges fields into an entry, or { id, fields: { text } } rewords a bullet;",
        "remove: entry or bullet ids;",
        "sectionOrder: the profile's section order, first to last, which new applications start from.",
        "Returns the ids of what was added. Applications follow the profile: removed items leave them too. changed is false when nothing did.",
      ].join(" "),
      inputSchema: strict(
        {
          replace: FIELDS.optional().describe("A whole JSON Resume document"),
          basics: basicsInput.optional(),
          add: z
            .array(
              either(
                strict({ section: ENTRY_SECTION, entry: FIELDS }),
                strict({ entryId: z.string(), bullet: z.string() })
              )
            )
            .optional(),
          change: z.array(strict({ id: z.string(), fields: FIELDS })).optional(),
          remove: z.array(z.string()).optional(),
          sectionOrder: z.array(z.enum(RESUME_SECTION_KEYS)).optional(),
        },
        " A whole JSON Resume goes in replace."
      ),
    },
    (input) =>
      run(async () => {
        let report: Omit<EditedProfile, "resume"> = { added: [], ignoredFields: [] };
        const { changed, ...record } = updateProfile(
          data(),
          (current) => {
            const { resume, ...rest } = editProfile(current, input);
            report = rest;
            return resume;
          },
          input.replace ? "Replaced the profile" : "Updated the profile"
        );
        const { fitted, ...page } = await measure(changed, () => fitProfileResult(record.resume));
        const { entries, bullets } = countItems(record.resume);
        const said = changed ? "Profile saved" : "Nothing changed in the profile";
        const ignored = report.ignoredFields.length
          ? ` Left out, as Tailory doesn't keep them: ${report.ignoredFields.join(", ")}.`
          : "";
        return reply(
          `${said}, ${entries} entries and ${bullets} bullets: ${pageMessage(fitted)}.${ignored} ${profileUrl}`,
          {
            changed,
            ...report,
            entries,
            bullets,
            ...page,
            updatedAt: record.updatedAt,
            url: profileUrl,
          }
        );
      })
  );

  register(
    "list_applications",
    {
      description:
        "The user's applications, most recently changed first. Archived ones are left out unless archived is include or only.",
      inputSchema: strict({
        status: z.array(STATUS).optional().describe("Only these statuses"),
        archived: z.enum(["exclude", "include", "only"]).default("exclude"),
        query: z.string().optional().describe("Text the company or role contains"),
      }),
    },
    ({ status, archived, query }) =>
      run(async () => {
        const applications = listApplications(data(), {
          status,
          archived: archived === "include" ? undefined : archived === "only",
          search: query,
        });
        const count = applications.length;
        return reply(`${count} application${count === 1 ? "" : "s"}.`, {
          applications: applications.map(summary),
        });
      })
  );

  register(
    "create_application",
    {
      description:
        "Starts an application for a job, drafting, with a resume that keeps the whole profile. Then cut it down with tailor_application.",
      inputSchema: strict({
        company: NAME,
        role: NAME,
        postingUrl: z.string().url().optional(),
        jobDescription: z
          .string()
          .optional()
          .describe("The posting's text, kept with the application"),
        pageTarget: PAGE_TARGET.optional().describe("Pages the resume should fit on"),
        template: TEMPLATE.optional(),
      }),
    },
    ({ template, ...details }) =>
      run(async () => {
        const record = createApplication(data(), { ...details, templateId: template });
        return afterWrite(`Created ${label(record)} (${record.id})`, record);
      })
  );

  register(
    "get_application",
    {
      description:
        "One application: the job details, the tailoring, the resume as it will print, rewordings whose profile text changed since, and the page result.",
      inputSchema: strict({ id: z.string() }),
    },
    ({ id }) =>
      run(async () => {
        const ctx = data();
        const application = getApplication(ctx, id);
        const { resume: profile } = getProfile(ctx);
        const fitted = await fitApplicationResult(profile, application);
        const items = indexProfileItems(profile);
        const url = applicationUrl(id);
        return reply(
          `${label(application)}, ${application.status}: ${fitted.page.message}. ${url}`,
          {
            application: {
              ...summary(application),
              jobDescription: application.jobDescription,
              notes: application.notes,
            },
            tailoring: {
              excluded: application.excluded.filter((id) => isExcludable(items.get(id))),
              rewordings: application.rewordings
                .filter(({ itemId, field }) => readProfileText(items, itemId, field) !== null)
                .map(({ itemId, field, text }) => ({ itemId, field, text })),
              sectionOrder: application.sectionOrder,
              template: application.templateId,
              pageTarget: application.pageTarget,
              autoFit: application.autoFit,
            },
            resume: fitted.resume,
            staleRewordings: fitted.staleRewordings.map((rewording) => ({
              itemId: rewording.itemId,
              field: rewording.field,
              text: rewording.text,
              profileText: readProfileText(items, rewording.itemId, rewording.field),
            })),
            page: fitted.page,
            pendingChanges: reviewApplication(ctx, id).length,
            url,
          }
        );
      })
  );

  register(
    "tailor_application",
    {
      description: [
        "Tailors an application's resume. exclude/include take profile entry or bullet ids,",
        `contact keys (${Object.values(CONTACT_KEYS).join(", ")}, contact:profile:<link id>) and ${SUMMARY_KEY}.`,
        "An entry's courses, and a project's roles and keywords, are lines too, with the ids <entry id>:courses, <project id>:roles and <project id>:keywords; the text of each is its list, comma-separated.",
        "reword sets this application's wording for one field of an item (a bullet's field is text; 'basics' is the item for summary and label); rewording to the profile's own text drops the rewording.",
        "sectionOrder lists sections first to last; the rest follow.",
        "pageTarget is pages to fit on (null for none); autoFit lets Tailory tighten spacing to meet it, at the smallest density that fits.",
        "Answers with the page result (pagesNeeded, linesOver, lastPageFill, density): fix overflow by leaving out or shortening lines.",
        "The user reviews each change: it shows as pending until they keep or undo it.",
      ].join(" "),
      inputSchema: strict({
        id: z.string(),
        exclude: z.array(z.string()).optional(),
        include: z.array(z.string()).optional(),
        reword: z
          .array(strict({ itemId: z.string(), field: z.string(), text: z.string() }))
          .optional(),
        sectionOrder: z.array(z.enum(RESUME_SECTION_KEYS)).optional(),
        template: TEMPLATE.optional(),
        pageTarget: PAGE_TARGET.optional(),
        autoFit: z.boolean().optional(),
      }),
    },
    (input) =>
      run(async () => {
        // Worked out inside the write, so it adds to a tick made in the browser meanwhile.
        const { changed, ...record } = updateApplication(data(), input.id, (current, profile) => ({
          changes: tailoringChanges(profile, current, input),
        }));
        return afterWrite(`Tailored ${label(record)}`, record, changed);
      })
  );

  register(
    "update_application",
    {
      description: [
        "Changes an application's status, notes, dates, job details, or archives it.",
        "Statuses: drafting, applied, interviewing, closed. Closing needs an outcome (accepted, declined, rejected, withdrawn).",
        "An offer waiting on an answer stays interviewing with offer: true; accepting or declining closes it.",
        "Moving status keeps appliedAt and closedAt in step unless you give them.",
      ].join(" "),
      inputSchema: strict({
        id: z.string(),
        status: STATUS.optional(),
        outcome: OUTCOME.optional().describe(
          "How it ended; needed with status closed, and only then"
        ),
        offer: z
          .boolean()
          .optional()
          .describe("An offer waiting on the user's answer; only while interviewing"),
        notes: z.string().optional(),
        appliedAt: DATE.optional(),
        closedAt: DATE.optional(),
        archived: z.boolean().optional(),
        company: NAME.optional(),
        role: NAME.optional(),
        postingUrl: z.string().url().nullable().optional(),
        jobDescription: z.string().nullable().optional(),
      }),
    },
    ({ id, ...changes }) =>
      run(async () => {
        const { changed, ...record } = updateApplication(data(), id, changes);
        const where =
          record.status === "closed"
            ? `closed (${record.outcome})`
            : record.offer
              ? `${record.status}, with an offer`
              : record.status;
        const state = record.archived ? `${where}, archived` : where;
        return afterWrite(`${label(record)} is ${state}`, record, changed);
      })
  );

  register(
    "export_resume",
    {
      description:
        "A download link for an application's resume, or the profile's when applicationId is left out, as a PDF or a JSON Resume file. The link opens in a browser on this computer for an hour while Tailory runs; give it to the user.",
      inputSchema: strict({
        applicationId: z.string().optional(),
        format: z.enum(["pdf", "json"]).default("pdf"),
      }),
    },
    ({ applicationId, format }) =>
      run(async () => {
        const ctx = data();
        const application = applicationId ? getApplication(ctx, applicationId) : null;
        const { resume: profile } = getProfile(ctx);
        const printed = resolveApplication(
          profile,
          application ?? { excluded: [], rewordings: [] }
        );
        const validation = validateResumeForExport(printed.resume);
        if (!validation.ok) throw new ToolError(validation.message ?? "Nothing to export yet.");
        const link = createDownloadLink(tool.origin, {
          applicationId: application?.id ?? null,
          format,
        });
        const what = application ? label(application) : "the profile";
        return reply(`${format.toUpperCase()} of ${what}: ${link.url}`, {
          ...link,
          format,
          applicationId: application?.id ?? null,
        });
      })
  );
};

type Tool = { spec: ToolSpec; handler: (input: unknown) => Promise<string> };

/** The tools, in the order help lists them. */
export const resumeTools = (context: ToolContext): Map<string, Tool> => {
  const tools = new Map<string, Tool>();
  registerResumeTools((name, spec, handler) => tools.set(name, { spec, handler }), context);
  return tools;
};

/** get_profile is typed as get-profile on the command line. */
export const commandName = (tool: string) => tool.replaceAll("_", "-");

/** Runs one tool as the agent. Throws ToolError for anything the agent or the person can fix. */
export const runTool = async (name: string, input: unknown, context: ToolContext) => {
  const tool = resumeTools(context).get(name);
  if (!tool) throw new ToolError(`There is no command ${commandName(name)}. Run tailory help.`);
  const parsed = tool.spec.inputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    throw new ToolError(
      `The input for ${commandName(name)} doesn't fit:\n${z.prettifyError(parsed.error)}\nRun tailory help ${commandName(name)} for its input.`
    );
  }
  try {
    return await tool.handler(parsed.data);
  } catch (error) {
    // Such as a full disk.
    const problem = explainDataError(error, getConfig().dataDir);
    throw problem ? new ToolError(problem.message) : error;
  }
};

type TailorInput = {
  exclude?: string[];
  include?: string[];
  reword?: { itemId: string; field: string; text: string }[];
  sectionOrder?: ApplicationChanges["sectionOrder"];
  template?: ApplicationChanges["templateId"];
  pageTarget?: number | null;
  autoFit?: boolean;
};

/** Turns tailor_application's input into application changes, refusing ids the profile lacks. */
export const tailoringChanges = (
  profile: ResumeSchema,
  current: Application,
  input: TailorInput
): ApplicationChanges => {
  const items = indexProfileItems(profile);
  const changes: ApplicationChanges = {};

  if (input.exclude || input.include) {
    const unknown = [...(input.exclude ?? []), ...(input.include ?? [])].filter(
      (id) => !isExcludable(items.get(id))
    );
    if (unknown.length) {
      throw new ToolError(
        `Not profile entry, bullet or contact keys: ${unknown.join(", ")}. Call get-profile for the ids.`
      );
    }
    const both = (input.exclude ?? []).filter((id) => input.include?.includes(id));
    if (both.length) throw new ToolError(`Both excluded and included: ${both.join(", ")}.`);
    const excluded = new Set(current.excluded);
    for (const id of input.exclude ?? []) excluded.add(id);
    for (const id of input.include ?? []) excluded.delete(id);
    changes.excluded = [...excluded];
  }

  if (input.reword) {
    const rewordings = new Map<string, Rewording>(
      current.rewordings.map((rewording) => [
        `${rewording.itemId}\u0000${rewording.field}`,
        rewording,
      ])
    );
    for (const { itemId, field, text: typed } of input.reword) {
      const item = items.get(itemId);
      if (!item)
        throw new ToolError(`No profile item has id "${itemId}". Call get-profile for the ids.`);
      const profileText = readProfileText(items, itemId, field);
      if (profileText === null) {
        throw new ToolError(
          `"${field}" can't be reworded on "${itemId}"; its fields are: ${describeItemFields(item.kind)}.`
        );
      }
      const text = tidyWording(item, typed);
      if (!text) {
        const leaveOut =
          item.kind === "highlight" || item.kind === "list"
            ? ` To leave the line out, use exclude: ["${itemId}"].`
            : "";
        throw new ToolError(`Can't reword "${field}" on "${itemId}" to nothing.${leaveOut}`);
      }
      const key = `${itemId}\u0000${field}`;
      if (sameText(text, profileText)) rewordings.delete(key);
      else rewordings.set(key, { itemId, field, text, baseText: profileText });
    }
    changes.rewordings = [...rewordings.values()];
  }

  if (input.sectionOrder) changes.sectionOrder = input.sectionOrder;
  if (input.template) changes.templateId = input.template;
  if (input.pageTarget !== undefined) changes.pageTarget = input.pageTarget;
  if (input.autoFit !== undefined) changes.autoFit = input.autoFit;
  return changes;
};
