import { storePath } from "@solidjs/signals";
import { fireEvent, render } from "@solidjs/testing-library";
import { exportJsonResumeDocument } from "@tailory/core";
import { flush } from "solid-js";
import { beforeEach, describe, expect, it } from "vitest";
import PublicationsForm from "@/components/editor/PublicationsForm";
import { resume, setResume } from "@/store/resume";

beforeEach(() => {
  setResume(storePath("publications", []));
  flush();
});

describe("PublicationsForm", () => {
  it("adds an entry and writes each field under its JSON Resume name", () => {
    const { getByRole, getByLabelText } = render(() => <PublicationsForm />);

    fireEvent.click(getByRole("button", { name: "+ Add publication" }));
    flush();
    expect(resume.publications).toHaveLength(1);

    fireEvent.input(getByLabelText("Publication Title"), {
      target: { value: "Resume Imports" },
    });
    flush();
    fireEvent.input(getByLabelText("Publisher"), { target: { value: "Frontend Weekly" } });
    flush();
    fireEvent.input(getByLabelText("Release Date"), { target: { value: "Jun 2024" } });
    flush();
    fireEvent.input(getByLabelText("URL (optional)"), {
      target: { value: "https://example.com/imports" },
    });
    flush();
    fireEvent.input(getByLabelText("Summary"), { target: { value: "How parsing works." } });
    flush();

    expect(exportJsonResumeDocument(resume).publications).toEqual([
      {
        name: "Resume Imports",
        publisher: "Frontend Weekly",
        releaseDate: "2024-06",
        url: "https://example.com/imports",
        summary: "How parsing works.",
      },
    ]);
  });

  it("reorders and removes entries", () => {
    setResume(
      storePath("publications", [
        { id: "p1", name: "Resume Imports" },
        { id: "p2", name: "Local-first Editors" },
      ])
    );
    flush();
    const { getAllByLabelText } = render(() => <PublicationsForm />);

    fireEvent.click(getAllByLabelText("Move down")[0] as HTMLElement);
    flush();
    expect(resume.publications?.map((entry) => entry.id)).toEqual(["p2", "p1"]);

    fireEvent.click(getAllByLabelText("Remove")[0] as HTMLElement);
    flush();
    expect(resume.publications?.map((entry) => entry.id)).toEqual(["p1"]);
  });
});
