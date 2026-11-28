import { Title } from "@solidjs/meta";
import { createMemo, Loading } from "solid-js";

import { ProfileEditor } from "../components/profile/ProfileEditor";
import { getProfileState } from "../server/profile-functions";

export default function Profile() {
  const state = createMemo(() => getProfileState());
  return (
    <>
      <Title>Profile · Tailory</Title>
      <Loading fallback={<p class="loading-note">Loading your profile…</p>}>
        <ProfileEditor initial={state()} />
      </Loading>
    </>
  );
}
