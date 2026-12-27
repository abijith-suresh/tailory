// What the `tailory` command and the server say to each other. The command sends one POST to the
// address in server.json, with the key from that file. It asks first (`Expect: 100-continue`) and
// sends the input only once the server has taken the request on, so a command that got no go-ahead
// has not run and is safe to send again.

/** The only address Tailory binds to. */
export const HOST = "127.0.0.1";
export const DEFAULT_PORT = 4413;

/** Each command that needs the data is POSTed here: `profile get` to /cli/profile/get. */
export const AGENT_PATH = "/cli/";
/** Answers once the server has finished its work and closed its data, with what it left undone. */
export const STOP_PATH = "/stop";
/** An open page checks in here, which also keeps the server awake; see src/server/presence.ts. */
export const PRESENCE_PATH = "/presence";

export const KEY_HEADER = "x-tailory-key";
export const AGENT_HEADER = "x-tailory-agent";

/** How long the server runs with nothing using it. */
export const IDLE_MS = 30 * 60_000;
/** How long a stopping server waits for the work under way. */
export const STOP_LIMIT_MS = 15_000;

/** What went wrong, in a word that stays the same from version to version. */
export type Reason =
  /** Typed wrong: an unknown command or option, or something missing. */
  | "usage"
  /** A value the command can't take. */
  | "input"
  | "not-found"
  /** A file that can't be read or written. */
  | "file"
  /** The file to write is already there. */
  | "exists"
  | "already-running"
  | "no-browser"
  | "port-taken"
  /** The system, such as a sandbox, won't let Tailory use this computer's own address. */
  | "blocked"
  /** Another Tailory has the data, or this one is still working. Worth another try. */
  | "busy"
  /** The data folder can't be written to. */
  | "folder"
  | "disk-full"
  | "damaged"
  /** A newer Tailory saved the data. */
  | "newer-data"
  /** Tailory went away before it answered: the change may or may not be saved. */
  | "unconfirmed"
  /** Anything unforeseen. */
  | "failed";

/** An error: what happened, and what to do about it. */
export type Failure = { reason: Reason; message: string; action: string };
/** What every command prints, and what the server answers it with. */
export type Reply<T = object> = { ok: true; data: T } | { ok: false; error: Failure };
export type StopReply = { unfinished: number };
/** `profile export` and `application export`: the command writes the file. */
export type ExportedFile = { name: string; base64: string };

/** server.json in the data folder: where the running server is. */
export type ServerInfo = {
  pid: number;
  url: string;
  key: string;
  /** Unique to each build, so a command knows when the server runs other code than its own. */
  build: string;
  version: string;
};
