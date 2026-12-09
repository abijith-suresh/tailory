import type { Config } from "./config";

/**
 * How agents reach this Tailory. On your own computer they run its command line; on a server
 * they connect over MCP with OAuth.
 */
export type ConnectInfo =
  | { mode: "local"; command: string; prompt: string }
  | { mode: "server"; mcpUrl: string };

type Env = Record<string, string | undefined>;

/**
 * How to run `tailory` the way the person started it: `npx tailory@<version>` when npx started
 * it, so the agent runs the same version, and `tailory` for an installed copy.
 */
export const localCommand = (env: Env, version: string) =>
  env.npm_command === "exec" && version !== "0.0.0" ? `npx tailory@${version}` : "tailory";

/** What the person tells their agent. */
export const agentPrompt = (command: string) =>
  `Use Tailory for my resume and job applications. It runs on this computer: run \`${command} help\` to see its commands.`;

export const connectInfo = (
  config: Pick<Config, "mode" | "auth">,
  env: Env,
  version: string
): ConnectInfo => {
  if (config.mode === "server" && config.auth) {
    return { mode: "server", mcpUrl: `${config.auth.publicUrl}/mcp` };
  }
  const command = localCommand(env, version);
  return { mode: "local", command, prompt: agentPrompt(command) };
};
