// Applications as they print, for the web app's pages. A print is kept by what it prints from, so a
// page that updates itself prints only what changed: moving a card or writing notes prints nothing.

import { createHash } from "node:crypto";
import { setImmediate } from "node:timers/promises";
import {
  type Application,
  ResumeExportValidationError,
  type ResumeSchema,
  resolveApplication,
} from "@tailory/core";

import { fitApplicationResult, type PageResult, printApplication } from "./render";

/** Differs whenever the application prints differently. */
export const printKey = (profile: ResumeSchema, application: Application): string => {
  const { resume } = resolveApplication(profile, application);
  const { templateId, sectionOrder, pageTarget, autoFit } = application;
  return createHash("sha256")
    .update(JSON.stringify([resume, templateId, sectionOrder, pageTarget, autoFit]))
    .digest("base64url");
};

export type Print = {
  /** The application's own resume: the profile without what it leaves out, in its wording. */
  resume: ResumeSchema;
  page: PageResult;
  /** Base64, or null when there is nothing to print. */
  pdf: string | null;
  /** Why there is no PDF, in words. */
  problem: string | null;
};

const print = async (
  profile: ResumeSchema,
  application: Application,
  pause?: () => Promise<unknown>
): Promise<Print> => {
  try {
    const { resume, page, pdf } = await printApplication(profile, application, pause);
    return { resume, page, pdf: Buffer.from(pdf).toString("base64"), problem: null };
  } catch (error) {
    if (!(error instanceof ResumeExportValidationError)) throw error;
    const { resume, page } = await fitApplicationResult(profile, application);
    return { resume, page, pdf: null, problem: error.message };
  }
};

const KEPT = 200;
const prints = new Map<string, Print>();

const keep = async (key: string, make: () => Promise<Print>) => {
  const kept = prints.get(key) ?? (await make());
  // Back to the end, so the one that goes is the one used longest ago.
  prints.delete(key);
  prints.set(key, kept);
  if (prints.size > KEPT) prints.delete(prints.keys().next().value as string);
  return kept;
};

/** The application as it prints. */
export const printed = (profile: ResumeSchema, application: Application): Promise<Print> =>
  keep(printKey(profile, application), () => print(profile, application));

let queue: Promise<unknown> = Promise.resolve();

/**
 * The same, for the board, which can ask for dozens at once. They print one by one, and between
 * layouts whatever else came in goes first, so that a command never waits for the board.
 */
export const printedInTurn = (profile: ResumeSchema, application: Application): Promise<Print> => {
  const turn = queue.then(() =>
    keep(printKey(profile, application), () => print(profile, application, () => setImmediate()))
  );
  queue = turn.catch(() => {});
  return turn;
};
