import {
  COMMAND_NAMES,
  COMMANDS,
  type Command,
  type CommandName,
  type Field,
  flagOf,
} from "../shared/commands";

// Help, printed from the table of commands.

const rows = (pairs: [string, string][]) => {
  const width = Math.max(...pairs.map(([left]) => left.length));
  return pairs.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`).join("\n");
};

const withArgument = (name: CommandName) => {
  const { argument }: Command = COMMANDS[name];
  return argument ? `${name} <${argument}>` : name;
};

const flagWithValue = (name: string, { type, value, off }: Field) => {
  const flag = flagOf(name);
  if (type === "switch") return off ? `${flag}, ${flag.replace("--", "--no-")}` : flag;
  const plain = { long: "text", count: "number" } as Record<string, string>;
  const holds = value ?? (typeof type === "string" ? (plain[type] ?? type) : type.join("|"));
  return `${flag} <${holds}>`;
};

const remarks = ({ type, required, many, clears }: Field) =>
  [
    required && " Required.",
    many && " Can be repeated.",
    type === "long" && " Can be @file, or - to read a pipe.",
    clears && ' "" clears it.',
  ]
    .filter(Boolean)
    .join("");

export const helpFor = (name: CommandName): string => {
  const command: Command = COMMANDS[name];
  const { does, fields, notes, answers, example } = command;
  const all = Object.entries(fields);
  const flags = all.filter(([, { type }]) => type !== "json");
  const edits = all.filter(([, { type }]) => type === "json");
  const options = flags.map(([field, spec]): [string, string] => [
    flagWithValue(field, spec),
    `${spec.help}.${remarks(spec)}`,
  ]);
  if (edits.length) {
    options.push([
      "--input <json>",
      "The fields below, as JSON. Can be @file, or - to read a pipe.",
    ]);
  }
  return [
    `Usage: tailory ${withArgument(name)}${all.length ? " [options]" : ""}\n\n${does}.`,
    options.length && rows(options),
    edits.length &&
      `The fields of --input, each of them optional:\n${rows(edits.map(([field, { help }]) => [field, help]))}`,
    notes,
    answers && `Answers with ${answers}.`,
    `Example:\n\n${example}`,
  ]
    .filter(Boolean)
    .join("\n\n");
};

const list = (names: CommandName[]) =>
  names.map((name): [string, string] => [withArgument(name), COMMANDS[name].does]);

/** The commands that share a first word. */
export const helpForGroup = (
  word: string,
  names: CommandName[]
) => `Usage: tailory ${word} <command> [options]

${rows(list(names))}

\`tailory help ${word} <command>\` says what a command takes, with an example.`;

export const helpAll = () => `Usage: tailory <command> [options]

Tailory keeps a person's career in one profile, and makes a resume from it for each job they
apply to. It runs on this computer, and the person reviews an agent's changes in the browser.

${rows([...list(COMMAND_NAMES), ["--version", "Print the version"]])}

Agents, run \`tailory guide\` first. \`tailory help <command>\` says what a command takes, with an
example.

guide, help and --version print text. Every other command prints one JSON object, and exits with 1
when it fails:

  {"ok":true,"data":{}}
  {"ok":false,"error":{"reason":"","message":"","action":""}}`;
