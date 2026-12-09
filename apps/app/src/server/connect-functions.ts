"use server";

// Server functions for Settings › Agents.

import { type ConnectInfo, connectInfo } from "./connect";
import { type AgentActivity, getLastToolCall } from "./data";
import { getConfig, getDatabase } from "./runtime";
import { requireViewer } from "./session";

declare const __TAILORY_VERSION__: string;

/** How agents reach this Tailory. */
export async function getConnectInfo(): Promise<ConnectInfo> {
  await requireViewer();
  const version = typeof __TAILORY_VERSION__ === "string" ? __TAILORY_VERSION__ : "0.0.0";
  return connectInfo(getConfig(), process.env, version);
}

/**
 * The last tool call the caller's agent made (client name, tool, time), or null when none has
 * yet. Settings › Agents polls it to check a connection.
 */
export async function getAgentConnection(): Promise<{ lastCall: AgentActivity | null }> {
  const viewer = await requireViewer();
  const { db } = await getDatabase();
  return { lastCall: await getLastToolCall({ db, userId: viewer.id }) };
}
