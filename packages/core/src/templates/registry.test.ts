import { describe, expect, it } from "vitest";

import { renderPdfResumeModel } from "../export/pdf-renderer.ts";
import { contactItems, formatDisplayUrl } from "../export/template-helpers.ts";
import { resolveResumeDesignSettings } from "../resume/design.ts";
import { EMPTY_RESUME } from "../types/resume.ts";
import { TEMPLATE_IDS } from "../types/template.ts";
import { loadPdfTemplateRenderer, TEMPLATE_OPTIONS, TEMPLATE_REGISTRY } from "./registry.ts";
import { createTemplateFixture } from "./template-fixtures.ts";

describe("template registry", () => {
  it("keeps template option order aligned with supported ids", () => {
    expect(TEMPLATE_OPTIONS.map((template) => template.id)).toEqual(TEMPLATE_IDS);
  });

  it.each(TEMPLATE_IDS)("loads a pdf renderer for %s", (templateId) => {
    expect(loadPdfTemplateRenderer(templateId)).toEqual(expect.any(Function));
    expect(TEMPLATE_REGISTRY[templateId].label.length).toBeGreaterThan(0);
  });

  it.each(TEMPLATE_IDS)("builds a shared render model for %s", (templateId) => {
    const model = TEMPLATE_REGISTRY[templateId].buildRenderModel(
      createTemplateFixture(),
      resolveResumeDesignSettings({ template: templateId, accentColor: "#1d6648" })
    );

    expect(model.template).toBe(templateId);
    expect(model.sections.length).toBeGreaterThan(0);
  });

  it.each(TEMPLATE_IDS)("prints stored dates the same way in %s", (templateId) => {
    const data = createTemplateFixture();
    const dated = (startDate: string, endDate: string) =>
      (data.work ?? []).slice(0, 1).map((job) => ({ ...job, startDate, endDate }));
    data.work = [
      ...dated("2022-03-01", "Present"),
      ...dated("january 2018", "2021-03"),
      ...dated("2012", "autumn 2016"),
    ];

    const model = TEMPLATE_REGISTRY[templateId].buildRenderModel(
      data,
      resolveResumeDesignSettings({ template: templateId })
    );
    const printed = JSON.stringify(model);

    expect(printed).toContain("Mar 2022 – Present");
    expect(printed).toContain("Jan 2018 – Mar 2021");
    expect(printed).toContain("2012 – autumn 2016");
  });

  it("gives one contact line, whatever is in the links", () => {
    expect(formatDisplayUrl("   ")).toBeUndefined();
    expect(contactItems({ name: "Jane Doe" })).toEqual([]);

    const basics = {
      ...structuredClone(EMPTY_RESUME.basics),
      name: "Jane Doe",
      email: "jane@example.com",
      url: "javascript:alert(1)",
      profiles: [
        { id: "p-handle", network: "X", username: "janedoe", url: "" },
        { id: "p-empty", network: "", username: "", url: "" },
        { id: "p-bad", network: "Site", username: "", url: "http://[invalid" },
      ],
    };

    expect(contactItems(basics)).toEqual([
      { key: "contact:email", label: "Email", text: "jane@example.com" },
      { key: "contact:url", label: "Website", text: "javascript:alert(1)" },
      { key: "contact:profile:p-handle", label: "X", text: "X: janedoe" },
      { key: "contact:profile:p-bad", label: "Site", text: "[invalid" },
    ]);

    // The page shows an address as it is written, and links to it in ASCII, as a file has to.
    expect(contactItems({ name: "Jane Doe", url: "https://müller.de" })).toEqual([
      {
        key: "contact:url",
        label: "Website",
        text: "müller.de",
        link: "https://xn--mller-kva.de/",
      },
    ]);

    const emptyDoc = renderPdfResumeModel({
      template: "compact-ats",
      design: resolveResumeDesignSettings({ template: "compact-ats" }),
      pageMargins: [36, 36, 36, 36],
      header: { name: "Jane Doe" },
      sections: [],
    });
    expect(emptyDoc.content).toMatchObject([{ text: "Jane Doe", style: "name" }]);
  });

  it.each([
    [{ city: "London", countryCode: "GB" }, "London, UK"],
    [{ city: "Portland", region: "OR", countryCode: "US" }, "Portland, OR, US"],
    [{ city: "Singapore", countryCode: "SG" }, "Singapore"],
    [{ city: "Lisbon", region: "Portugal", countryCode: "PT" }, "Lisbon, Portugal"],
    [{ countryCode: "DE" }, "Germany"],
    [{ city: "Oslo", countryCode: "NORGE" }, "Oslo, NORGE"],
  ])("writes %j as %s", (location, place) => {
    expect(contactItems({ name: "Jane Doe", location }).map((item) => item.text)).toEqual([place]);
  });

  it.each(TEMPLATE_IDS)("puts each entry's address on its name in %s", (templateId) => {
    const resume = createTemplateFixture();
    resume.work = [
      { id: "w1", name: "Fieldnote", position: "Designer", url: "https://fieldnote.example/" },
      // No company to sit on, so the address prints.
      { id: "w2", name: "", position: "Freelancer", url: "https://freelance.example" },
    ];

    const { sections } = TEMPLATE_REGISTRY[templateId].buildRenderModel(
      resume,
      resolveResumeDesignSettings({ template: templateId })
    );
    const [named, unnamed] = sections.find((section) => section.id === "work")?.entries ?? [];

    expect(named?.titleLink).toBe("https://fieldnote.example/");
    expect(named?.address).toBeUndefined();
    expect(unnamed?.address).toEqual({
      text: "freelance.example",
      link: "https://freelance.example",
    });
  });
});
