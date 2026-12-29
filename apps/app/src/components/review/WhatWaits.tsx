import { createMemo, Show } from "solid-js";

import { describeReview, plural, reviewers } from "../../lib/review";
import type { ReviewItem } from "../../server/review";

/** What a bar says of the changes that wait: who made them, what they did, and what to check. */
export function WhatWaits(props: { items: readonly ReviewItem[] }) {
  const said = createMemo(() => describeReview(props.items));
  const facts = () => new Set(props.items.flatMap((item) => item.facts)).size;
  return (
    <p class="stage-bar__text">
      <b>{reviewers(props.items)}</b> {said()}
      <Show when={facts() > 0}>
        {"\u00a0· "}
        <span class="stage-bar__fact">{plural(facts(), "new fact")}</span>
      </Show>
    </p>
  );
}
