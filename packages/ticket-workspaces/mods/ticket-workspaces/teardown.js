// "Remove ticket workspace": for the shown space, finds its ticket workspace (a folder in a profile's
// worktree directory, herdr.json "worktree"), shows each worktree as clean or dirty and, when all
// are clean, closes the space and removes the worktrees (bin/ticket-workspace --remove).
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run, props, closeOverlay, spaces, notify, checking } from "herdr";
import { spaceWorkspace, runScript } from "./lib.js";

export class TicketTeardown {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.space = spaces().find(s => s.active);
    this.state = "looking"; // looking | none | ready | removing | failed
    this.lines = [];
    if (checking()) return;
    cx.spawn(async cx => {
      this.ws = await spaceWorkspace(this.space);
      if (!this.ws) { this.state = "none"; cx.notify(); return; }
      const r = await runScript("ticket-workspace", ["--status", this.ws], { timeout: 60000 }).catch(e => ({ code: 1, stdout: String(e) }));
      this.lines = r.stdout.trim().split("\n");
      this.dirty = r.code !== 0;
      this.state = "ready";
      cx.notify();
    });
  }
  remove(cx) {
    if (this.state !== "ready" || this.dirty) return;
    this.state = "removing"; cx.notify();
    const ws = this.ws, space = this.space, overlay = props().overlay;
    cx.spawn(async cx => {
      // Close the space first, so nothing is still writing in the folders being removed.
      run("space.close", { id: space.id, confirmed: true });
      const r = await runScript("ticket-workspace", ["--remove", ws], { timeout: 300000 }).catch(e => ({ code: 1, stdout: String(e) }));
      const name = ws.split("/").pop();
      if (r.code === 0) {
        closeOverlay(overlay);
        notify({ title: "Ticket workspace removed", body: `${name}: worktrees removed, branches kept.`, level: "success" });
      } else {
        this.state = "failed"; this.lines = r.stdout.trim().split("\n"); cx.notify();
      }
    });
  }
  render(cx) {
    const t = theme();
    const name = this.ws?.split("/").pop();
    const button = (id, label, primary, enabled, onClick) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
      .when(enabled, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click(onClick))
      .when(!enabled, el => el.opacity(0.4)).child(label);
    const title = { looking: "Looking for the ticket workspace…", none: "No ticket workspace here",
      ready: this.dirty ? "Uncommitted changes" : `Remove ${name}?`, removing: `Removing ${name}…`, failed: "Not removed" }[this.state];
    const detail = {
      none: `The space “${this.space?.name ?? ""}” has no terminal in a ticket workspace (a profile's worktree folder).`,
      ready: this.dirty ? "Commit, stash or discard these first; nothing was removed." : "Closes this space and removes these worktrees. Branches stay.",
      removing: "Closing the space and removing the worktrees.", failed: "Something stopped the removal:" }[this.state] ?? "";
    return v_flex().id("ticket-teardown").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); }
        if (e.key === "enter") this.remove(cx);
      })
      .w_full().p(18).gap(10).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(title))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .when(Boolean(detail), el => el.child(div().text_color(t.muted).child(detail)))
      .when(this.lines.length > 0, el => el.child(v_flex().max_h(260).overflow_y_scrollbar().rounded(8).bg(t.background).p(8).gap(2)
        .font_family("JetBrains Mono").text_size(11.5)
        .children(this.lines.map((l, i) => div().id(`l${i}`).truncate()
          .text_color(l.startsWith("dirty") ? t.blocked : l.startsWith("clean") ? t.muted : t.foreground).child(l)))))
      .child(h_flex().pt(6).gap(8).justify_end()
        .child(button("td-cancel", this.state === "failed" || this.state === "none" ? "Close" : "Cancel", false, this.state !== "removing", () => closeOverlay(props().overlay)))
        .when(this.state === "ready" || this.state === "looking", el =>
          el.child(button("td-remove", "Remove and close space", true, this.state === "ready" && !this.dirty, (_e, cx) => this.remove(cx)))));
  }
}
