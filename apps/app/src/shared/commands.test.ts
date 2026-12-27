import { readFileSync } from "node:fs";
import {
  APPLICATION_OUTCOMES,
  APPLICATION_STATUSES,
  CONTACT_KEYS,
  ENTRY_SECTIONS,
  listLines,
  SUMMARY_KEY,
  TEMPLATE_IDS,
} from "@tailory/core";
import { describe, expect, it } from "vitest";

import { tailory } from "../server/testing/server";
import { COMMAND_NAMES, COMMANDS, type Command, flagOf, PROFILE_FIELDS } from "./commands";

const help = async (...topic: string[]) => (await tailory(["help", ...topic])).out;

it("offers the choices core has", () => {
  const { status, outcome } = COMMANDS["application update"].fields;
  expect(status.type).toEqual(APPLICATION_STATUSES);
  expect(outcome.type).toEqual(APPLICATION_OUTCOMES);
  expect(COMMANDS["application tailor"].fields.template.type).toEqual(TEMPLATE_IDS);
  expect(Object.keys(PROFILE_FIELDS)).toEqual(expect.arrayContaining([...ENTRY_SECTIONS]));
  for (const key of [SUMMARY_KEY, ...Object.values(CONTACT_KEYS)]) {
    expect(COMMANDS["application tailor"].notes).toContain(key);
  }
  // The lists that print as a line an application can leave out.
  for (const [section, fields] of Object.entries(PROFILE_FIELDS)) {
    const full = Object.fromEntries(Object.keys(fields).map((field) => [field, ["x"]]));
    for (const { id } of listLines(section, { ...full, id: "<entry id>" })) {
      expect(COMMANDS["application tailor"].notes).toContain(id);
    }
  }
});

it("prints help for every command and field", async () => {
  const list = await help();
  for (const name of COMMAND_NAMES) {
    const { does, fields, example }: Command = COMMANDS[name];
    expect(list).toContain(`  ${name}`);
    const page = await help(...name.split(" "));
    for (const text of [does, example]) expect(page).toContain(text);
    for (const [field, { type }] of Object.entries(fields)) {
      expect(page).toContain(type === "json" ? field : flagOf(field));
    }
  }
  expect((await tailory(["application", "tailor", "--help"])).out).toBe(
    await help("application", "tailor")
  );
});

it("lists the commands that share a first word", async () => {
  const { out } = await tailory(["application", "--help"]);
  for (const name of COMMAND_NAMES) {
    expect(out.includes(`  ${name} `), name).toBe(name.startsWith("application "));
  }
  expect(await help("application")).toBe(out);
});

describe("the commands in", () => {
  const root = new URL("../../../../", import.meta.url);
  it.each([
    "README.md",
    "AGENTS.md",
    "CONTRIBUTING.md",
    "apps/app/README.md",
    "apps/app/guide.md",
    "apps/app/skills/tailory/SKILL.md",
    "apps/site/src/pages/index.astro",
    "apps/site/src/pages/setup.astro",
  ])("%s are the ones there are", async (file) => {
    const text = readFileSync(new URL(file, root), "utf8");
    // After the start of a line, a quote or a tag. A bare `tailory` or `npx tailory@dev` lists them.
    const typed = [
      ...text.matchAll(/(?:^ *|[`">])(?:npx )?tailory(?:@dev)? (?=[a-z-])([^`"<\n]*)/gm),
    ];
    expect(typed).not.toHaveLength(0);
    for (const [, line = ""] of typed) {
      const name = COMMAND_NAMES.find((known) => `${line} `.startsWith(`${known} `));
      if (/^--(version|help)$/.test(line)) continue;
      expect(name, `tailory ${line}`).toBeDefined();
      const page = await help(...(name as string).split(" "));
      for (const [flag] of line.matchAll(/--[a-z-]+/g)) expect(page, line).toContain(flag);
    }
  });
});
