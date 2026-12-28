import { Title } from "@solidjs/meta";
import { useParams } from "@solidjs/router";
import { Match, Show, Switch } from "solid-js";

import { Bar } from "../components/Bar";
import { SideNav } from "../components/SideNav";
import { arrive } from "../lib/motion";
import NotFound from "./NotFound";
import Agents from "./settings/Agents";
import Data from "./settings/Data";
import General from "./settings/General";

const PAGES = [
  { id: "general", label: "General" },
  { id: "agents", label: "Agents" },
  { id: "data", label: "Data" },
] as const;

/** Settings: General, Agents and Data. /settings opens General. */
export default function Settings() {
  const params = useParams<{ page?: string }>();
  const page = () => params.page ?? "general";
  const current = () => PAGES.find((item) => item.id === page());

  return (
    <Show when={current()} fallback={<NotFound />}>
      {(item) => (
        <>
          <Title>{`${item().label} · Settings · Tailory`}</Title>
          <div class="frame">
            <div class="pane pane--side">
              <Bar title="Settings" level={1} />
              <SideNav
                label="Settings"
                current={item().id}
                items={PAGES.map(({ id, label }) => ({ key: id, href: `/settings/${id}`, label }))}
              />
            </div>
            <div class="pane pane--main">
              <Bar title={item().label} />
              <Show when={item().id} keyed>
                <div ref={arrive} class="pane-body settings">
                  <Switch>
                    <Match when={item().id === "general"}>
                      <General />
                    </Match>
                    <Match when={item().id === "agents"}>
                      <Agents />
                    </Match>
                    <Match when={item().id === "data"}>
                      <Data />
                    </Match>
                  </Switch>
                </div>
              </Show>
            </div>
          </div>
        </>
      )}
    </Show>
  );
}
