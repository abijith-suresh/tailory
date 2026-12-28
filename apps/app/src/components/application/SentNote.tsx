import { shortDay } from "../../lib/applications";

/** Over a resume that was sent: when, and what it takes to change it. */
export function SentNote(props: { at: string | null }) {
  return (
    <p class="sent-note">
      <b>{props.at ? `Sent ${shortDay(props.at)}` : "Sent"}.</b> Move it back to Drafting to change
      it.
    </p>
  );
}
