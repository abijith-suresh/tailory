import { Title } from "@solidjs/meta";

import { LinkButton } from "./Button";
import { Notice } from "./Notice";

/** A page for something that isn't there: "Application not found". */
export function Missing(props: { title: string; reason?: string }) {
  return (
    <>
      <Title>Not found · Tailory</Title>
      <Notice
        title={props.title}
        text={props.reason}
        action={
          <LinkButton variant="primary" href="/">
            Go to applications
          </LinkButton>
        }
      />
    </>
  );
}
