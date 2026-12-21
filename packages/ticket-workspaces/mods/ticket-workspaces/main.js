// ticket-workspaces: Jira ticket spaces for agent-launcher. One mod, several views (props.role):
//   panel           the Ticket panel (Jira card, pull requests with CI); with props.bar its status-row chip, which is
//                   always shown and so takes this mod's commands (the palette's entries)
//   ticket-key      the Jira key dialog agent-launcher's new-space menu opens for a profile with "askTicket"
//                   (declared in agent-launcher.json)
//   teardown        "Remove ticket workspace"
//   quick-actions   the shown space's repos: open one in Finder / File Explorer, a terminal or VS Code
// The launcher side (fetching the ticket, the workspace, cleaning up a binned space) is bin/agent-launcher-hook.
import { View } from "gpui-kit";
import { props, nextCommand, openOverlay, checking } from "herdr";
import { TicketPanel } from "./panel.js";
import { SpaceTicket } from "./ticket-key.js";
import { TicketTeardown } from "./teardown.js";
import { QuickActions } from "./quick-actions.js";

const MOD = "ticket-workspaces";
const ROLES = { panel: TicketPanel, "ticket-key": SpaceTicket, teardown: TicketTeardown, "quick-actions": QuickActions };

export const openTeardown = () => openOverlay({ mod: MOD, kind: "dialog", width: 460, height: 260, props: { role: "teardown" } });
export const openQuickActions = () => openOverlay({ mod: MOD, kind: "popup", width: 520, height: 480, props: { role: "quick-actions" } });

export default class TicketWorkspaces extends View {
  init(p, cx) {
    const role = props()?.role ?? "panel";
    this.part = new (ROLES[role] ?? TicketPanel)();
    this.part.init(p, cx);
    if (role === "panel" && props()?.bar && !checking()) cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "teardown") openTeardown();
        else if (command === "quick-actions") openQuickActions();
        cx.notify();
      }
    });
  }
  render(cx) { return this.part.render(cx); }
}
