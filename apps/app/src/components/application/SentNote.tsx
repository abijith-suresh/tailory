import { dayOf } from "@tailory/core";

import { dayText, today } from "../../lib/applications";

/** Over a resume that was sent: when, and what it takes to change it. */
export function SentNote(props: { at: string | null }) {
  const sent = () => {
    const on = dayOf(props.at);
    return on ? `Sent ${dayText(on, today())}` : "Sent";
  };
  return (
    <p class="sent-note">
      <b>{sent()}.</b> Move it back to Drafting to change it.
    </p>
  );
}
