import { createMemo, Show } from "solid-js";

import { isSecondClick } from "../../lib/focus";
import { describeChanges, plural } from "../../lib/review";
import { OFF_PAGE, type Reviewable } from "../../lib/review-steps";
import { Button } from "../Button";
import { Icon } from "../Icon";
import type { Review } from "./create-review";
import { markKeys } from "./mark-focus";
import { WhatWaits } from "./WhatWaits";

/**
 * What waits for the person, over the resume: who changed what, and the way through it. Review is
 * the main button until something has been looked at, then the arrows take its place, and nothing
 * else moves. The changes that aren't on the page open from here, as the others do from their marks.
 */
export function ReviewBar<Item extends Reviewable>(props: { review: Review<Item> }) {
  const count = () => props.review.steps().length;
  const all = () => (props.review.items().length === 1 ? "" : " all");
  /** What isn't on the page, where Review doesn't open just that. */
  const off = createMemo(() => {
    const step = props.review.steps().find(({ key }) => key === OFF_PAGE);
    return step && step.items.length < props.review.items().length ? step : undefined;
  });
  const stepping = () => props.review.begun() && count() > 1;
  /** For screen readers, which aren't told that the popover's words changed. */
  const where = () => {
    const step = props.review.open();
    return step
      ? `Change ${props.review.at() + 1} of ${count()}: ${describeChanges(step.items)}`
      : "";
  };
  /** An answer to everything, which a second click never gives: it was meant for what was there. */
  const answer = (run: () => Promise<void>) => (event: MouseEvent) => {
    if (!isSecondClick(event)) void run();
  };

  /** Review was pressed last, so a second click there is on the arrows by accident. */
  let started = false;
  const start = () => {
    started = true;
    props.review.start();
  };
  const go = (by: 1 | -1) => (event: MouseEvent) => {
    if (started && isSecondClick(event)) return;
    started = false;
    props.review.go(by);
  };
  return (
    <Show when={props.review.items().length > 0}>
      <div class="stage-bar" role="group" aria-label="Changes to review">
        <div class="stage-bar__row">
          <WhatWaits items={props.review.items()} />
          <div class="stage-bar__answers">
            <Show when={off()}>
              {(step) => (
                <button
                  type="button"
                  class={["stage-bar__off", { "is-active": props.review.open()?.key === OFF_PAGE }]}
                  data-mark={markKeys(step().items)}
                  aria-haspopup="dialog"
                  aria-expanded={props.review.open()?.key === OFF_PAGE ? "true" : "false"}
                  onClick={() => props.review.toggle(step())}
                >
                  See {plural(step().items.length, "change")} not on the page
                </button>
              )}
            </Show>
            <Show when={props.review.undoable().length > 0}>
              <Button
                size="small"
                disabled={props.review.busy()}
                onClick={answer(props.review.undoAll)}
              >
                Undo{all()}
              </Button>
            </Show>
            <Button
              size="small"
              // The popover has the main button while it is open.
              variant={props.review.through() && !props.review.open() ? "primary" : "secondary"}
              disabled={props.review.busy()}
              onClick={answer(props.review.keepAll)}
            >
              Keep{all()}
            </Button>
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: only a pointer clicks twice */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: the buttons in it do the work */}
            <div
              class="stage-bar__way"
              onClick={(event) => {
                // The press closed what the first click opened.
                if (started && isSecondClick(event)) props.review.reopen();
              }}
            >
              <Show
                when={stepping()}
                fallback={
                  <Button
                    size="small"
                    class="stage-bar__next"
                    variant={props.review.begun() ? "secondary" : "primary"}
                    onClick={start}
                  >
                    Review
                  </Button>
                }
              >
                <div class="stage-bar__steps" role="group" aria-label="Step through the changes">
                  <Button
                    size="small"
                    variant="quiet"
                    icon
                    aria-label="Previous change"
                    title="Previous change (↑)"
                    onClick={go(-1)}
                  >
                    <Icon name="arrow-up" />
                  </Button>
                  <span class="stage-bar__count">
                    {props.review.at() < 0 ? count() : `${props.review.at() + 1} of ${count()}`}
                  </span>
                  <Button
                    size="small"
                    variant="quiet"
                    icon
                    class="stage-bar__next"
                    aria-label="Next change"
                    title="Next change (↓)"
                    onClick={go(1)}
                  >
                    <Icon name="arrow-down" />
                  </Button>
                </div>
              </Show>
            </div>
          </div>
        </div>
        <span class="visually-hidden" role="status">
          {where()}
        </span>
      </div>
    </Show>
  );
}
