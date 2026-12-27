import { Title } from "@solidjs/meta";

import { LinkButton } from "./Button";
import { EmptyState } from "./EmptyState";

/** A page for something that isn't there: "Application not found". */
export function Missing(props: { title: string; reason?: string }) {
  return (
    <>
      <Title>Not found · Tailory</Title>
      <EmptyState
        title={props.title}
        level={1}
        actions={
          <LinkButton variant="primary" href="/">
            Go to applications
          </LinkButton>
        }
      >
        {props.reason && <p>{props.reason}</p>}
      </EmptyState>
    </>
  );
}
