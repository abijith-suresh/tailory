import { EMPTY_RESUME, type ResumeSchema } from "@tailory/core";
import { describe, expect, it } from "vitest";

import { click, mount } from "../../testing/dom";
import { sectionSpec } from "../profile/sections";
import { TailorBasicsPane, TailorListPane } from "./TailorPanes";
import type { Tailoring } from "./tailoring";

const profile: ResumeSchema = {
  ...EMPTY_RESUME,
  basics: {
    ...EMPTY_RESUME.basics,
    profiles: [{ id: "skype", network: "Skype", username: "maya.f", url: "" }],
  },
  projects: [{ id: "ledger", name: "Ledger", roles: ["Team lead"], keywords: ["Rust"] }],
  education: [{ id: "uni", institution: "Leeds", courses: ["Algorithms", "Databases"] }],
};

const tailoring: Tailoring = {
  company: "Northwind",
  role: "Staff",
  postingUrl: "",
  jobDescription: "",
  excluded: [],
  rewordings: [],
  sectionOrder: [],
  pageTarget: null,
  autoFit: true,
};

const list = (key: "education" | "projects", open: string, left: string[] = []) =>
  mount(() => (
    <TailorListPane
      profile={profile}
      tailoring={tailoring}
      actions={{
        setIncluded: (id) => left.push(id),
        setWording: () => {},
        commitWording: () => {},
      }}
      spec={sectionSpec(key) as NonNullable<ReturnType<typeof sectionSpec>>}
      moves={{ label: "Projects" }}
      peek={null}
      open={open}
      onOpen={() => {}}
      editing={null}
      onEdit={() => {}}
    />
  )).container;

describe("Tailor", () => {
  it("shows an entry's courses as a line to keep or reword", () => {
    const left: string[] = [];
    const pane = list("education", "uni", left);
    expect(pane.querySelector(".tailor-line__reword")?.textContent).toBe(
      "Courses: Algorithms, Databases"
    );
    click(pane.querySelector(".tailor-line__tick"));
    expect(left).toEqual(["uni:courses"]);
  });

  it("names a project's roles in its row, and offers its roles and keywords", () => {
    const pane = list("projects", "ledger");
    expect(pane.querySelector(".entry-row__sub")?.textContent).toBe("Team lead");
    expect(
      [...pane.querySelectorAll(".tailor-line__reword")].map((line) => line.textContent)
    ).toEqual(["Roles: Team lead", "Keywords: Rust"]);
  });

  it("says a contact detail's label once", () => {
    const { container } = mount(() => (
      <TailorBasicsPane
        profile={profile}
        tailoring={tailoring}
        actions={{ setIncluded: () => {}, setWording: () => {}, commitWording: () => {} }}
      />
    ));
    expect(container.querySelector(".tailor-tick__text")?.textContent).toBe("Skype maya.f");
  });
});
