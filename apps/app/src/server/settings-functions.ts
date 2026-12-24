"use server";

// Server functions for Settings and the first-run screen.

import { agentPrompt, localCommand } from "../shared/agent-prompt";
import { version } from "../shared/runtime";
import { listApplications } from "./data";
import { isEmptyInstall } from "./settings";
import { asUser, getConfig } from "./state";

/** The message to give an agent, naming the command that runs this version of Tailory. */
export async function getAgentPrompt(): Promise<string> {
  return agentPrompt(localCommand(process.env, version));
}

export type DataInfo = { folder: string; applications: number };

/** What Settings › Data shows: the data folder, and how many applications erasing removes. */
export async function getDataInfo(): Promise<DataInfo> {
  const applications = listApplications(asUser()).length;
  return { folder: getConfig().dataDir, applications };
}

/** True on a fresh install: an empty profile and no applications. */
export async function isFirstRun(): Promise<boolean> {
  return isEmptyInstall(asUser());
}
