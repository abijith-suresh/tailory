import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { argumentsFor } from "../src/server/testing/arguments";
import type { CommandName } from "../src/shared/commands";

// An agent for the browser tests: it runs `tailory <command>` the way Claude Code does on this
// computer, against the server Playwright started, so its writes wait for review on the
// Application page.

const run = promisify(execFile);
const bin = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

export type Agent = {
  call: (command: CommandName, input?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  close: () => Promise<void>;
};

/** Runs one command as the named agent and returns what it answers. */
export async function runCommand(
  name: string,
  command: CommandName,
  input?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const args = [bin, ...command.split(" "), ...argumentsFor(command, input)];
  // The data folder Playwright gave the server; see playwright.config.ts.
  const env = { ...process.env, TAILORY_AGENT: name };
  const { stdout } = await run(process.execPath, args, { env }).catch((error) => error);
  const answer = JSON.parse(stdout);
  if (!answer.ok) throw new Error(`${command}: ${answer.error.message}`);
  return answer.data;
}

export async function connectAgent(_baseURL: string, name = "Claude"): Promise<Agent> {
  return { call: (command, input) => runCommand(name, command, input), close: async () => {} };
}

type Schema = { properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[] };

/** The fields a schema names, as paths like `basics.location.city`. A list adds nothing. */
const fields = (schema: Schema, path: string): string[] => {
  if (schema.properties)
    return Object.entries(schema.properties).flatMap(([name, part]) =>
      fields(part, path ? `${path}.${name}` : name)
    );
  if (schema.items) return fields(schema.items, path);
  return schema.anyOf?.flatMap((part) => fields(part, path)) ?? [path];
};

/** What `tailory help` lists: every command, with the fields its input takes. */
export async function commandInputs(): Promise<Record<string, string[]>> {
  const help = async (...args: string[]) =>
    (await run(process.execPath, [bin, "help", ...args])).stdout;
  const listed = (await help()).match(/Commands for agents[^\n]*\n\n([\s\S]*?)\n\n/)?.[1] ?? "";
  const names = [...listed.matchAll(/^ {2}([a-z-]+) /gm)].map((match) => match[1] as string);
  const inputs = await Promise.all(
    names.map(async (name) => {
      const text = await help(name);
      const schema = JSON.parse(text.slice(text.indexOf("\n{\n"), text.lastIndexOf("}") + 1));
      return [name, [...new Set(fields(schema, ""))]] satisfies [string, string[]];
    })
  );
  return Object.fromEntries(inputs);
}

const bullets = (...lines: string[]) => lines;

/** A frontend engineer's career: long enough that tailoring to one page means choosing. */
export const PROFILE = {
  basics: {
    name: "Maya Fernandes",
    label: "Senior frontend engineer",
    email: "maya.fernandes@example.com",
    phone: "+351 912 000 418",
    location: { city: "Lisbon", countryCode: "PT" },
    summary:
      "Frontend engineer with nine years of building fast, accessible product interfaces. I lead design-system work, mentor engineers, and care about the last 10% of polish that makes software feel trustworthy.",
    profiles: [
      { url: "https://github.com/mayafernandes" },
      { url: "https://www.linkedin.com/in/mayafernandes" },
    ],
  },
  work: [
    {
      name: "Cartwheel",
      position: "Senior frontend engineer",
      startDate: "2022-03",
      highlights: bullets(
        "Lead the web platform team of six, owning the React design system used by 40 product engineers across three apps.",
        "Cut the checkout bundle by 38% and median interaction latency from 210 ms to 90 ms by moving to route-level code splitting.",
        "Introduced visual regression testing with Playwright, catching 120+ UI regressions before release in the first year.",
        "Ran the WCAG 2.2 AA programme: audited 60 screens, fixed 300 issues, and trained every squad on accessible patterns.",
        "Mentored four engineers to senior; wrote the frontend career ladder now used company-wide.",
        "Partnered with design to ship a token pipeline from Figma to code, removing hand-copied colour values.",
        "Built a feature-flag and experiment framework in the frontend that the growth team uses for 30+ tests a quarter.",
        "Set up real-user performance monitoring and a weekly web-vitals review; kept p75 LCP under 2 s on mobile for 18 months."
      ),
    },
    {
      name: "Fernway Travel",
      position: "Frontend engineer",
      startDate: "2019-06",
      endDate: "2022-02",
      highlights: bullets(
        "Rebuilt the booking flow in TypeScript and React, lifting mobile conversion by 11% across 14 markets.",
        "Built an interactive route map with Mapbox GL and WebGL overlays rendering 50,000 points at 60 fps.",
        "Set up the team's first CI pipeline and component test suite, taking release time from a day to under an hour.",
        "Localised the product into nine languages, including right-to-left layouts for Arabic and Hebrew.",
        "Ran fortnightly frontend guild sessions for 25 engineers.",
        "Moved styling from global Sass to CSS modules and design tokens, deleting 18,000 lines of unused CSS.",
        "Worked with the payments team to integrate 3-D Secure and Apple Pay into the web checkout."
      ),
    },
    {
      name: "Pixelmint Studio",
      position: "Web developer",
      startDate: "2017-01",
      endDate: "2019-05",
      highlights: bullets(
        "Built marketing sites and web apps for 20+ clients in retail, culture and health.",
        "Introduced a shared component library that halved build time for new client sites.",
        "Created an award-shortlisted data story for a national museum using D3 and scroll-driven animation.",
        "Taught clients to edit content themselves with a headless CMS.",
        "Ran accessibility reviews on every launch and wrote the studio's accessibility checklist.",
        "Prototyped interactive installations for two museum exhibitions with WebGL and touch screens."
      ),
    },
    {
      name: "Northbeam Labs",
      position: "Software engineering intern",
      startDate: "2016-06",
      endDate: "2016-12",
      highlights: bullets(
        "Built internal dashboards in Angular for the operations team.",
        "Wrote end-to-end tests for the customer portal.",
        "Fixed 40 bugs in the legacy jQuery admin and documented its build."
      ),
    },
  ],
  education: [
    {
      institution: "Atlantic Institute of Technology",
      studyType: "MSc",
      area: "Human-computer interaction",
      startDate: "2015-09",
      endDate: "2016-07",
      highlights: bullets("Thesis on reducing cognitive load in multi-step forms."),
    },
    {
      institution: "Atlantic Institute of Technology",
      studyType: "BSc",
      area: "Computer science",
      startDate: "2012-09",
      endDate: "2015-07",
    },
  ],
  projects: [
    {
      name: "tidepool",
      description: "Open source",
      startDate: "2021-04",
      url: "https://github.com/mayafernandes/tidepool",
      highlights: bullets(
        "Virtualised data grid for React, 2,400 GitHub stars; renders 1M rows smoothly in under 4 MB of memory."
      ),
    },
    {
      name: "contrast-cli",
      description: "Open source",
      startDate: "2020-02",
      url: "https://github.com/mayafernandes/contrast-cli",
      highlights: bullets(
        "Command-line checker that flags low-contrast colour pairs in design tokens; used in CI by 300+ repos."
      ),
    },
  ],
  skills: [
    { name: "Languages", keywords: ["TypeScript", "JavaScript", "HTML", "CSS", "GLSL"] },
    { name: "Frameworks", keywords: ["React", "Solid", "Next.js", "Vite", "Mapbox GL", "D3"] },
    {
      name: "Practice",
      keywords: ["Design systems", "Accessibility (WCAG 2.2)", "Performance", "Playwright"],
    },
  ],
  volunteer: [
    {
      organization: "Code Club Lisboa",
      position: "Mentor",
      startDate: "2020-01",
      highlights: bullets(
        "Teach a weekly web basics class for 12 teenagers; four went on to study computing."
      ),
    },
  ],
  languages: [
    { language: "Portuguese", fluency: "Native" },
    { language: "English", fluency: "Fluent" },
  ],
};

type Entry = {
  id: string;
  name?: string;
  position?: string;
  highlights?: { id: string; text: string }[];
};
type Profile = { work: Entry[]; projects: Entry[]; education: Entry[]; volunteer: Entry[] };

/** The profile's ids, by what they say. */
export async function profileIds(agent: Agent) {
  const { profile } = (await agent.call("profile get")) as { profile: Profile };
  const work = (company: string) => profile.work.find((entry) => entry.name === company) as Entry;
  const bullet = (entry: Entry, start: string) =>
    (entry.highlights ?? []).find((line) => line.text.startsWith(start))?.id as string;
  return { profile, work, bullet };
}

/** Sets up the profile once; later calls leave it as it is. */
export async function ensureProfile(agent: Agent) {
  const { profile } = (await agent.call("profile get")) as { profile: Profile };
  if (profile.work.length > 0) return;
  await agent.call("profile update", { replace: PROFILE });
}

export const NORTHWIND = {
  company: "Northwind Payments",
  role: "Staff frontend engineer, checkout",
  postingUrl: "https://jobs.example.com/northwind/staff-frontend-checkout",
  jobDescription:
    "We're looking for a staff frontend engineer to lead our checkout experience used by 4 million shoppers a month. You'll own performance and reliability of the checkout web app, set technical direction for a team of eight, and partner with design on our component library. You have deep React and TypeScript experience, a track record of measurable performance wins, and you care about accessibility. Experience with payments or e-commerce is a plus.",
};

export const REWORDS = {
  lead: "Lead the six-person web platform team behind the checkout and account apps, and own the React design system used by 40 engineers.",
  bundle:
    "Cut the checkout bundle by 38% and median interaction latency from 210 ms to 90 ms, lifting completed checkouts by 6%.",
  booking:
    "Rebuilt the booking and payment flow in TypeScript and React, lifting mobile conversion by 11% across 14 markets.",
};

/**
 * The agent's first pass: a new application cut to one page. Returns its id; the caller keeps
 * this pass in the browser before the second.
 */
export async function firstPass(
  agent: Agent,
  job: { company: string; role: string; postingUrl?: string; jobDescription?: string },
  options: { autoFit: boolean; extraCuts?: boolean } = { autoFit: true }
) {
  const { id } = (await agent.call("application create", job)) as { id: string };
  const { profile, work, bullet } = await profileIds(agent);
  const cartwheel = work("Cartwheel");
  const fernway = work("Fernway Travel");
  const pixelmint = work("Pixelmint Studio");
  const exclude = [
    bullet(cartwheel, "Mentored"),
    bullet(fernway, "Localised"),
    bullet(fernway, "Ran fortnightly"),
    bullet(pixelmint, "Created an award"),
    bullet(pixelmint, "Taught clients"),
    work("Northbeam Labs").id,
    (profile.volunteer[0] as Entry).id,
    ...(options.extraCuts
      ? [
          bullet(cartwheel, "Partnered"),
          bullet(cartwheel, "Built a feature-flag"),
          bullet(fernway, "Moved styling"),
          bullet(pixelmint, "Prototyped"),
          bullet(pixelmint, "Ran accessibility reviews"),
          bullet(cartwheel, "Set up real-user"),
          bullet(pixelmint, "Introduced a shared"),
        ]
      : []),
  ];
  await agent.call("application tailor", { id, exclude, pageTarget: 1, autoFit: options.autoFit });
  return id;
}

/** The agent's second pass: three lines reworded in one change, two things left out in another. */
export async function secondPass(agent: Agent, id: string) {
  const { profile, work, bullet } = await profileIds(agent);
  const cartwheel = work("Cartwheel");
  const fernway = work("Fernway Travel");
  await agent.call("application tailor", {
    id,
    reword: [
      { itemId: bullet(cartwheel, "Lead the web platform"), field: "text", text: REWORDS.lead },
      { itemId: bullet(cartwheel, "Cut the checkout"), field: "text", text: REWORDS.bundle },
      { itemId: bullet(fernway, "Rebuilt the booking"), field: "text", text: REWORDS.booking },
    ],
  });
  const contrast = profile.projects.find((entry) => entry.name === "contrast-cli") as Entry;
  await agent.call("application tailor", {
    id,
    exclude: [bullet(fernway, "Built an interactive route map"), contrast.id],
  });
  return { lead: bullet(cartwheel, "Lead the web platform") };
}
