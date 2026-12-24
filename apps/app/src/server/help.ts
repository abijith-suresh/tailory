import { z } from "zod";

import { commandName, resumeTools, type ToolSpec } from "./tools";

// `tailory help`, built from the tools themselves.

const specs = () => resumeTools({ origin: "", agent: "" });

const firstSentence = (text: string) => text.match(/^.*?\.(\s|$)/)?.[0].trim() ?? text;

const agentHelp = () => {
  const lines = [...specs()].map(
    ([name, { spec }]) => `  ${commandName(name).padEnd(20)} ${firstSentence(spec.description)}`
  );
  return `Commands for agents, run against the Tailory on this computer:

${lines.join("\n")}

  tailory <command> [--input <json> | --input @<file> | --input -]

Input is a JSON object: inline, from a file (@path), or from stdin (-). Each command prints a line
saying what happened, then its result as JSON. Run tailory help <command> for its input.

How to work with Tailory:
  1. Run get-profile. If it is empty, ask the person to import a resume in the app, or to
     approve filling in the profile with update-profile.
  2. Run list-applications with the company as query and archived set to "include".
     Match the role and posting link. Ask if the match is unclear or archived.
     Use get-application for a match and create-application only for a new job.
  3. Use tailor-application to select and reword entries for the job. Set the requested
     page target and check the reported fit.
  4. Reword only what the profile supports. Never add experience the person doesn't have.
  5. Tell the person what changed and whether it fits. Give them the application's link
     so they can keep or undo each edit on the page.
  6. Record progress with update-application when asked. Run export-resume for a download
     link. It expires after an hour, or when Tailory stops.

Tailoring an application never changes the profile. Change the profile only when the person asks.
`;
};

const commandHelp = (name: string, spec: ToolSpec) =>
  `tailory ${commandName(name)}${Object.keys(spec.inputSchema.shape).length ? " --input <json>" : ""}

${spec.description}

Input (JSON Schema):
${JSON.stringify(z.toJSONSchema(spec.inputSchema, { unrepresentable: "any" }), null, 2)}
`;

/** The guide for agents, or one command's input. Undefined when there is no such command. */
export const help = (tool?: string): string | undefined => {
  if (tool === undefined) return agentHelp();
  const spec = specs().get(tool)?.spec;
  return spec && commandHelp(tool, spec);
};
