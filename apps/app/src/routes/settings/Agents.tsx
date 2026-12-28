import { AgentMessage } from "../../components/AgentMessage";

export default function Agents() {
  return (
    <>
      <p class="settings__text">
        Paste this to your coding agent, such as Claude Code, Codex or Cursor:
      </p>
      <AgentMessage />
    </>
  );
}
