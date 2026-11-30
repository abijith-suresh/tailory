import { Title } from "@solidjs/meta";
import { createMemo, Loading } from "solid-js";

import { ProfileEditor } from "../components/profile/ProfileEditor";
import { EditorSkeleton } from "../components/Skeleton";
import { getProfileState } from "../server/profile-functions";

export default function Profile() {
  const state = createMemo(() => getProfileState());
  return (
    <>
      <Title>Profile · Tailory</Title>
      <Loading fallback={<EditorSkeleton />}>
        <ProfileEditor initial={state()} />
      </Loading>
    </>
  );
}
