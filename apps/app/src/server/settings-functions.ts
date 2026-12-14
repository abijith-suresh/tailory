"use server";

// Server functions for Settings and the first-run screen.

import { agentPrompt, localCommand } from "./connect";
import { listApplications } from "./data";
import { asUser, getConfig } from "./runtime";
import { isEmptyInstall } from "./settings";

declare const __TAILORY_VERSION__: string;

/** The message to give an agent, naming the command that runs this version of Tailory. */
export async function getAgentPrompt(): Promise<string> {
  const version = typeof __TAILORY_VERSION__ === "string" ? __TAILORY_VERSION__ : "0.0.0";
  return agentPrompt(localCommand(process.env, version));
}

export type DataInfo = { folder: string; applications: number };

/** What Settings › Data shows: the data folder, and how many applications erasing removes. */
export async function getDataInfo(): Promise<DataInfo> {
  const applications = (await listApplications(await asUser())).length;
  return { folder: getConfig().dataDir, applications };
}

/** True on a fresh install: an empty profile and no applications. */
export async function isFirstRun(): Promise<boolean> {
  return isEmptyInstall(await asUser());
}
