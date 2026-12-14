import { type Config, resolveConfig } from "./config";
import type { DataContext } from "./data/context";
import { type Database, openDatabase } from "./db";

// The running server's config and database. `tailory` (src/main.ts) sets them before it takes
// requests. Under `vite dev` nothing sets them, so they come from the environment on first use.
// State lives on globalThis so dev reloads of this module don't open the database twice.

type Runtime = {
  config?: Config;
  database?: Promise<Database>;
  /** The key `tailory` commands send to this server; see src/server/agent-cli.ts. */
  agentKey?: string;
};

const key = Symbol.for("tailory.runtime");
const runtime = (): Runtime => ((globalThis as { [key]?: Runtime })[key] ??= {});

export const setRuntime = (config: Config, database: Database) => {
  const state = runtime();
  state.config = config;
  state.database = Promise.resolve(database);
};

/** The key commands must send. Unset means commands can't reach this server. */
export const setAgentKey = (key: string) => {
  runtime().agentKey = key;
};

export const getAgentKey = (): string | undefined => runtime().agentKey;

/** Forgets the running server's state. For tests. */
export const resetRuntime = () => {
  (globalThis as { [key]?: Runtime })[key] = {};
};

export const getConfig = (): Config => (runtime().config ??= resolveConfig(process.env));

export const getDatabase = (): Promise<Database> =>
  (runtime().database ??= openDatabase(getConfig().dataDir));

/** The database handle, for server functions and the agent's commands. */
export const getDb = async () => (await getDatabase()).db;

/** The data context for the person using the web app: every write is logged as theirs. */
export const asUser = async (): Promise<DataContext> => ({
  db: await getDb(),
  actor: { kind: "user" },
});
