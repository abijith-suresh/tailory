import { createEffect, createSignal, onSettled, untrack } from "solid-js";

import type { CardPage } from "../../lib/board";
import { stopped } from "../../lib/live";
import { drawPdfPages } from "../../lib/pdf";
import { getCardPrint } from "../../server/functions";
import type { ApplicationRow } from "../../server/pages";

// How each card's resume prints: page one, drawn small with pdf.js, and how it falls on its pages.
// Kept for the page's lifetime in this tab by what it prints from, so a card is drawn again only
// when its resume changes, and the board coming back shows its pictures at once.

export type CardPrint = { picture: string | null; page: CardPage | null };

const drawn = new Map<string, Promise<CardPrint>>();
/** The finished ones, for a card to show from its first frame. */
const ready = new Map<string, CardPrint>();

// A few at a time: the browser allows six requests at once, and the page needs some for itself.
const MAX_AT_ONCE = 3;
let running = 0;
const waiting: (() => void)[] = [];
const slot = async () => {
  if (running >= MAX_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
  running++;
};
const release = () => {
  running--;
  waiting.shift()?.();
};

/** Thumbnails are drawn twice as sharp as their box on high-density screens. */
const THUMB_WIDTH_PX = 56;
const LETTER_WIDTH_PT = 612;

const draw = async (pdf: string) => {
  const density = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2) * 1.5;
  const [canvas] = await drawPdfPages(pdf, (THUMB_WIDTH_PX * density) / LETTER_WIDTH_PT, 1);
  return canvas?.toDataURL("image/png") ?? null;
};

const load = async ({ id, print }: ApplicationRow): Promise<CardPrint> => {
  await slot();
  try {
    const card = await getCardPrint(id);
    if (!card) return { picture: null, page: null };
    // It changed since the board loaded: the picture is of something newer than its key says.
    if (card.print !== print) drawn.delete(print);
    const done = { picture: await draw(card.pdf), page: card.page };
    if (card.print === print) ready.set(print, done);
    return done;
  } catch (error) {
    drawn.delete(print);
    throw error;
  } finally {
    release();
  }
};

/**
 * How `row`'s resume prints, once the element `elementId` is near the screen. Undefined until it is
 * known; a new print takes the place of the last one when it is ready.
 */
export function createCardPrint(row: () => ApplicationRow, elementId: string) {
  // Empty on a page load, as on the server, so hydration matches.
  const [shown, setShown] = createSignal(untrack(() => ready.get(row().print)));
  const [near, setNear] = createSignal(false);

  // Runs in the browser only. Created on both sides, so hydration keys match.
  onSettled(() => {
    // By id: under hydration a ref can hand over an element that never reaches the page.
    const element = document.getElementById(elementId);
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setNear(true);
      },
      { rootMargin: "200px" }
    );
    observer.observe(element);
    return () => observer.disconnect();
  });

  // One that failed because the server stopped is asked for again once it is back.
  createEffect(
    () => (near() && !stopped() ? row().print : null),
    (print) => {
      if (print === null) return;
      let live = true;
      let card = drawn.get(print);
      if (!card) {
        card = load(row());
        drawn.set(print, card);
      }
      card.then(
        (next) => {
          if (live) setShown(next);
        },
        () => {}
      );
      return () => {
        live = false;
      };
    }
  );

  return shown;
}
