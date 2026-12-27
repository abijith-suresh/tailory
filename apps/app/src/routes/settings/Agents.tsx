import { AgentMessage } from "../../components/AgentMessage";

export default function Agents() {
  return (
    <>
      <h2 class="settings__title">Agents</h2>
      <p class="settings__text">
        Paste this to your coding agent, such as Claude Code, Codex or Cursor:
      </p>
      <AgentMessage />
    </>
  );
}
