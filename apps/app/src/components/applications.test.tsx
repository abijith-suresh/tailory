import { describe, expect, it } from "vitest";
import type { CardPage } from "../lib/board";
import type { ApplicationRow } from "../server/pages";
import { BoardCard } from "./board/BoardCard";
import { PageFit } from "./board/PageFit";
import { renderHtml } from "./render.testing";

const row = (
  id: string,
  status: ApplicationRow["status"],
  overrides: Partial<ApplicationRow> = {}
): ApplicationRow => ({
  id,
  company: `Company ${id}`,
  role: "Engineer",
  status,
  outcome: status === "closed" ? "rejected" : null,
  offer: false,
  archived: false,
  statusChangedAt: new Date().toISOString(),
  postingUrl: null,
  appliedAt: null,
  closedAt: null,
  nextStep: null,
  updatedAt: new Date().toISOString(),
  waiting: null,
  print: id,
  ...overrides,
});

const fits: CardPage = {
  pagesNeeded: 1,
  pageTarget: null,
  fits: true,
  linesOver: 0,
  lastPageFill: 0.6,
};

describe("BoardCard", () => {
  const card = (overrides: Partial<ApplicationRow>) =>
    renderHtml(() => (
      <ul>
        <BoardCard
          row={row("a", "applied", overrides)}
          today="2026-12-29"
          lifted={false}
          slot={false}
          describedBy="help"
          onPointerDown={() => {}}
          onLinkKeyDown={() => {}}
          onLinkClick={() => {}}
          onOpen={() => {}}
          onDetails={() => {}}
          onStep={() => {}}
          onMove={() => {}}
          onArchive={() => {}}
          onOffer={() => {}}
        />
      </ul>
    ));

  it("links the company to the application and shows the role", () => {
    const doc = card({});
    const link = doc.querySelector(".board-card__link");
    expect(link?.getAttribute("href")).toBe("/applications/a");
    expect(link?.textContent).toBe("Company a");
    expect(link?.getAttribute("aria-describedby")).toBe("help");
    expect(doc.querySelector(".board-card__role")?.textContent).toBe("Engineer");
    // It was sent, so its page isn't fitted any more.
    expect(doc.querySelector(".page-fit")).toBeNull();
    expect(doc.querySelector(".board-card__agent")).toBeNull();
    expect(doc.querySelector(".board-card__tags")).toBeNull();
  });

  it("says when it was applied for or closed, where nothing comes next", () => {
    const foot = (overrides: Partial<ApplicationRow>) =>
      card(overrides).querySelector(".board-card__foot")?.textContent;
    const appliedAt = "2026-12-16T00:00:00.000Z";
    const closedAt = "2026-12-28T00:00:00.000Z";
    expect(foot({ appliedAt })).toBe("Applied 13 days ago");
    expect(foot({ appliedAt, status: "interviewing" })).toBe("Applied 13 days ago");
    expect(foot({ appliedAt, closedAt, status: "closed" })).toBe("Closed yesterday");
    // Without the date there is nothing to say, and a draft says how it fits.
    expect(foot({})).toBeUndefined();
    expect(foot({ appliedAt, status: "closed" })).toBeUndefined();
    expect(foot({ status: "drafting" })).toBe("Fitting…");
  });

  it("shows the next step and its day in place of that, and not once closed", () => {
    const appliedAt = "2026-12-16T00:00:00.000Z";
    const step = (at: string | null, overrides: Partial<ApplicationRow> = {}) =>
      card({ appliedAt, nextStep: { text: "Interview", at }, ...overrides }).querySelector(
        ".board-card__body"
      )?.textContent;
    expect(step("2027-01-05T00:00:00.000Z")).toBe("Company aEngineerInterview, Tue 5 Jan");
    expect(step("2026-12-28T00:00:00.000Z")).toBe(
      "Company aEngineerInterview, Mon 28 Dec has passed"
    );
    expect(step(null)).toBe("Company aEngineerInterview");
    expect(step(null, { status: "drafting" })).toBe("Company aEngineerInterviewFitting…");
    expect(step(null, { status: "closed", outcome: null })).toBe("Company aEngineer");
  });

  it("offers to set, change and clear the next step in its menu, and not once closed", () => {
    const steps = (overrides: Partial<ApplicationRow>) =>
      [...card(overrides).querySelectorAll('[role="menuitem"]')]
        .map((item) => item.textContent)
        .filter((label) => label?.includes("next step"));
    const nextStep = { text: "Interview", at: null };
    expect(steps({})).toEqual(["Set next step"]);
    expect(steps({ status: "drafting", nextStep })).toEqual([
      "Change next step",
      "Clear next step",
    ]);
    expect(steps({ status: "closed", outcome: "rejected" })).toEqual([]);
  });

  it("says how its page fits while drafting", () => {
    const doc = card({ status: "drafting" });
    expect(doc.querySelector(".page-fit")?.textContent).toBe("Fitting…");
  });

  it("says how far over the page target it runs", () => {
    const over = { ...fits, fits: false, pageTarget: 1, pagesNeeded: 2, linesOver: 3 };
    const doc = renderHtml(() => <PageFit page={over} />);
    const fit = doc.querySelector(".page-fit");
    expect(fit?.textContent).toBe("3 lines over 1 page");
    expect(fit?.getAttribute("data-state")).toBe("over");
  });

  it("names the agents whose changes wait for review", () => {
    const doc = card({
      waiting: { who: ["Claude", "Codex"], at: new Date(Date.now() - 5 * 60_000).toISOString() },
    });
    expect(doc.querySelector(".board-card__agent")?.textContent).toBe("Changes from 2 agents");
  });

  it("tags an outcome on closed cards, an open offer, and archived cards", () => {
    expect(
      card({ status: "closed", outcome: "rejected" }).querySelector(".board-card__tags")
        ?.textContent
    ).toBe("Rejected");
    expect(
      card({ status: "interviewing", offer: true }).querySelector(".board-card__tags")?.textContent
    ).toBe("Offer");
    expect(card({ archived: true }).querySelector(".board-card__tags")?.textContent).toBe(
      "Archived"
    );
  });
});
