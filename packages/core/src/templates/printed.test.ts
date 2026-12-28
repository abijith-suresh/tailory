import { describe, expect, it } from "vitest";
import { listLines, writeProfileText } from "../applications/items.ts";
import { resolveApplication } from "../applications/resolve.ts";
import { contactItems } from "../export/template-helpers.ts";
import { parseResume } from "../parser/resume-parser.ts";
import { resolveResumeDesignSettings } from "../resume/design.ts";
import { sampleApplication } from "../test/support.ts";
import { buildCompactAtsRenderModel } from "./compact-ats.ts";
import { buildMinimalRenderModel } from "./minimal.ts";
import { buildSections } from "./section-builders.ts";
import { createTemplateFixture } from "./template-fixtures.ts";

const place = (location: Record<string, string>) =>
  contactItems({ ...createTemplateFixture().basics, location }).find(
    (item) => item.label === "Location"
  )?.text;

describe("a country written out already", () => {
  it.each([
    ["TX, USA", "US"],
    ["TX, U.S.A.", "US"],
    ["TX, United States of America", "US"],
    ["United Kingdom", "GB"],
    ["Great Britain", "GB"],
    ["Deutschland, Germany", "DE"],
    ["TX, us", "US"],
    ["Côte d'Ivoire", "CI"],
  ])("isn't printed again after %s", (region, countryCode) => {
    expect(place({ city: "Town", region, countryCode })).toBe(`Town, ${region}`);
  });

  it("still prints after a part of the country", () => {
    expect(place({ city: "London", region: "England", countryCode: "GB" })).toBe(
      "London, England, UK"
    );
  });
});

describe("a school's score", () => {
  const line = (score: string) => {
    const resume = createTemplateFixture();
    resume.education = [{ id: "e", institution: "Leeds", score }];
    const sections = buildSections(resume, { subtitleMode: "stacked" });
    return sections.find((section) => section.id === "education")?.entries?.[0]?.details?.[0]?.text;
  };

  it.each(["3.8", "3.8/4.0", "8,5 / 10"])("prints %s as a GPA", (score) => {
    expect(line(score)).toBe(`GPA: ${score}`);
  });

  it.each(["First class", "85%", "2:1"])("prints %s as the grade the editor calls it", (score) => {
    expect(line(score)).toBe(`Grade: ${score}`);
  });

  it("is read back from a printed grade", async () => {
    const { data } = await parseResume(
      "Maya Fernandes\nmaya@example.com\n\nEducation\nUniversity of Leeds\nBSc Physics\nGrade: 85%\n"
    );
    expect(data.education?.[0]?.score).toBe("85%");
  });
});

describe("a project's link", () => {
  it.each([buildCompactAtsRenderModel, buildMinimalRenderModel])(
    "has a gap before the next project (%o)",
    (build) => {
      const resume = createTemplateFixture();
      resume.projects = [...(resume.projects ?? []), { id: "next", name: "Next" }];
      const model = build(resume, resolveResumeDesignSettings({ template: "minimal" }));
      const projects = model.sections.find((section) => section.id === "projects");
      expect(projects?.entries?.[0]?.spacerAfter).toBeGreaterThan(0);
    }
  );
});

describe("an entry's lists in an application", () => {
  const profile = () => {
    const resume = createTemplateFixture();
    resume.education = [{ id: "uni", institution: "Leeds", courses: ["Algorithms", "Databases"] }];
    resume.projects = [{ id: "ledger", name: "Ledger", roles: ["Lead"], keywords: ["Rust"] }];
    return resume;
  };

  it("are lines with ids of their own", () => {
    expect(listLines("projects", profile().projects?.[0] as { id: string })).toEqual([
      { id: "ledger:roles", field: "roles", label: "Roles", text: "Lead" },
      { id: "ledger:keywords", field: "keywords", label: "Keywords", text: "Rust" },
    ]);
  });

  it("are left out and reworded without changing the profile", () => {
    const before = profile();
    const { resume, staleRewordings } = resolveApplication(
      before,
      sampleApplication({
        excluded: ["ledger:keywords"],
        rewordings: [
          { itemId: "uni:courses", field: "text", text: "Databases", baseText: "Algorithms" },
        ],
      })
    );
    expect(resume.education?.[0]?.courses).toEqual(["Databases"]);
    expect(resume.projects?.[0]).toMatchObject({ roles: ["Lead"], keywords: [] });
    expect(staleRewordings).toHaveLength(1);
    expect(before.education?.[0]?.courses).toEqual(["Algorithms", "Databases"]);
  });

  it("are written back to the profile as lists", () => {
    const resume = profile();
    writeProfileText(resume, "ledger:roles", "text", "Lead, Designer");
    expect(resume.projects?.[0]?.roles).toEqual(["Lead", "Designer"]);
  });
});
