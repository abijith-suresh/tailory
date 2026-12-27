"use server";

// Server functions for Settings and the first-run screen.

import type { ExportSummary } from "../lib/restore";
import { agentPrompt, localCommand } from "../shared/agent-prompt";
import { version } from "../shared/runtime";
import { holdsNothing, listApplications, readReplaced } from "./data";
import { summarizeExport } from "./restore";
import { isEmptyInstall } from "./settings";
import { asUser, getConfig, getDb } from "./state";

/** The message to give an agent, naming the command that runs this version of Tailory. */
export async function getAgentPrompt(): Promise<string> {
  return agentPrompt(localCommand(process.env, version));
}

/** The version that is running, in full. */
export async function getVersion(): Promise<string> {
  return version;
}

export type DataInfo = {
  folder: string;
  applications: number;
  /** What the last restore replaced, to undo it. */
  replaced: ExportSummary | null;
  /** Nothing here for an undo to keep in turn. */
  empty: boolean;
};

/**
 * What Settings › Data shows: the data folder, how many applications erasing removes, and what
 * undoing a restore brings back.
 */
export async function getDataInfo(): Promise<DataInfo> {
  const applications = listApplications(asUser()).length;
  const replaced = readReplaced(getDb());
  return {
    folder: getConfig().dataDir,
    applications,
    replaced: replaced && summarizeExport(replaced),
    empty: holdsNothing(getDb()),
  };
}

/** True on a fresh install: an empty profile and no applications. */
export async function isFirstRun(): Promise<boolean> {
  return isEmptyInstall(asUser());
}
