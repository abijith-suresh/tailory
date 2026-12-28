import type { JSX } from "@solidjs/web";
import { createMemo, Show } from "solid-js";

import { describeChanges, describeReview, plural, reviewers } from "../../lib/review";
import { OFF_PAGE, type Reviewable } from "../../lib/review-steps";
import { Button } from "../Button";
import { Icon } from "../Icon";
import type { Review } from "./create-review";
import { markKeys } from "./mark-focus";

/**
 * What waits for the person, over the resume: who changed what, and the way through it. Review is
 * the main button until something has been looked at, then there are previous and next. The changes
 * that aren't on the page open from here, as the others do from their marks.
 */
export function ReviewBar<Item extends Reviewable>(props: {
  review: Review<Item>;
  /** What else the bar says, after what changed. */
  children?: JSX.Element;
}) {
  const count = () => props.review.steps().length;
  const one = () => props.review.items().length === 1;
  const all = () => (one() ? "" : " all");
  const off = createMemo(() => props.review.steps().find(({ key }) => key === OFF_PAGE));
  const said = createMemo(() => describeReview(props.review.items()));
  const facts = () => new Set(props.review.items().flatMap((item) => item.facts)).size;
  /** For screen readers, which aren't told that the popover's words changed. */
  const where = () => {
    const step = props.review.open();
    return step
      ? `Change ${props.review.at() + 1} of ${count()}: ${describeChanges(step.items)}`
      : "";
  };
  return (
    <Show when={props.review.items().length > 0}>
      <div class="stage-bar" role="group" aria-label="Changes to review">
        <div class="stage-bar__row">
          <p class="stage-bar__text">
            <span class="stage-bar__said" title={`${reviewers(props.review.items())} ${said()}`}>
              <b>{reviewers(props.review.items())}</b> {said()}
            </span>
            {/* Each change says its own once it is open. */}
            <Show when={facts() > 0 && !props.review.begun()}>
              <span class="stage-bar__fact">{plural(facts(), "new fact")}</span>
            </Show>
            {props.children}
          </p>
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
                {step().items.length} not on the page
              </button>
            )}
          </Show>
          <div class="stage-bar__answers">
            <Show when={props.review.begun() && count() > 1}>
              <div class="stage-bar__steps" role="group" aria-label="Step through the changes">
                <Button
                  size="small"
                  variant="quiet"
                  icon
                  aria-label="Previous change"
                  title="Previous change (↑)"
                  onClick={() => props.review.go(-1)}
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
                  aria-label="Next change"
                  title="Next change (↓)"
                  onClick={() => props.review.go(1)}
                >
                  <Icon name="arrow-down" />
                </Button>
              </div>
            </Show>
            <Button
              size="small"
              disabled={props.review.busy()}
              onClick={() => void props.review.undoAll()}
            >
              Undo{all()}
            </Button>
            <Button
              size="small"
              // The popover has the main button while it is open.
              variant={props.review.through() && !props.review.open() ? "primary" : "secondary"}
              disabled={props.review.busy()}
              onClick={() => void props.review.keepAll()}
            >
              Keep{all()}
            </Button>
            <Show when={!props.review.begun()}>
              <Button size="small" variant="primary" onClick={() => props.review.start()}>
                Review
              </Button>
            </Show>
          </div>
        </div>
        <span class="visually-hidden" role="status">
          {where()}
        </span>
      </div>
    </Show>
  );
}
