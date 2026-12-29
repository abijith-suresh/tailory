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
          lifted={false}
          slot={false}
          describedBy="help"
          onPointerDown={() => {}}
          onLinkKeyDown={() => {}}
          onLinkClick={() => {}}
          onOpen={() => {}}
          onDetails={() => {}}
          onMove={() => {}}
          onArchive={() => {}}
          onOffer={() => {}}
        />
      </ul>
    ));

  it("links the company to the application and shows the role and last move", () => {
    const doc = card({});
    const link = doc.querySelector(".board-card__link");
    expect(link?.getAttribute("href")).toBe("/applications/a");
    expect(link?.textContent).toBe("Company a");
    expect(link?.getAttribute("aria-describedby")).toBe("help");
    expect(doc.querySelector(".board-card__role")?.textContent).toBe("Engineer");
    // It was sent, so its page isn't fitted any more.
    expect(doc.querySelector(".page-fit")).toBeNull();
    expect(doc.querySelector(".board-card__moved")?.textContent).toBe("Moved just now");
    expect(doc.querySelector(".board-card__agent")).toBeNull();
    expect(doc.querySelector(".board-card__tags")).toBeNull();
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
