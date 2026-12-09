import { fireEvent, render } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import EditorLayout from "@/components/editor/EditorLayout";
import {
  setDraftStorageError,
  setExportError,
  setImportError,
  setImportFeedback,
  setOtherTabActive,
} from "@/store/resume";

afterEach(() => {
  setExportError("");
  flush();
  setImportError("");
  flush();
  setImportFeedback(null);
  flush();
  setDraftStorageError("");
  flush();
  setOtherTabActive(null);
  flush();
  vi.useRealTimers();
});

describe("EditorLayout toasts", () => {
  it("shows an export error toast and dismisses it after five seconds", async () => {
    vi.useFakeTimers();
    const { queryByRole } = render(() => <EditorLayout />);

    setExportError("Add your name before exporting.");
    flush();

    expect(queryByRole("alert")?.textContent).toContain("Add your name before exporting.");

    vi.advanceTimersByTime(5000);
    flush();
    await Promise.resolve();

    expect(queryByRole("alert")).toBeNull();
  });

  it("dismisses an import error toast through its button", () => {
    const { getByRole, getByLabelText, queryByRole } = render(() => <EditorLayout />);

    setImportError("Unsupported JSON Resume fields: nope.");
    flush();
    expect(getByRole("alert").textContent).toContain("Unsupported JSON Resume fields");

    fireEvent.click(getByLabelText("Dismiss"));
    flush();

    expect(queryByRole("alert")).toBeNull();
  });

  it("keeps the draft storage error on screen until it is dismissed", async () => {
    vi.useFakeTimers();
    const { getByRole, getByLabelText, queryByRole } = render(() => <EditorLayout />);

    setDraftStorageError("Couldn't save your changes in this browser. Export JSON to keep a copy.");
    flush();
    vi.advanceTimersByTime(60_000);
    flush();
    await Promise.resolve();

    expect(getByRole("alert").textContent).toContain("Export JSON to keep a copy.");

    fireEvent.click(getByLabelText("Dismiss"));
    flush();

    expect(queryByRole("alert")).toBeNull();
  });

  it("lists ignored JSON fields in a short notice", () => {
    const { getByRole } = render(() => <EditorLayout />);

    setImportFeedback({ ignoredFields: ["meta", "custom"] });
    flush();

    expect(getByRole("status").textContent).toBe(
      "Tailory doesn't use these fields, so they weren't imported: meta, custom."
    );
  });

  it("caps a long list of ignored fields", () => {
    const { getByRole } = render(() => <EditorLayout />);

    setImportFeedback({ ignoredFields: ["a", "b", "c", "d", "e", "f", "g"] });
    flush();

    expect(getByRole("status").textContent).toContain("a, b, c, d, e, and 2 more.");
  });

  it("offers to use this tab when the editor is open in another tab", async () => {
    vi.useFakeTimers();
    const takeOver = vi.fn();
    const { getByRole, queryByLabelText } = render(() => <EditorLayout />);

    setOtherTabActive({ takeOver });
    flush();
    vi.advanceTimersByTime(60_000);
    flush();
    await Promise.resolve();

    expect(getByRole("alert").textContent).toContain(
      "Tailory is open in another tab. Changes here aren't saved."
    );
    expect(queryByLabelText("Dismiss")).toBeNull();

    fireEvent.click(getByRole("button", { name: "Use this tab" }));
    flush();
    expect(takeOver).toHaveBeenCalledTimes(1);
  });
});
