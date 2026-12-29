import { Title } from "@solidjs/meta";
import { useNavigate, useParams } from "@solidjs/router";
import { createEffect } from "solid-js";

import { Bar } from "../components/Bar";
import { arrive } from "../lib/motion";
import Data from "./settings/Data";
import General from "./settings/General";

/** Settings, one page. */
export default function Settings() {
  const params = useParams<{ page?: string }>();
  const navigate = useNavigate();
  // An old address, such as /settings/data: a bookmark, or a page still open from before.
  createEffect(
    () => params.page,
    (page) => {
      if (page) navigate("/settings", { replace: true, scroll: false });
    }
  );

  return (
    <>
      <Title>Settings · Tailory</Title>
      <Bar title="Settings" level={1} />
      <div ref={arrive} class="pane-body settings">
        <General />
        <Data />
      </div>
    </>
  );
}
