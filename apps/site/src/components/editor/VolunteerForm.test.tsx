import { storePath } from "@solidjs/signals";
import { fireEvent, render } from "@solidjs/testing-library";
import { exportJsonResumeDocument } from "@tailory/core";
import { flush } from "solid-js";
import { beforeEach, describe, expect, it } from "vitest";
import VolunteerForm from "@/components/editor/VolunteerForm";
import { resume, setResume } from "@/store/resume";

beforeEach(() => {
  setResume(storePath("volunteer", []));
  flush();
});

describe("VolunteerForm", () => {
  it("adds an entry and writes each field under its JSON Resume name", () => {
    const { getByRole, getByLabelText } = render(() => <VolunteerForm />);

    fireEvent.click(getByRole("button", { name: "+ Add volunteer role" }));
    flush();
    expect(resume.volunteer).toHaveLength(1);

    fireEvent.input(getByLabelText("Organization"), { target: { value: "Code Club" } });
    flush();
    fireEvent.input(getByLabelText("Role"), { target: { value: "Mentor" } });
    flush();
    fireEvent.input(getByLabelText("Start Date"), { target: { value: "Mar 2022" } });
    flush();
    fireEvent.input(getByLabelText("End Date"), { target: { value: "Present" } });
    flush();
    fireEvent.input(getByLabelText("URL (optional)"), {
      target: { value: "https://codeclub.org" },
    });
    flush();
    fireEvent.input(getByLabelText("Summary"), { target: { value: "Weekly sessions." } });
    flush();
    fireEvent.click(getByRole("button", { name: "+ Add bullet" }));
    flush();
    fireEvent.input(getByLabelText("Highlight 1"), {
      target: { value: "Taught Python to 30 students" },
    });
    flush();

    expect(exportJsonResumeDocument(resume).volunteer).toEqual([
      {
        organization: "Code Club",
        position: "Mentor",
        url: "https://codeclub.org",
        startDate: "2022-03",
        summary: "Weekly sessions.",
        highlights: ["Taught Python to 30 students"],
      },
    ]);
  });

  it("reorders and removes entries", () => {
    setResume(
      storePath("volunteer", [
        { id: "v1", organization: "Code Club", position: "Mentor" },
        { id: "v2", organization: "Food Bank", position: "Driver" },
      ])
    );
    flush();
    const { getAllByLabelText } = render(() => <VolunteerForm />);

    fireEvent.click(getAllByLabelText("Move down")[0] as HTMLElement);
    flush();
    expect(resume.volunteer?.map((entry) => entry.id)).toEqual(["v2", "v1"]);

    fireEvent.click(getAllByLabelText("Remove")[0] as HTMLElement);
    flush();
    expect(resume.volunteer?.map((entry) => entry.id)).toEqual(["v1"]);
  });
});
