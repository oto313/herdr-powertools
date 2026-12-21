// workspace-tabs: Herdr's tab bar with extras (tabs.js): the panel buttons (Git, Bots, Ticket), a Quick actions
// button (ticket-workspaces), the ⇢ Handover button (agent-launcher) and a × that keeps a space alive (closing.js).
// It is always shown, so it takes this mod's commands: close-tab (cmd+W) and close-pane (cmd+shift+W).
import { View } from "gpui-kit";
import { nextCommand, checking } from "herdr";
import { TabBar } from "./tabs.js";
import { Closing } from "./closing.js";

export default class WorkspaceTabs extends View {
  init(p, cx) {
    this.bar = new TabBar();
    this.bar.init(p, cx);
    this.closing = new Closing();
    if (checking()) return;
    cx.timer.every(250, () => this.closing.finish());
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "close-tab") this.closing.closeTab();
        else if (c === "close-pane") this.closing.closePane();
        cx.notify();
      }
    });
  }
  render(cx) { return this.bar.render(cx); }
}
