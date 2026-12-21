// Folder dialog of the new-space menu's "Custom…": a space with plain Claude (no profile) in any folder.
// Opened as a dialog with props { args, profiles } (args: space.new's other arguments; profiles: the profile names).
//
// Type or paste a path ("~" works): the folders matching it are listed, Tab completes the picked (or first) one,
// Up/Down pick a row, Enter creates the space in the picked row, else in the typed folder. With nothing typed the
// list is the folders used lately (data/agent-launcher/custom-folders.json). "Browse…" is the system's folder picker.
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, readTextFile, writeTextFile, appHome, home, checking, pickFolder } from "herdr";
import * as fs from "fs/promises";
import { path } from "./lib.js";

const MAX_ROWS = 9;
const MAX_RECENT = 8;
const recentFile = () => `${appHome()}/data/agent-launcher/custom-folders.json`;
const tilde = (p) => { const h = path(home()); return p === h ? "~" : p.startsWith(h + "/") ? `~${p.slice(h.length)}` : p; };
const parse = (s) => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; } };
const folders = async (dir) => (await fs.readdir(dir || "/", { withFileTypes: true }))
  .filter((e) => e.isDirectory()).map((e) => e.name);   // the runtime's Dirent has isDirectory() only

export class SpaceFolder {
  init(_props, cx) {
    this.text = "";
    this.sel = -1;          // the picked row; -1: none (Create uses the typed folder)
    this.recent = [];
    this.recentRaw = null;  // the recents file as read, for writing it back
    this.matches = [];      // folders matching what is typed
    this.valid = false;     // what is typed is a folder
    this.gen = 0;
    this.input = InputState.new({ value: "" });
    this.input.on("change", (_e, cx) => this.changed(cx));
    this.input.on("submit", () => this.submit());
    this.focused = true;
    this.input.on("focus", (_e, cx) => { this.focused = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.focused = false; cx.notify(); });
    this.input.focus();
    cx.timer.after(600, () => this.input.focus());
    this.handle = cx.focus_handle();
    cx.spawn(async (cx) => {
      this.recentRaw = await readTextFile(recentFile()).catch(() => null);
      this.recent = parse(this.recentRaw);
      cx.notify();
    });
  }

  // The typed path, absolute, a trailing "/" kept (it means: list what is inside). "" when it isn't absolute.
  typed() {
    const raw = this.text.trim().replace(/\\/g, "/").replace(/^~(?=\/|$)/, path(home()));
    return /^(\/|[A-Za-z]:\/)/.test(raw) ? raw : "";
  }

  changed(cx) {
    this.text = this.input.value();
    this.sel = -1;
    const gen = ++this.gen, raw = this.typed();
    if (!raw) { this.matches = []; this.valid = false; cx.notify(); return; }
    cx.spawn(async (cx) => {
      const cut = raw.lastIndexOf("/"), parent = raw.slice(0, cut), prefix = raw.slice(cut + 1).toLowerCase();
      const [names, inside] = await Promise.all([folders(parent).catch(() => []), folders(path(raw)).then(() => true, () => false)]);
      if (gen !== this.gen) return;   // typed more since
      this.matches = names.filter((n) => n.toLowerCase().startsWith(prefix) && (prefix.startsWith(".") || !n.startsWith(".")))
        .sort((a, b) => a.localeCompare(b)).slice(0, MAX_ROWS).map((n) => `${parent}/${n}`);
      this.valid = inside;
      cx.notify();
    });
    cx.notify();
  }

  rows() { return this.text.trim() ? this.matches : this.recent.slice(0, MAX_ROWS); }

  fill(folder, cx) {
    this.input.set_value(`${tilde(folder)}/`);
    this.input.focus();
    this.changed(cx);
  }

  move(d) {
    const n = this.rows().length;
    if (!n) return;
    this.sel = this.sel < 0 ? (d > 0 ? 0 : n - 1) : (this.sel + d + n) % n;
  }

  chosen() {
    if (this.sel >= 0) return this.rows()[this.sel] ?? null;
    return this.valid ? path(this.typed()) || "/" : null;
  }

  // The folder's name; with its parent in front when the name alone would read as a profile
  // (claude-space takes a space's first word for the profile).
  name(folder) {
    if (folder === path(home())) return "~";
    const parts = folder.split("/").filter(Boolean), base = parts.pop() ?? "/";
    const first = base.toLowerCase().split(/[\s·/:]+/)[0];
    return (props()?.profiles ?? []).includes(first) && parts.length ? `${parts.pop()}/${base}` : base;
  }

  submit() {
    const folder = this.chosen();
    if (!folder) return;
    const p = props();
    if (!checking()) {
      const recent = [folder, ...this.recent.filter((f) => f !== folder)].slice(0, MAX_RECENT);
      writeTextFile(recentFile(), JSON.stringify(recent, null, 2) + "\n", this.recentRaw).catch(() => null);
    }
    closeOverlay(p.overlay);
    run("space.new", { ...(p.args ?? {}), name: this.name(folder), folder });
  }

  row(folder, i, t) {
    const cut = folder.lastIndexOf("/");
    return h_flex().id(`cf-${i}`).h(30).px(9).gap(10).rounded(7).items_center().flex_none().cursor_pointer()
      .when(i === this.sel, (el) => el.bg(t.selected)).hover((s) => s.bg(t.selected))
      .on_click((_e, cx) => this.fill(folder, cx))
      .child(div().flex_none().max_w(200).truncate().font_medium().text_color(t.foreground).child(folder.slice(cut + 1) || "/"))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(tilde(folder.slice(0, cut) || "/")));
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const rows = this.rows(), typed = this.text.trim();
    const chosen = this.chosen();
    const bad = Boolean(typed) && !chosen && !rows.length;
    const hint = chosen ? `Space "${this.name(chosen)}" in ${tilde(chosen)}`
      : !typed ? "Type or paste a folder, or pick one you used lately."
      : !this.typed() ? "Start with / or ~"
      : rows.length ? "Tab completes · keep typing, or pick a folder (↓)." : "No such folder.";
    const button = (id, text, primary, action, disabled = false) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => s.opacity(0.88)).on_click(action))
      .child(text);
    return v_flex().id("space-folder").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "down") this.move(1);
        else if (e.key === "up") this.move(-1);
        else if (e.key === "tab") { const r = rows[Math.max(this.sel, 0)]; if (r) this.fill(r, cx); }
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .w_full().h_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child("New space in a folder"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Folder"))
      .child(h_flex().gap(8).items_center()
        .child(Input.new(this.input).flex_1().h(36).px(10).rounded(9).border_1()
          .border_color(bad ? t.blocked : this.focused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
        .child(button("sf-browse", "Browse…", false, (_e, cx) => cx.spawn(async (cx) => {
          const f = await pickFolder({ prompt: "Choose" }).catch(() => null);
          if (f) this.fill(path(f), cx);
        }))))
      .child(div().pt(6).text_size(11.5).text_color(bad ? t.blocked : t.dim).truncate().child(hint))
      .child(div().pt(12).pb(4).px(9).text_size(11).text_color(t.dim).child(typed ? "Folders" : "Recent folders"))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().text_size(12.3)
        .children(rows.map((r, i) => this.row(r, i, t)))
        .when(!rows.length, (el) => el.child(div().px(9).py(6).text_size(11.5).text_color(t.dim)
          .child(typed ? "Nothing here matches." : "None yet."))))
      .child(h_flex().pt(14).gap(8).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child("↑↓ pick · Tab complete · Enter create"))
        .child(button("sf-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("sf-create", "Create", true, () => this.submit(), !chosen)));
  }
}
