import {
  type Application,
  dayOf,
  ENTRY_SECTIONS,
  indexProfileItems,
  isExcludable,
  RESUME_SECTION_KEYS,
  REWORDABLE_FIELDS,
  ResumeExportValidationError,
  type ResumeSchema,
  type Rewording,
  readProfileText,
  sameText,
  tidyWording,
  withOneWebsite,
} from "@tailory/core";
import { z } from "zod";

import { sameJson } from "../lib/edits";
import type { ExportedFile } from "../protocol";
import { COMMANDS, type Command, type Field, flagOf, type ServerCommand } from "../shared/commands";
import { Problem } from "../shared/runtime";
import {
  type ApplicationChanges,
  type ApplicationEdit,
  type ApplicationRecord,
  createApplication,
  type DataContext,
  DataError,
  getApplication,
  getProfile,
  listApplications,
  refuseSent,
  updateApplication,
  updateProfile,
} from "./data";
import { explainDataError } from "./db";
import { exportFile } from "./downloads";
import { compareProfiles, countItems, type EditedProfile, editProfile } from "./profile-edit";
import { basicsInput, either, inPlainWords, strict } from "./profile-input";
import { type FittedResume, fitApplicationResult, fitProfileResult } from "./render";
import { reviewApplication } from "./review";
import { getConfig, getDb } from "./state";

// The `tailory` commands that need the data (src/shared/commands.ts describes them). Every write
// acts as the agent, is logged with its name, waits for the person to keep or undo it, and answers
// with what it changed, how the page fits and the link to open.

export type ToolContext = {
  /** Where the web app is, without a trailing slash. */
  origin: string;
  /** The agent's name, for the change log. */
  agent: string;
};

const FIELDS = z.record(z.string(), z.unknown());
const IDS = z.array(z.string());

const JSON_FIELDS = {
  replace: FIELDS,
  basics: basicsInput,
  add: z.array(
    either(
      strict({ section: z.enum(ENTRY_SECTIONS), entry: FIELDS }),
      strict({ entryId: z.string(), bullet: z.string() })
    )
  ),
  change: z.array(strict({ id: z.string(), fields: FIELDS })),
  remove: IDS,
  sectionOrder: z.array(z.enum(RESUME_SECTION_KEYS)),
  exclude: IDS,
  include: IDS,
  reword: z.array(strict({ itemId: z.string(), field: z.string(), text: z.string() })),
};
type JsonFields = typeof JSON_FIELDS;

const typeOf = (name: string, { type }: Field): z.ZodType => {
  switch (type) {
    case "json":
      return JSON_FIELDS[name as keyof JsonFields];
    case "text":
      return z.string().trim().min(1, "can't be empty");
    case "long":
      return z.string();
    case "url":
      return z.url({
        protocol: /^https?$/,
        error: "must be a web address such as https://a.example",
      });
    case "date":
      return z
        .string()
        .refine((value) => dayOf(value) !== null, "must be a date such as 2026-11-26");
    case "count":
      return z.int("must be a whole number, 1 or more").min(1, "must be a whole number, 1 or more");
    case "switch":
      return z.boolean();
    default:
      return z.enum(type, `must be one of ${type.join(", ")}`);
  }
};

const schemaOf = ({ argument, fields }: Command) => {
  const shape: Record<string, z.ZodType> = argument ? { [argument]: z.string() } : {};
  for (const [name, field] of Object.entries(fields)) {
    if (field.local) continue;
    let type = typeOf(name, field);
    if (field.many) type = z.array(type);
    if (field.clears) type = type.nullable();
    shape[name] = field.required ? type : type.optional();
  }
  return strict(shape);
};

/** What `schemaOf` lets through, field by field. */
type ValueOf<Name, F> = F extends { type: "json" }
  ? z.infer<JsonFields[Name & keyof JsonFields]>
  : F extends { type: readonly (infer Word)[] }
    ? Word
    : F extends { type: "count" }
      ? number
      : F extends { type: "switch" }
        ? boolean
        : string;
type InputOf<Fields> = {
  [Name in keyof Fields as Fields[Name] extends { local: true } ? never : Name]:
    | (Fields[Name] extends { many: true }
        ? ValueOf<Name, Fields[Name]>[]
        : ValueOf<Name, Fields[Name]>)
    | (Fields[Name] extends { clears: true } ? null : never)
    | (Fields[Name] extends { required: true } ? never : undefined);
};
type Handlers = {
  [Name in ServerCommand]: (
    input: InputOf<(typeof COMMANDS)[Name]["fields"]> &
      ((typeof COMMANDS)[Name] extends { argument: "id" } ? { id: string } : unknown),
    context: ToolContext
  ) => object | Promise<object>;
};

const dataFor = ({ agent }: ToolContext): DataContext => ({
  db: getDb(),
  actor: { kind: "agent", client: agent },
});
const applicationUrl = ({ origin }: ToolContext, id: string) => `${origin}/applications/${id}`;

/** Without the fields that hold nothing: null, "", false and []. */
const withoutEmpty = (fields: object) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value && !(Array.isArray(value) && !value.length))
  );

/** A resume without its empty texts, lists and objects. It reads back as the same resume. */
const withoutBlanks = (resume: ResumeSchema): object =>
  JSON.parse(JSON.stringify(resume), (_, part) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) return part;
    const full = withoutEmpty(part);
    return Object.keys(full).length ? full : undefined;
  }) ?? {};

/** A next step by the names it is given by. */
const stepFields = (step: Application["nextStep"]) => ({
  nextStep: step?.text ?? null,
  nextStepAt: step?.at ?? null,
});

const summary = ({
  id,
  company,
  role,
  status,
  outcome,
  offer,
  archived,
  postingUrl,
  appliedAt,
  closedAt,
  nextStep,
  updatedAt,
}: ApplicationRecord) =>
  withoutEmpty({
    id,
    company,
    role,
    status,
    outcome,
    offer,
    archived,
    postingUrl,
    appliedAt,
    closedAt,
    ...stepFields(nextStep),
    updatedAt,
  });

const pageOf = ({ page }: FittedResume) => ({
  message: page.message,
  // Without a page target there is nothing to fit.
  ...(page.pageTarget !== null && { fits: page.fits }),
  pagesNeeded: page.pagesNeeded,
  ...(page.linesOver && { linesOver: page.linesOver }),
  lastPageFill: page.lastPageFill,
});

/**
 * How a write prints. The write is saved by now, so a page that can't be measured is a warning:
 * an error would have the agent do it again.
 */
const measure = async (print: () => Promise<FittedResume & { staleRewordings?: unknown[] }>) => {
  try {
    const fitted = await print();
    const stale = fitted.staleRewordings?.length;
    return { page: pageOf(fitted), ...(stale && { staleRewordings: stale }) };
  } catch (error) {
    return {
      warning: `Everything is saved, but the page couldn't be measured: ${(error as Error).message}`,
    };
  }
};

/** A resume that was sent can't be fitted any more, so nothing is said of its pages. */
const measureApplication = (tool: ToolContext, application: ApplicationRecord) =>
  application.sent
    ? {}
    : measure(async () => fitApplicationResult(getProfile(dataFor(tool)).resume, application));

/** The fields of an application, apart from the items it leaves out and rewords. */
const DETAILS = [
  "company",
  "role",
  "postingUrl",
  "jobDescription",
  "status",
  "outcome",
  "offer",
  "archived",
  "appliedAt",
  "closedAt",
  "nextStep",
  "notes",
  "sectionOrder",
  "templateId",
  "pageTarget",
  "autoFit",
] as const satisfies (keyof Application)[];

const shorten = (value: unknown) =>
  typeof value === "string" && value.length > 100 ? `${value.slice(0, 100)}…` : value;

/** The named fields as an answer gives them. */
const detailsOf = (application: Application, names: (typeof DETAILS)[number][]) =>
  Object.fromEntries(
    names.flatMap((name) =>
      name === "nextStep"
        ? Object.entries(stepFields(application.nextStep))
        : [[name === "templateId" ? "template" : name, shorten(application[name])]]
    )
  );

const wordingKey = ({ itemId, field }: Pick<Rewording, "itemId" | "field">) =>
  JSON.stringify([itemId, field]);

/** What is different in `after`: each field's new value, and the ids of the items it affects. */
const compareApplications = (before: Application, after: Application) => {
  const details = DETAILS.filter((name) => !sameJson(before[name], after[name]));
  const [old, now] = [before, after].map(
    ({ rewordings }) => new Map(rewordings.map((made) => [wordingKey(made), made]))
  ) as [Map<string, Rewording>, Map<string, Rewording>];
  const reworded = after.rewordings.filter((made) => !sameJson(made, old.get(wordingKey(made))));
  const dropped = before.rewordings.filter((made) => !now.has(wordingKey(made)));
  return {
    ...detailsOf(after, details),
    ...withoutEmpty({
      excluded: after.excluded.filter((id) => !before.excluded.includes(id)),
      included: before.excluded.filter((id) => !after.excluded.includes(id)),
      reworded: reworded.map(({ itemId }) => itemId),
      rewordingDropped: dropped.map(({ itemId }) => itemId),
    }),
  };
};

/** Changes an application, and answers with what is different now. */
const change = async (
  tool: ToolContext,
  id: string,
  changes: ApplicationChanges | ApplicationEdit
) => {
  const ctx = dataFor(tool);
  const before = getApplication(ctx, id); // Nothing else runs between this and the write.
  const after = updateApplication(ctx, id, changes);
  return {
    changed: compareApplications(before, after),
    ...(await measureApplication(tool, after)),
    url: applicationUrl(tool, id),
  };
};

const runExport = async (applicationId: string | null, format = "pdf"): Promise<ExportedFile> => {
  try {
    const { name, body } = await exportFile(applicationId, format === "json" ? "json" : "pdf");
    return { name, base64: body.toString("base64") };
  } catch (error) {
    if (!(error instanceof ResumeExportValidationError)) throw error;
    const { message } = error;
    throw new Problem(
      "input",
      message,
      "Fill in the profile first: `tailory help profile update`."
    );
  }
};

const HANDLERS: Handlers = {
  "profile get": (_, tool) => {
    const { resume, updatedAt } = getProfile(dataFor(tool));
    return { profile: withoutBlanks(resume), updatedAt };
  },

  "profile update": async (input, tool) => {
    const ctx = dataFor(tool);
    let report: Omit<EditedProfile, "resume"> = { added: [], ignoredFields: [] };
    const { resume: before } = getProfile(ctx); // Nothing else runs between this and the write.
    const { resume } = updateProfile(
      ctx,
      (current) => {
        const { resume, ...rest } = editProfile(current, input);
        report = rest;
        // Only where the agent wrote the website or a link: what the person typed stays.
        const addresses = ({ basics }: typeof current) => [basics.url, basics.profiles];
        return sameJson(addresses(current), addresses(resume))
          ? resume
          : { ...resume, basics: withOneWebsite(resume.basics) };
      },
      input.replace ? "Replaced the profile" : "Updated the profile"
    );
    return {
      changed: compareProfiles(before, resume),
      ...withoutEmpty({ newIds: report.added, ignoredFields: report.ignoredFields }),
      ...countItems(resume),
      ...(await measure(() => fitProfileResult(resume))),
      url: `${tool.origin}/profile`,
    };
  },

  "profile export": ({ format }) => runExport(null, format),

  "application list": ({ search, status, archived = "exclude" }, tool) => ({
    applications: listApplications(dataFor(tool), {
      search,
      status,
      archived: archived === "include" ? undefined : archived === "only",
    }).map(summary),
  }),

  "application create": async ({ template, ...details }, tool) => {
    const given = { ...details, templateId: template };
    const record = createApplication(dataFor(tool), given);
    const names = DETAILS.filter((name) => given[name as keyof typeof given] !== undefined);
    return {
      id: record.id,
      saved: detailsOf(record, names),
      ...(await measureApplication(tool, record)),
      url: applicationUrl(tool, record.id),
    };
  },

  "application get": async ({ id, resume: whole }, tool) => {
    const ctx = dataFor(tool);
    const application = getApplication(ctx, id);
    const { resume: profile } = getProfile(ctx);
    const fitted = await fitApplicationResult(profile, application);
    const items = indexProfileItems(profile);
    const stale = new Set(fitted.staleRewordings.map(wordingKey));
    const { jobDescription, notes, createdAt } = application;
    return {
      ...summary(application),
      ...withoutEmpty({ jobDescription, notes, createdAt }),
      tailoring: {
        excluded: application.excluded.filter((id) => isExcludable(items.get(id))),
        rewordings: application.rewordings.flatMap(({ itemId, field, text }) => {
          const profileText = readProfileText(items, itemId, field);
          if (profileText === null) return [];
          return [
            {
              itemId,
              field,
              text,
              ...(stale.has(wordingKey({ itemId, field })) && { profileText }),
            },
          ];
        }),
        sectionOrder: application.sectionOrder,
        template: application.templateId,
        pageTarget: application.pageTarget,
        autoFit: application.autoFit,
      },
      ...(whole && { resume: withoutBlanks(fitted.resume) }),
      ...(!application.sent && { page: pageOf(fitted) }),
      pendingChanges: reviewApplication(ctx, id).length,
      url: applicationUrl(tool, id),
    };
  },

  "application tailor": ({ id, ...input }, tool) =>
    // Worked out inside the write, so it adds to a tick made in the browser meanwhile.
    change(tool, id, (current, profile) => {
      refuseSent(current);
      return { changes: tailoringChanges(profile, current, input) };
    }),

  "application update": ({ id, ...changes }, tool) => change(tool, id, changes),

  "application export": ({ id, format }) => runExport(id, format),
};

/** A field of the input that doesn't fit, by the name it was given by. */
const describeIssue = (command: Command, { path, message }: z.core.$ZodIssue) => {
  const field = command.fields[String(path[0])];
  if (field && field.type !== "json") return `${flagOf(String(path[0]))} ${message}.`;
  return path.length ? `${z.core.toDotPath(path)}: ${message}` : message;
};

const checkInput = (name: ServerCommand, input: unknown) => {
  const command: Command = COMMANDS[name];
  const { data, error } = schemaOf(command).safeParse(input, { error: inPlainWords });
  if (!error) return data;
  const issues = error.issues.map((issue) => describeIssue(command, issue));
  throw new Problem(
    "input",
    issues.join("\n"),
    `Run \`tailory help ${name}\` for what it takes. Nothing was changed.`
  );
};

/** Runs one command as the agent. Throws a Problem for anything the agent or person can fix. */
export const runTool = async (
  name: ServerCommand,
  input: unknown,
  tool: ToolContext
): Promise<object> => {
  const handler = HANDLERS[name] as (input: unknown, tool: ToolContext) => object;
  const checked = checkInput(name, input);
  try {
    return await handler(checked, tool);
  } catch (error) {
    if (error instanceof DataError) {
      if (error.code === "sent") {
        const { id } = checked as { id: string };
        throw new Problem(
          "input",
          "This resume was sent, so it stays as it is. Nothing was changed.",
          `If the person wants to change it, move it back to drafting first: \`tailory application update ${id} --status drafting\`. It then follows the profile again, with its own tailoring.`
        );
      }
      throw error.code === "not_found"
        ? new Problem(
            "not-found",
            `${error.message}.`,
            "Run `tailory application list --archived include` for the ids."
          )
        : new Problem("input", error.message, `Run \`tailory help ${name}\` for what it takes.`);
    }
    // Such as a full disk.
    throw explainDataError(error, getConfig().dataDir) ?? error;
  }
};

const unknownItem = (message: string) =>
  new Problem("not-found", message, "Run `tailory profile get` for the ids.");

type TailorInput = Partial<InputOf<(typeof COMMANDS)["application tailor"]["fields"]>>;

/** Turns `application tailor`'s input into application changes, refusing ids the profile lacks. */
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
      throw unknownItem(`Nothing in the profile has the id ${unknown.join(", ")}.`);
    }
    const both = (input.exclude ?? []).filter((id) => input.include?.includes(id));
    if (both.length) {
      throw new Problem(
        "input",
        `In both exclude and include: ${both.join(", ")}.`,
        "Give each id in one of the two."
      );
    }
    const excluded = new Set(current.excluded);
    for (const id of input.exclude ?? []) excluded.add(id);
    for (const id of input.include ?? []) excluded.delete(id);
    changes.excluded = [...excluded];
  }

  if (input.reword) {
    const rewordings = new Map<string, Rewording>(
      current.rewordings.map((rewording) => [wordingKey(rewording), rewording])
    );
    for (const { itemId, field, text: typed } of input.reword) {
      const item = items.get(itemId);
      if (!item) throw unknownItem(`Nothing in the profile has the id ${itemId}.`);
      const profileText = readProfileText(items, itemId, field);
      if (profileText === null) {
        const fields = (REWORDABLE_FIELDS[item.kind] as readonly string[]).join(", ");
        const line = `${itemId}:${field}`;
        throw new Problem(
          "input",
          `"${field}" of ${itemId} can't be reworded.`,
          items.has(line)
            ? `It is a line of its own: give itemId "${line}" and field "text".`
            : fields
              ? `Rewordable fields: ${fields}. Others change only in the profile, for every application.`
              : "Leave it out with exclude instead."
        );
      }
      const text = tidyWording(item, typed);
      if (!text) {
        throw new Problem(
          "input",
          `"${field}" of ${itemId} can't be reworded to nothing.`,
          item.kind === "highlight" || item.kind === "list"
            ? `To leave it out, give "${itemId}" in exclude.`
            : "Give it some text."
        );
      }
      const key = wordingKey({ itemId, field });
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
