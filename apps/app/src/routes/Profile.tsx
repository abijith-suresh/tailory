import { Title } from "@solidjs/meta";
import { Loading } from "solid-js";

import { ProfileEditor } from "../components/profile/ProfileEditor";
import { EditorSkeleton } from "../components/Skeleton";
import { live } from "../lib/live";
import { getProfileState } from "../server/profile-functions";

export default function Profile() {
  const [state] = live(() => "", getProfileState);
  return (
    <>
      <Title>Profile · Tailory</Title>
      <Loading fallback={<EditorSkeleton title="Profile" />}>
        <ProfileEditor state={state()} />
      </Loading>
    </>
  );
}
