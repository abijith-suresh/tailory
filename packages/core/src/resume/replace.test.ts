import { describe, expect, it } from "vitest";

import { createApplication } from "../applications/application.ts";
import { resolveApplication } from "../applications/resolve.ts";
import type { ResumeSchema } from "../types/resume.ts";
import { createId } from "./ids.ts";
import { exportJsonResumeDocument, parseJsonResumeDocument } from "./json.ts";
import { normalizeResume } from "./normalize.ts";
import { replaceResume } from "./replace.ts";

const resume = (value: object) => normalizeResume(value as ResumeSchema);

/** The profile written to a JSON Resume file and read back, as an import does. */
const reimported = (profile: ResumeSchema) =>
  replaceResume(profile, parseJsonResumeDocument(exportJsonResumeDocument(profile)));

const profile = () =>
  resume({
    basics: {
      name: "Maya",
      location: { city: "Lisbon", countryCode: "PT" },
      profiles: [
        { id: "link-1", url: "https://github.com/maya" },
        { id: "link-2", network: "Discord", username: "maya" },
      ],
    },
    work: [
      {
        id: "acme",
        name: "Acme",
        position: "Engineer",
        startDate: "Mar 2022",
        endDate: "Present",
        highlights: [
          { id: "built", text: "Built it" },
          { id: "ran", text: "Ran it" },
        ],
      },
    ],
    skills: [
      { id: "nameless-1", keywords: ["Go"] },
      { id: "nameless-2", keywords: ["SQL"] },
    ],
    sectionOrder: ["skills", "work"],
  });

describe("replaceResume", () => {
  it("changes nothing when the profile's own export comes back", () => {
    expect(reimported(profile())).toEqual(profile());
  });

  it("keeps each end date as it was, from an export or from profile get", () => {
    const before = resume({
      basics: { name: "Maya" },
      work: [
        { id: createId(), name: "Acme", startDate: "Mar 2022", endDate: "Present" },
        { id: createId(), name: "Globex", startDate: "Jan 2018" },
      ],
      education: [{ id: createId(), institution: "Porto", startDate: "2024", endDate: "Present" }],
    });

    expect(reimported(before)).toEqual(before);
    expect(replaceResume(before, parseJsonResumeDocument(before))).toEqual(before);
  });

  it("leaves what applications print as it was after an export and import", () => {
    const application = {
      ...createApplication({ company: "Lumen", role: "Lead" }),
      excluded: ["ran", "contact:profile:link-1", "nameless-2"],
      rewordings: [{ itemId: "built", field: "text", text: "Shipped it", baseText: "Built it" }],
    };
    expect(resolveApplication(reimported(profile()), application)).toEqual(
      resolveApplication(profile(), application)
    );
  });

  it("keeps the ids of what a newer resume still has", () => {
    const next = replaceResume(
      profile(),
      resume({
        basics: { name: "Maya", profiles: [{ url: "https://github.com/maya" }] },
        work: [
          { name: "Newer", position: "Lead", highlights: ["Hired the team"] },
          {
            name: "Acme",
            position: "Engineer",
            startDate: "2022-03",
            endDate: "2025-01",
            highlights: ["Ran it well", "Built it"],
          },
        ],
      })
    );
    expect(next.basics.profiles?.map((link) => link.id)).toEqual(["link-1"]);
    const [newer, acme] = next.work ?? [];
    expect(acme).toMatchObject({ id: "acme", startDate: "Mar 2022", endDate: "2025-01" });
    expect(acme?.highlights?.[1]).toEqual({ id: "built", text: "Built it" });
    const fresh = [newer?.id, newer?.highlights?.[0]?.id, acme?.highlights?.[0]?.id];
    for (const id of fresh) expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(fresh).size).toBe(3);
  });

  it("knows the group without a name when a skill is added to it", () => {
    const before = resume({ skills: [{ id: "plain", name: "", keywords: ["Go"] }] });
    const after = replaceResume(
      before,
      resume({ skills: [{ name: "", keywords: ["Go", "SQL"] }] })
    );
    expect(after.skills).toMatchObject([{ id: "plain", keywords: ["Go", "SQL"] }]);
  });

  it("knows a bullet under a retitled job", () => {
    const next = replaceResume(
      profile(),
      resume({
        basics: { name: "Maya" },
        work: [{ name: "Acme", position: "Staff engineer", highlights: ["Built it"] }],
      })
    );
    expect(next.work?.[0]?.highlights?.[0]?.id).toBe("built");
  });

  it("pairs repeats in order, and tells two stints at one job apart by their dates", () => {
    const stint = (id: string, startDate: string, bullets: [string, string][]) => ({
      id,
      name: "Acme",
      position: "Engineer",
      startDate,
      highlights: bullets.map(([bulletId, text]) => ({ id: bulletId, text })),
    });
    const before = resume({
      basics: { name: "Maya" },
      work: [
        stint("second", "2020", [
          ["b1", "Led"],
          ["b2", "Led"],
        ]),
        stint("first", "2015", [["b3", "Led"]]),
      ],
    });
    const after = replaceResume(
      before,
      resume({
        basics: { name: "Maya" },
        work: [
          stint("", "2015", [["", "Led"]]),
          stint("", "2020", [
            ["", "Led"],
            ["", "Led"],
            ["", "Led"],
          ]),
          stint("", "2024", [["", "Led"]]),
        ],
      })
    );
    const ids = after.work?.map((entry) => [
      entry.id,
      ...(entry.highlights ?? []).map((b) => b.id),
    ]);
    const fresh = expect.stringMatching(/^[0-9a-f-]{36}$/);
    expect(ids).toEqual([
      ["first", "b3"],
      ["second", "b1", "b2", fresh],
      [fresh, fresh],
    ]);
  });

  it("doesn't guess which of two undated jobs with one name is left", () => {
    const freelance = (id: string, highlights: { id?: string; text: string }[]) => ({
      id,
      name: "Freelance",
      position: "Developer",
      highlights,
    });
    const before = resume({
      basics: { name: "Maya" },
      work: [
        freelance("php", [{ id: "php-1", text: "Wrote PHP" }]),
        freelance("rust", [{ id: "rust-1", text: "Wrote Rust" }]),
      ],
    });
    const next = resume({
      basics: { name: "Maya" },
      work: [freelance("", [{ text: "Wrote Rust" }, { text: "Shipped a crate" }])],
    });
    const application = {
      ...createApplication({ company: "Lumen", role: "Lead" }),
      excluded: ["php"],
    };
    const printed = resolveApplication(replaceResume(before, next), application).resume;
    expect(printed.work?.[0]?.highlights?.map((bullet) => bullet.text)).toEqual([
      "Wrote Rust",
      "Shipped a crate",
    ]);
  });

  it("doesn't swap two projects with one name", () => {
    const website = (id: string, description: string) => ({ id, name: "Website", description });
    const before = resume({
      basics: { name: "Maya" },
      projects: [website("bakery", "For a bakery"), website("bank", "For a bank")],
    });
    const next = resume({
      basics: { name: "Maya" },
      projects: [website("", "For a big bank"), website("", "For a small bakery")],
    });
    const application = {
      ...createApplication({ company: "Lumen", role: "Lead" }),
      excluded: ["bakery"],
      rewordings: [
        { itemId: "bank", field: "description", text: "Bank wording", baseText: "For a bank" },
      ],
    };
    const printed = resolveApplication(replaceResume(before, next), application).resume;
    expect(printed.projects?.map((project) => project.description)).toEqual([
      "For a big bank",
      "For a small bakery",
    ]);
  });

  it("knows an entry that gains or loses its date, but not one with another date", () => {
    const acme = (dates: object) =>
      resume({
        basics: { name: "Maya" },
        work: [{ name: "Acme", position: "Engineer", ...dates }],
      });
    const keepsId = (before: object, after: object) => {
      const current = acme(before);
      return replaceResume(current, acme(after)).work?.[0]?.id === current.work?.[0]?.id;
    };
    expect(keepsId({}, { startDate: "2010" })).toBe(true);
    expect(keepsId({ startDate: "2010" }, {})).toBe(true);
    expect(keepsId({ startDate: "2010" }, { startDate: "2010", endDate: "2012" })).toBe(true);
    expect(keepsId({ startDate: "2010" }, { startDate: "2022" })).toBe(false);
    expect(keepsId({ endDate: "2010" }, { endDate: "2022" })).toBe(false);
  });

  it("takes the dates sent with an id as they are", () => {
    const [acme] = profile().work ?? [];
    const next = replaceResume(
      profile(),
      resume({
        basics: { name: "Maya" },
        work: [{ ...acme, startDate: "2022-03", endDate: "" }],
      })
    );
    expect(next.work?.[0]).toMatchObject({ id: "acme", startDate: "2022-03" });
    expect(next.work?.[0]?.endDate).toBeFalsy();
  });

  it("never gives two items one id", () => {
    const acme = profile().work?.[0];
    const next = replaceResume(profile(), resume({ basics: { name: "Maya" }, work: [acme, acme] }));
    const ids = next.work?.flatMap((entry) => [
      entry.id,
      ...(entry.highlights ?? []).map((b) => b.id),
    ]);
    expect(ids?.slice(0, 3)).toEqual(["acme", "built", "ran"]);
    expect(new Set(ids).size).toBe(6);
  });
});

describe("ids in a file", () => {
  it("keeps Tailory's and no one else's", () => {
    const id = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
    const read = parseJsonResumeDocument({
      basics: { name: "Maya", profiles: [{ id, url: "https://github.com/maya" }] },
      work: [{ id: "1", name: "Acme", highlights: [{ id, text: "Built it" }] }],
      skills: [{ id, name: "Go" }],
    });
    expect(read.basics.profiles?.[0]?.id).toBe(id);
    expect(read.work?.[0]?.highlights).toEqual([{ id, text: "Built it" }]);
    expect(read.skills?.[0]?.id).toBe(id);
    expect(read.work?.[0]?.id).not.toBe("1");
  });
});
