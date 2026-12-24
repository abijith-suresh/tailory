// What the `tailory` command and the server say to each other. The command sends one POST to the
// address in server.json, with the key from that file. It asks first (`Expect: 100-continue`) and
// sends the input only once the server has taken the request on, so a command that got no go-ahead
// has not run and is safe to send again.

/** The only address Tailory binds to. */
export const HOST = "127.0.0.1";
export const DEFAULT_PORT = 4413;

/** What agents can do, each POSTed to /cli/<operation> with its input as JSON. */
export const OPERATIONS = [
  "get_profile",
  "update_profile",
  "list_applications",
  "create_application",
  "get_application",
  "tailor_application",
  "update_application",
  "export_resume",
] as const;
export type Operation = (typeof OPERATIONS)[number];

export const AGENT_PATH = "/cli/";
/** Answers once the server has finished its work and closed its data, with what it left undone. */
export const STOP_PATH = "/stop";
/** Any request keeps the server awake. This one does nothing else. */
export const PRESENCE_PATH = "/presence";

export const KEY_HEADER = "x-tailory-key";
export const AGENT_HEADER = "x-tailory-agent";

/** How long the server runs with nothing using it. */
export const IDLE_MS = 30 * 60_000;
/** How long a stopping server waits for the work under way. */
export const STOP_LIMIT_MS = 15_000;

export type Reply = { text: string } | { error: string };
export type StopReply = { unfinished: number };

/** server.json in the data folder: where the running server is. */
export type ServerInfo = {
  pid: number;
  url: string;
  key: string;
  /** Unique to each build, so a command knows when the server runs other code than its own. */
  build: string;
};
