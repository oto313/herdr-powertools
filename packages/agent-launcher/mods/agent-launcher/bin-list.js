// The bin (props.role "bin-list"; the palette's "Bin…"): each binned space with how long it has been there,
// Restore, and Delete (the bin-delete dialog, which shows what extensions remove with it). Also "Move this space to
// the bin" for the shown space. Esc closes.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { spaces, theme, props, closeOverlay, run } from "herdr";
import { binned, restore, askDelete, toBin, ago } from "./bin.js";

export class BinList {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }
  render() {
    const t = theme();
    const bin = binned(), sp = spaces();
    const shown = sp.find((s) => s.active);
    const rows = sp.filter((s) => bin[s.id]).sort((a, b) => (bin[b.id].at ?? 0) - (bin[a.id].at ?? 0));
    const button = (id, label, tip, fn, color) => div().id(id).flex_none().px(8).h(24).flex().items_center().rounded(6).cursor_pointer()
      .text_size(12).text_color(color ?? t.foreground).bg(t.raised).hover((s) => s.bg(t.hover)).tooltip(tip).on_click(fn).child(label);
    const row = (s) => h_flex().id(`binlist-${s.id}`).h(36).flex_none().px(10).gap(8).items_center().rounded(8).hover((x) => x.bg(t.hover))
      .child(div().id(`binlist-name-${s.id}`).flex_1().min_w(0).truncate().text_color(t.foreground).cursor_pointer().tooltip("Show it")
        .on_click(() => run("space.select", { id: s.id })).child(s.name))
      .when(Boolean(bin[s.id].dirty), (el) => el.child(div().flex_none().text_size(11).text_color(t.blocked).child("uncommitted")))
      .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(bin[s.id].at ?? Date.now())))
      .child(button(`binlist-restore-${s.id}`, "Restore", "Back from the bin: its chats resume", () => restore(s.id)))
      .child(button(`binlist-delete-${s.id}`, "Delete", "Close it for good, with what extensions keep for it", () => {
        closeOverlay(props()?.overlay);
        askDelete(s.id);
      }, t.blocked));
    return v_flex().id("bin-list").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props()?.overlay); cx.stop_propagation(); } })
      .size_full().p(12).gap(8).bg(t.popover).text_size(13)
      .child(h_flex().items_center().child(div().flex_1().font_semibold().text_color(t.foreground).child("Bin"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(rows.length
        ? v_flex().id("bin-list-rows").flex_1().min_h(0).overflow_y_scrollbar().gap(2).children(rows.map(row))
        : div().flex_1().text_color(t.dim).child("The bin is empty."))
      .when(Boolean(shown) && !bin[shown?.id], (el) => el.child(h_flex().pt(4).justify_end()
        .child(button("binlist-add", `Move “${shown.name}” to the bin`, "Pause its chats and put it away", () => { closeOverlay(props()?.overlay); toBin(shown.id); }))));
  }
}
