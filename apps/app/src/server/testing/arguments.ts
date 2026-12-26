import { COMMANDS, type Command, type CommandName, flagOf } from "../../shared/commands";

/**
 * What to type after a command's name to give it `input`: its argument, a flag for each simple
 * field, and `--input` for the rest, a field it doesn't have among them.
 */
export const argumentsFor = (name: CommandName, input: Record<string, unknown> = {}): string[] => {
  const { argument, fields }: Command = COMMANDS[name];
  const args: string[] = [];
  const edits: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(input)) {
    const type = fields[field]?.type ?? "json";
    if (field === argument) args.unshift(String(value));
    else if (type === "json") edits[field] = value;
    else if (type === "switch")
      args.push(value ? flagOf(field) : flagOf(field).replace("--", "--no-"));
    else for (const one of [value].flat()) args.push(`${flagOf(field)}=${one ?? ""}`);
  }
  if (Object.keys(edits).length) args.push("--input", JSON.stringify(edits));
  return args;
};
