import { readFileSync } from "node:fs";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";

import { COMMANDS, type Command, type CommandName, flagOf, jsonFields } from "../shared/commands";
import { Problem } from "../shared/runtime";

// Reads what was typed after a command's name, by its entry in the table. The values themselves are
// checked by the server.

export type Values = Record<string, unknown>;
/** process.stdin, or what a test pipes in. */
export type Stdin = Readable & { isTTY?: boolean; unref?: () => void };

/** A flag as typed. No field means `--input`, and a value means a switch. */
type Flag = { field?: string; value?: boolean };

const flagsOf = (command: Command) => {
  const flags = new Map<string, Flag>();
  for (const [field, { type, off }] of Object.entries(command.fields)) {
    if (type === "json") flags.set("--input", {});
    else if (type === "switch") {
      flags.set(flagOf(field), { field, value: true });
      if (off) flags.set(flagOf(field).replace("--", "--no-"), { field, value: false });
    } else flags.set(flagOf(field), { field });
  }
  return flags;
};

/** The text in a file or a pipe, whichever way Windows saved it. */
const decode = (bytes: Uint8Array, from: string): string => {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8";
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes); // Drops a byte order mark.
  } catch {
    throw new Problem("file", `${from} isn't text.`, "Give a plain text file, saved as UTF-8.");
  }
};

const readFile = (file: string): string => {
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    throw new Problem(
      "file",
      `Can't read ${file}: ${code === "ENOENT" ? "there is no such file" : message}.`,
      "Check the path. For text that starts with @, use - and pipe it in."
    );
  }
  return decode(bytes, file);
};

const readPipe = async (stdin: Stdin): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stdin) chunks.push(Buffer.from(chunk));
  return decode(Buffer.concat(chunks), "What was piped in");
};

/**
 * Listens for text that no option reads. A pipe can stay open and empty for as long as the command
 * runs, so this waits a moment and then lets the command go on. The function it returns says
 * whether text has come by now.
 */
const watchPipe = async (stdin: Stdin): Promise<() => boolean> => {
  let piped = false;
  if (stdin.isTTY) return () => piped;
  const { promise, resolve } = Promise.withResolvers<void>();
  stdin.once("data", () => {
    piped = true;
    stdin.destroy();
    resolve();
  });
  for (const end of ["end", "error", "close"]) stdin.once(end, () => resolve());
  await Promise.race([promise, delay(100, undefined, { ref: false })]);
  stdin.unref?.(); // An open pipe would keep this command running.
  return () => piped;
};

/** The larger edits, given together as one JSON object. */
const readJson = (name: CommandName, text: string): Values => {
  const see = `Run \`tailory help ${name}\` for its fields and an example.`;
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch (error) {
    throw new Problem("input", `--input isn't valid JSON: ${(error as Error).message}`, see);
  }
  if (typeof input !== "object" || !input || Array.isArray(input)) {
    throw new Problem("input", "--input must be a JSON object.", see);
  }
  const command: Command = COMMANDS[name];
  const known = jsonFields(command);
  for (const field of Object.keys(input)) {
    if (known.includes(field)) continue;
    if (command.fields[field]) {
      throw new Problem(
        "input",
        `"${field}" isn't part of --input.`,
        `Give it as ${flagOf(field)}.`
      );
    }
    throw new Problem(
      "input",
      `Unknown field "${field}" in --input. The fields are: ${known.join(", ")}.`,
      see
    );
  }
  return input as Values;
};

export const asksForHelp = (arg = "") => arg === "--help" || arg === "-h";

/**
 * What `args` gives the command, by field, or null when they ask for its help. `unread` is a warning
 * about text piped in too late to refuse, once there is any.
 */
export const readArguments = async (
  name: CommandName,
  args: string[],
  stdin: () => Stdin
): Promise<{ values: Values; unread: () => string | undefined } | null> => {
  const command: Command = COMMANDS[name];
  const flags = flagsOf(command);
  const wrong = (message: string) =>
    new Problem("usage", message, `Run \`tailory help ${name}\` for what it takes.`);
  const values: Values = {};
  const given = new Set<string>();
  let pipedTo: string | undefined;

  const readText = async (flag: string, value: string): Promise<string> => {
    if (value.startsWith("@")) return readFile(value.slice(1));
    if (value !== "-") return value;
    if (pipedTo) throw wrong(`Only one of ${pipedTo} and ${flag} can read what is piped in.`);
    pipedTo = flag;
    return readPipe(stdin());
  };

  const queue = [...args];
  for (let arg = queue.shift(); arg !== undefined; arg = queue.shift()) {
    if (asksForHelp(arg)) return null;
    if (!arg.startsWith("--")) {
      const { argument } = command;
      if (!argument || values[argument] !== undefined) {
        throw wrong(`Unexpected "${arg}". Put text with spaces in quotes.`);
      }
      values[argument] = arg;
      continue;
    }
    const [typed] = arg.split("=", 1) as [string];
    const flag = flags.get(typed);
    if (!flag) {
      const edit = jsonFields(command).find((name) => flagOf(name) === typed);
      if (edit) throw wrong(`${typed} isn't an option. Give "${edit}" in the JSON of --input.`);
      const known = [...flags.keys()].join(", ");
      throw wrong(
        `Unknown option ${typed}. ${known ? `The options are: ${known}.` : "It has none."}`
      );
    }
    const { field = "", value: on } = flag;
    const spec = command.fields[field];
    if (given.has(field) && !spec?.many) throw wrong(`${typed} is given twice.`);
    given.add(field);

    if (on !== undefined) {
      if (arg !== typed) throw wrong(`${typed} takes no value.`);
      values[field] = on;
      continue;
    }
    const value = arg === typed ? queue.shift() : arg.slice(typed.length + 1);
    if (value === undefined || (arg === typed && flags.has(value))) {
      throw wrong(`${typed} needs a value.`);
    }
    if (!spec) Object.assign(values, readJson(name, await readText(typed, value)));
    else if (spec.many) values[field] = [...((values[field] as string[]) ?? []), value];
    else if (value === "" && spec.clears) values[field] = null;
    else if (spec.type === "long") {
      const text = await readText(typed, value);
      // A command that failed or the wrong file, more likely than a wish to clear the field.
      if (text !== value && !text.trim()) {
        throw new Problem(
          "input",
          `${value === "-" ? "What was piped in" : value.slice(1)} is empty, so ${typed} got no text.`,
          `Check where the text comes from. To leave it empty on purpose, give ${typed} "".`
        );
      }
      values[field] = text;
    } else values[field] = spec.type === "count" && /^\d+$/.test(value) ? Number(value) : value;
  }

  if (command.argument === "id" && values.id === undefined) {
    throw new Problem(
      "usage",
      `${name} needs an application's id.`,
      "Run `tailory application list` for the ids."
    );
  }
  if (!command.writes) return { values, unread: () => undefined };

  const readers = [...flags]
    .filter(([, { field = "" }]) => !field || command.fields[field]?.type === "long")
    .map(([flag]) => `${flag} -`);
  const pipe = `Text from a pipe needs ${readers.join(" or ")}.`;
  const needsSome = Object.values(command.fields).some(({ required }) => required);
  // Without a field it can't do without, the server refuses it and names the field.
  if (!needsSome && Object.keys(values).every((field) => field === command.argument)) {
    throw new Problem(
      "usage",
      "Nothing to change was given.",
      `${pipe} Run \`tailory help ${name}\` for what it takes.`
    );
  }
  const piped = pipedTo ? () => false : await watchPipe(stdin());
  if (piped()) {
    throw new Problem(
      "usage",
      "Text was piped in, but no option reads it. Nothing was changed.",
      `${pipe} If it wasn't meant for this command, add </dev/null.`
    );
  }
  return {
    values,
    unread: () =>
      piped()
        ? `Text was piped in while this ran. No option read it, so it isn't saved. ${pipe}`
        : undefined,
  };
};
