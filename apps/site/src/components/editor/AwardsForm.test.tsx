import { storePath } from "@solidjs/signals";
import { fireEvent, render } from "@solidjs/testing-library";
import { exportJsonResumeDocument } from "@tailory/core";
import { flush } from "solid-js";
import { beforeEach, describe, expect, it } from "vitest";
import AwardsForm from "@/components/editor/AwardsForm";
import { resume, setResume } from "@/store/resume";

beforeEach(() => {
  setResume(storePath("awards", []));
  flush();
});

describe("AwardsForm", () => {
  it("adds an entry and writes each field under its JSON Resume name", () => {
    const { getByRole, getByLabelText } = render(() => <AwardsForm />);

    fireEvent.click(getByRole("button", { name: "+ Add award" }));
    flush();
    expect(resume.awards).toHaveLength(1);

    fireEvent.input(getByLabelText("Award Title"), { target: { value: "Builder Award" } });
    flush();
    fireEvent.input(getByLabelText("Awarded By"), { target: { value: "Acme" } });
    flush();
    fireEvent.input(getByLabelText("Date"), { target: { value: "2024" } });
    flush();
    fireEvent.input(getByLabelText("Summary"), { target: { value: "Shipped the importer." } });
    flush();

    expect(exportJsonResumeDocument(resume).awards).toEqual([
      { title: "Builder Award", awarder: "Acme", date: "2024", summary: "Shipped the importer." },
    ]);
  });

  it("reorders and removes entries", () => {
    setResume(
      storePath("awards", [
        { id: "a1", title: "Builder Award" },
        { id: "a2", title: "Mentor of the Year" },
      ])
    );
    flush();
    const { getAllByLabelText } = render(() => <AwardsForm />);

    fireEvent.click(getAllByLabelText("Move up")[1] as HTMLElement);
    flush();
    expect(resume.awards?.map((entry) => entry.id)).toEqual(["a2", "a1"]);

    fireEvent.click(getAllByLabelText("Remove")[1] as HTMLElement);
    flush();
    expect(resume.awards?.map((entry) => entry.id)).toEqual(["a2"]);
  });
});
