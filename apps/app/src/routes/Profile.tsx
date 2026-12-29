import { Title } from "@solidjs/meta";
import { Show } from "solid-js";

import { ProfileEditor } from "../components/profile/ProfileEditor";
import { live } from "../lib/live";
import { getProfileState } from "../server/profile-functions";

export default function Profile() {
  const [state] = live(() => "", getProfileState);
  return (
    <>
      <Title>Profile · Tailory</Title>
      {/* Read in here: read by the editor as it is built, a pending answer builds the page again. */}
      <Show when={state()}>{(shown) => <ProfileEditor state={shown()} />}</Show>
    </>
  );
}
