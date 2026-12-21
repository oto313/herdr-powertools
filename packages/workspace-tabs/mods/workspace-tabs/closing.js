// Closing a tab without losing its space (cmd+W, the active tab's ×): a space's last tab can't go without the
// space, so a fresh shell tab takes its place first, carrying the labels that keep the space's profile and ticket
// (claude.profile, claude.ticket, claude.custom) for the next Claude tab (agent-launcher's cmd+T).
import { spaces, panes, terminals, run, hc } from "herdr";

export class Closing {
  constructor() { this.closing = null; }

  closeTab() {
    const space = spaces().find((s) => s.active), tab = space?.tabs?.find((c) => c.active);
    if (!tab) return;
    if (space.tabs.length > 1) return run("tab.close", { id: tab.id });
    if (this.closing) return;
    const keep = {};
    for (const term of terminals()) {
      const l = term.labels ?? {};
      if (l["herdr.space"] !== space.id.split("/").pop()) continue;
      for (const k of ["claude.profile", "claude.ticket", "claude.custom"]) if (l[k]) keep[k] ??= l[k];
    }
    this.closing = { space: space.id, tab: tab.id, keep, at: Date.now() };
    run("tab.new", { space: space.id });
    this.finish();
  }

  // The shown pane (cmd+shift+W): the tab's only pane goes the way of its tab.
  closePane() {
    const tab = spaces().find((s) => s.active)?.tabs?.find((c) => c.active);
    if (tab && panes().filter((p) => p.tab === tab.id).length <= 1) this.closeTab();
    else run("pane.close");
  }

  // Once the new tab is there: label its terminal, then close the old tab. Given up after a few seconds (the tab
  // then stays, and so does the space). Called from a timer while a close is under way.
  finish() {
    const c = this.closing;
    if (!c) return;
    const space = spaces().find((s) => s.id === c.space);
    const fresh = space?.tabs?.find((t) => t.id !== c.tab);
    if (!space || Date.now() - c.at > 4000) { this.closing = null; return; }
    if (!fresh) return;
    this.closing = null;
    const labels = Object.entries(c.keep).map(([k, v]) => `${k}=${v}`);
    if (labels.length) for (const p of panes()) if (p.tab === fresh.id && p.terminal) hc(["label", p.terminal, ...labels]).catch(() => null);
    run("tab.close", { id: c.tab });
  }
}
