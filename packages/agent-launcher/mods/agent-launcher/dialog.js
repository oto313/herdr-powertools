// The launcher's dialog (cmd+N, `mod.open`): two views, Tab switches.
//   New space   one row per profile: Enter makes a space from it (a profile that asks for more, such as a ticket
//               key, opens the extension's dialog first), Shift+Enter a tab here with that profile, 1–9 straight
//               away. Then "Custom…" (Claude in a folder you pick) and a blank space.
//   Profiles    the profiles of every profile folder (settings "profileDirs", managed at the bottom), edited in place: name (its folder), Ask ticket, Worktree, Chrome, Only
//               these MCP servers, the servers, its folder; Instructions / Settings open in the editor; Duplicate,
//               Remove (asked twice), Add profile. Saving also updates Herdr's + menu (profiles.js).
// Design adapted from herdr-claude-profiles by Ailio Technologies (MIT): see NOTICE.
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, terminals, focused, run, openOverlay, closeOverlay, props, theme, shared, setShared, checking, exec, pickFolder } from "herdr";
import { scriptArgv, isWindows, path } from "./lib.js";
import { asks } from "./extensions.js";
import * as P from "./profiles.js";

const VIEWS = ["new", "profiles"];
const MARK = { ansi6: "#22a99a", ansi3: "#e3814f", ansi4: "#5b8def", ansi5: "#8b7cf6", ansi2: "#3fae6a", ansi1: "#d9649a" };
const spaceDot = (t, space) => { const c = (shared("space.colors") ?? {})[space.id]; return !c ? t.dim : c.startsWith("#") ? c : (MARK[c] ?? t[c] ?? t.dim); };
// A profile's badge: the Claude glyph with a coloured dot, drawn here (vector icon + dot) rather than as an image,
// which would show only some draws later. The same colours as icons/profile-<n>.svg, which the + menu uses.
const DOTS = ["#8b7cf6", "#5b8def", "#22a99a", "#e3814f", "#3fae6a", "#d9649a"];
function badge(t, i) {
  return div().relative().size(22).flex_none()
    .child(svg("icons/claude.svg").size(22).text_color("#D97757"))
    .child(div().absolute().right(-2).bottom(-1).size(11).rounded(6).bg(t.popover).flex().items_center().justify_center()
      .child(div().size(8).rounded(4).bg(DOTS[i % DOTS.length])));
}
const home = (p) => p.replace(/^\/Users\/[^/]+|^\/home\/[^/]+/, "~");

// What a profile turns on, in a few words.
function summary(p) {
  const h = p.herdr, bits = [];
  if (h.askTicket) bits.push("ticket");
  if (h.worktree) bits.push("worktree");
  const mcp = [...(Array.isArray(h.mcp) ? h.mcp : []), ...p.ownMcp];
  if (mcp.length) bits.push(`${h.strictMcp ? "only " : ""}${mcp.length} MCP`);
  if (p.skills) bits.push(`${p.skills} skill${p.skills === 1 ? "" : "s"}`);
  if (h.chrome) bits.push("Chrome");
  if (h.folder) bits.push(home(path(h.folder)));
  return bits.join(" · ") || "plain";
}

export class LauncherDialog {
  init(_props, cx) {
    this.view = VIEWS.includes(props()?.view) ? props().view : "new";
    this.profiles = null;
    this.servers = [];
    this.asks = {};
    this.at = 0;
    this.edit = null;
    this.confirm = null; // the profile Remove was clicked once for
    this.error = null;
    this.handle = cx.focus_handle();
    this.handle.focus();
    cx.timer.after(400, () => { if (!this.edit) this.handle.focus(); });
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.argv = await scriptArgv("claude-space");
      this.asks = await asks().catch(() => ({}));
      await this.reload(cx);
    });
  }

  async reload(cx) {
    try {
      this.workspace = await P.workspace();
      this.sources = await P.sources();
      this.profiles = await P.list();
      // Each folder's workspace has its own mcp.json: the servers its profiles can name.
      this.serversOf = {};
      for (const src of this.sources) this.serversOf[src.workspace] ??= await P.servers(src.workspace);
      this.error = this.sources.length ? null : "No profile folders: add one under Profiles → Profile folders.";
      if (this.sources.length && !this.profiles.length) this.error = "No profiles yet: add one in Profiles.";
      await P.syncPrograms(this.profiles).catch((e) => { this.error = String(e?.message ?? e); });
    } catch (e) { this.profiles = []; this.error = String(e?.message ?? e); }
    cx.notify();
  }

  async close() { this.stopEdit(); }
  dismiss() { if (props()?.overlay) closeOverlay(props().overlay); }
  space() { return spaces().find((s) => s.active) ?? null; }
  // The profile the shown space runs: its terminals' claude.profile label.
  spaceProfile(space) {
    const id = space?.id.split("/").pop();
    return terminals().find((t) => t.labels?.["herdr.space"] === id && t.labels["claude.profile"])?.labels["claude.profile"] ?? null;
  }

  // ---- New space

  choices() {
    const list = (this.profiles ?? []).map((p, i) => ({ kind: "profile", p, i }));
    return [...list, { kind: "custom" }, { kind: "blank" }];
  }

  ask(p) {
    const q = Object.keys(p.herdr).find((k) => /^ask[A-Z]/.test(k) && p.herdr[k] === true);
    return q ? { question: q, by: this.asks[q] ?? null } : null;
  }

  // A new space from the profile (where: "space"), or a tab in this space running it ("tab").
  start(c, where = "space") {
    const argv = this.argv;
    if (c.kind === "blank") { this.dismiss(); return run("space.new"); }
    if (c.kind === "custom") {
      this.dismiss();
      return openOverlay({ mod: "agent-launcher", kind: "dialog", width: 560, height: 460,
        props: { role: "custom-folder", args: { argv: [...(argv ?? []), "--custom"] }, profiles: (this.profiles ?? []).map((p) => p.name) } });
    }
    const p = c.p, folder = path(p.herdr.folder) || p.workspace;
    if (where === "tab") { this.dismiss(); return run("tab.new", { name: p.name, argv: [...argv, "--profile", p.name], folder }); }
    const asked = this.ask(p);
    if (asked && !asked.by) { this.error = `${p.name} asks ${asked.question}: install the extension that asks it (ticket-workspaces).`; return; }
    this.dismiss();
    const args = folder ? { argv, folder } : { argv };
    if (asked) return openOverlay({ mod: asked.by.mod, kind: "dialog", width: asked.by.width ?? 560, height: asked.by.height ?? 520, props: { ...(asked.by.props ?? {}), template: p.name, args } });
    run("space.new", { name: p.name, ...args });
  }

  // ---- Profiles

  startEdit(p, cx, from = null) {
    this.stopEdit();
    const field = (value, placeholder) => { const i = InputState.new({ value, placeholder }); i.on("submit", (_e, cx) => this.saveEdit(cx)); return i; };
    const h = p?.herdr ?? {};
    const e = {
      original: from ? null : p, from: from?.dir ?? null,
      // Where a new one goes: the folder of what it copies, else the first profile folder (chips when there are more).
      root: p?.root ?? from?.root ?? this.sources?.[0]?.root ?? null,
      name: field(from ? `${from.name}-copy` : p?.name ?? "", "dev, review, ops…"),
      folder: field(h.folder ?? "", p?.workspace ? `${home(p.workspace)} (its workspace)` : "its workspace"),
      flags: { askTicket: !!h.askTicket, worktree: !!h.worktree, chrome: !!h.chrome, strictMcp: !!h.strictMcp },
      worktreePath: typeof h.worktree === "string" ? h.worktree : null,
      mcp: new Set(Array.isArray(h.mcp) ? h.mcp : []),
      error: null,
    };
    if (from) { e.flags = { askTicket: !!from.herdr.askTicket, worktree: !!from.herdr.worktree, chrome: !!from.herdr.chrome, strictMcp: !!from.herdr.strictMcp }; e.mcp = new Set(from.herdr.mcp ?? []); e.folder.set_value(from.herdr.folder ?? ""); }
    this.edit = e;
    e.name.focus();
    cx.timer.after(300, () => { if (this.edit === e) e.name.focus(); });
    cx.notify();
  }

  stopEdit() {
    if (!this.edit) return;
    for (const i of [this.edit.name, this.edit.folder]) i.release();
    this.edit = null;
  }

  cancelEdit(cx) { this.stopEdit(); this.handle.focus(); cx.notify(); }

  saveEdit(cx) {
    const e = this.edit;
    if (!e || e.saving) return;
    const name = (e.name.value() ?? "").trim();
    if (!P.NAME.test(name)) { e.error = "Name: lowercase letters, digits, - . _ (it is the folder's name)."; return cx.notify(); }
    e.saving = true; e.error = null; cx.notify();
    cx.spawn(async (cx) => {
      try {
        let dir;
        if (e.original) dir = await P.rename(e.original.dir, name);
        else { await P.create(name, e.root, e.from); dir = `${e.root}/${name}`; }
        const folder = (e.folder.value() ?? "").trim();
        await P.saveHerdr(dir, {
          askTicket: e.flags.askTicket, chrome: e.flags.chrome, strictMcp: e.flags.strictMcp,
          // A worktree path typed into herdr.json by hand is kept while Worktree stays on.
          worktree: e.flags.worktree ? (e.worktreePath ?? true) : false,
          mcp: e.mcp.size ? [...e.mcp].sort() : null,
          folder: folder || null,
        });
        this.stopEdit();
        this.handle.focus();
        await this.reload(cx);
      } catch (err) { e.saving = false; e.error = String(err?.message ?? err); cx.notify(); }
    });
  }

  removeProfile(p, cx) {
    if (this.confirm !== p.name) {
      const mark = this.confirm = p.name;
      cx.timer.after(3000, (cx) => { if (this.confirm === mark) { this.confirm = null; cx.notify(); } });
      return cx.notify();
    }
    this.confirm = null;
    cx.spawn(async (cx) => {
      try { await P.remove(p.dir); } catch (e) { this.error = String(e?.message ?? e); }
      await this.reload(cx);
    });
  }

  // A profile's file in the editor beside the terminals (Power Tools' file-editor), else the system's.
  openFile(p, file) {
    const target = `${p.dir}/${file}`, tab = focused()?.tab;
    this.dismiss();
    const here = tab && spaces().flatMap((s) => s.tabs).some((t) => t.id === tab);
    if (here) {
      setShared("file-editor.open", { tab, path: target, on: null, at: Date.now() });
      run("pane.split", { direction: "right", mod: "file-editor", props: { tab } });
    } else exec(isWindows() ? "explorer" : "open", [target]).catch(() => null);
  }
  openFolder(p) {
    this.dismiss();
    exec(isWindows() ? "explorer" : "open", [isWindows() ? p.dir.replace(/\//g, "\\") : p.dir]).catch(() => null);
  }

  // ---- keys

  onKey(e, cx) {
    if (this.edit) { if (e.key === "escape") this.cancelEdit(cx); return; }
    if (e.key === "escape") { this.dismiss(); return; }
    if (e.modifiers.control || e.modifiers.platform) return;
    if (e.key === "tab") {
      const step = e.modifiers.shift ? VIEWS.length - 1 : 1;
      this.view = VIEWS[(VIEWS.indexOf(this.view) + step) % VIEWS.length];
      return cx.notify();
    }
    if (this.view === "profiles") { if (e.key === "n" || e.key === "a") this.startEdit(null, cx); return; }
    const list = this.choices(), k = e.key;
    if (k === "down" || k === "j") this.at = (this.at + 1) % list.length;
    else if (k === "up" || k === "k") this.at = (this.at - 1 + list.length) % list.length;
    else if (/^[1-9]$/.test(k) && Number(k) <= (this.profiles ?? []).length) return this.start(list[Number(k) - 1]);
    else if (k === "enter") return this.start(list[this.at], e.modifiers.shift && list[this.at].kind === "profile" ? "tab" : "space");
    else return;
    cx.notify();
  }

  // ---- drawing (after herdr-claude-profiles)

  button(t, id, text, onClick, strong = false, danger = false) {
    return div().id(id).px(9).h(24).flex_none().rounded(6).flex().items_center().text_size(11.5)
      .bg(danger ? t.blocked : strong ? t.accent : t.raised).text_color(danger ? "#ffffff" : strong ? t.accent_foreground : t.muted)
      .hover((s) => (strong || danger ? s.opacity(0.9) : s.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(text);
  }
  chip(t, id, text, on, onClick) {
    return div().id(id).px(9).h(24).flex_none().rounded(6).flex().items_center().text_size(11.5)
      .bg(on ? t.accent : t.raised).text_color(on ? t.accent_foreground : t.muted)
      .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); }).child(text);
  }
  pill(t, text, color) {
    return div().px(7).h(18).flex_none().rounded(9).items_center().flex().text_size(10.5).border(1).border_color(color).text_color(color).child(text);
  }
  // The two views as a segmented control: the shown one filled, the other plainly a button (border, hover, pointer).
  tabButton(t, view, text) {
    const on = this.view === view;
    return h_flex().id(`view-${view}`).px(12).h(28).gap(6).rounded(6).items_center().cursor_pointer()
      .text_size(13).font_medium()
      .when(on, (el) => el.bg(t.accent).text_color(t.accent_foreground))
      .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => { if (this.view !== view) this.stopEdit(); this.view = view; cx.notify(); })
      .child(text);
  }
  tabs(t) {
    return h_flex().p(2).gap(2).rounded(8).border_1().border_color(t.input).bg(t.background).flex_none()
      .child(this.tabButton(t, "new", "New space"))
      .child(this.tabButton(t, "profiles", "Profiles"));
  }

  newRow(t, c, i, current) {
    const selected = i === this.at;
    const base = h_flex().id(`n-${i}`).h(44).px(10).gap(12).rounded(7).items_center().flex_none()
      .bg(selected ? t.selected : "#00000000").hover((s) => s.bg(selected ? t.selected : t.hover))
      .on_click(() => this.start(c));
    if (c.kind !== "profile") {
      const custom = c.kind === "custom";
      return base
        .child(custom ? image("icons/claude.svg").size(22).flex_none() : div().w(22).flex_none().text_center().text_size(16).text_color(t.muted).child("+"))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(13).text_color(t.foreground).child(custom ? "Custom…" : "Blank space"))
          .child(div().text_size(11).text_color(t.dim).child(custom ? "Claude in a folder you pick, no profile" : "a shell")));
    }
    const p = c.p, asked = this.ask(p);
    return base
      .child(badge(t, c.i))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(7).items_center()
          .child(div().truncate().text_size(13).text_color(t.foreground).child(`Claude · ${p.name}${asked ? "…" : ""}`))
          .when(current === p.name, (el) => el.child(this.pill(t, "this space", t.accent))))
        .child(div().truncate().text_size(11).text_color(asked && !asked.by ? t.blocked : t.dim)
          .child(asked && !asked.by ? `needs an extension for ${asked.question}` : summary(p))))
      .child(div().w(14).flex_none().text_size(11).text_color(t.dim).child(c.i < 9 ? String(c.i + 1) : ""));
  }

  editor(t) {
    const e = this.edit;
    const field = (label, input) => h_flex().gap(10).items_center()
      .child(div().w(70).flex_none().text_size(11.5).text_color(t.dim).child(label))
      .child(Input.new(input).h(28).flex_1().min_w(0).px(8).rounded(6).border(1).border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground));
    const flag = (key, label) => this.chip(t, `flag-${key}`, label, e.flags[key], (cx) => { e.flags[key] = !e.flags[key]; cx.notify(); });
    const title = e.original ? `Edit ${e.original.name}` : e.from ? "Duplicate profile" : "New profile";
    // A profile's workspace, whose mcp.json lists the servers it can name.
    const ws = e.original?.workspace ?? this.sources?.find((src) => src.root === e.root)?.workspace;
    const servers = this.serversOf?.[ws] ?? [];
    const many = (this.sources ?? []).length > 1;
    return v_flex().mx(5).p(10).gap(7).rounded(8).bg(t.raised).flex_none()
      .child(div().text_size(12).font_semibold().text_color(t.foreground).child(title))
      .child(field("Name", e.name))
      // A new profile in which folder (an edited one stays where it is).
      .when(!e.original && many, (el) => el.child(h_flex().gap(10).items_start()
        .child(div().w(70).flex_none().pt(4).text_size(11.5).text_color(t.dim).child("In"))
        .child(h_flex().flex_1().flex_wrap().gap(5).children(this.sources.map((src, i) =>
          this.chip(t, `root-${i}`, home(src.root), e.root === src.root, (cx) => { e.root = src.root; cx.notify(); }))))))
      .child(h_flex().gap(10).items_start()
        .child(div().w(70).flex_none().pt(4).text_size(11.5).text_color(t.dim).child("Starts"))
        .child(h_flex().flex_1().flex_wrap().gap(5)
          .child(flag("askTicket", "Ask ticket")).child(flag("worktree", "Worktree")).child(flag("chrome", "Chrome"))))
      .child(h_flex().gap(10).items_start()
        .child(div().w(70).flex_none().pt(4).text_size(11.5).text_color(t.dim).child("MCP"))
        .child(h_flex().flex_1().flex_wrap().gap(5)
          .when(!servers.length, (el) => el.child(div().pt(4).text_size(11).text_color(t.dim).child(ws ? `no mcp.json in ${home(ws)}` : "no workspace")))
          .children(servers.map((s) => this.chip(t, `mcp-${s}`, s, e.mcp.has(s), (cx) => { if (e.mcp.has(s)) e.mcp.delete(s); else e.mcp.add(s); cx.notify(); })))
          .child(flag("strictMcp", "Only these"))))
      .child(field("Folder", e.folder))
      .child(h_flex().gap(8).items_center().pt(2)
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(e.error ? t.blocked : t.dim)
          .child(e.error ?? (e.original ? "Renaming renames its folder." : "Makes its folder with herdr.json and AGENTS.md.")))
        .child(this.button(t, "edit-cancel", "Cancel", (cx) => this.cancelEdit(cx)))
        .child(this.button(t, "edit-save", e.saving ? "Saving…" : "Save", (cx) => this.saveEdit(cx), true)));
  }

  profilesView(t, list) {
    const rows = list.map((p, i) => {
      if (this.edit?.original?.name === p.name) return this.editor(t);
      return h_flex().id(`e-${p.name}`).min_h(48).px(10).py(5).gap(8).rounded(7).items_center().flex_none()
        .hover((s) => s.bg(t.hover))
        .child(div().mr(4).child(badge(t, i)))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(13).text_color(t.foreground).child(p.name))
          .child(div().truncate().text_size(11).text_color(p.shadowed.length ? t.blocked : t.dim)
            .child([summary(p), (this.sources ?? []).length > 1 ? home(p.root) : null,
              p.shadowed.length ? `also in ${p.shadowed.map((d) => home(d.slice(0, d.lastIndexOf("/")))).join(", ")} (not used)` : null].filter(Boolean).join(" · "))))
        .when(p.hasAgents, (el) => el.child(this.button(t, `md-${p.name}`, "Instructions", () => this.openFile(p, "AGENTS.md"))))
        .child(this.button(t, `dir-${p.name}`, isWindows() ? "Explorer" : "Finder", () => this.openFolder(p)))
        .child(this.button(t, `edit-${p.name}`, "Edit", (cx) => this.startEdit(p, cx)))
        .child(this.button(t, `dup-${p.name}`, "Duplicate", (cx) => this.startEdit(p, cx, p)))
        .child(this.button(t, `rm-${p.name}`, this.confirm === p.name ? "Sure?" : "Remove", (cx) => this.removeProfile(p, cx), false, this.confirm === p.name));
    });
    const adding = this.edit && !this.edit.original;
    return v_flex().px(5).gap(2)
      .children(rows)
      .child(adding ? div().pt(4).child(this.editor(t))
        : h_flex().id("add").mx(5).mt(4).h(36).px(10).gap(8).rounded(7).items_center().flex_none()
          .border(1).border_color(t.border).text_color(t.muted).text_size(12.5)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.startEdit(null, cx))
          .child(div().child("+")).child(div().child("Add profile")))
      .child(this.foldersView(t));
  }

  // Where profiles come from (settings "profileDirs", global): in order, the first that has a name wins. Without any
  // set, <workspace>/profiles. Adding the first keeps that one in the list, so no profile goes missing.
  foldersView(t) {
    const srcs = this.sources ?? [];
    const configured = srcs.some((src) => src.configured);
    const save = (dirs, cx) => cx.spawn(async (cx) => {
      try { await P.setSources(dirs); } catch (e) { this.error = String(e?.message ?? e); }
      await this.reload(cx);
    });
    const add = (cx) => cx.spawn(async (cx) => {
      const dir = await pickFolder({ prompt: "Use as profile folder" }).catch(() => null);
      if (!dir) return;
      const now = srcs.map((src) => src.root);
      if (!now.includes(path(dir))) save([...now, dir], cx);
    });
    const row = (src, i) => h_flex().id(`src-${i}`).h(34).px(10).gap(8).rounded(7).items_center().flex_none().hover((s) => s.bg(t.hover))
      .child(div().w(16).flex_none().text_size(11).text_color(t.dim).child(String(i + 1)))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(12.5).text_color(t.foreground).child(home(src.root)))
        .when(!configured, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("the workspace's, until you add folders"))))
      .child(this.button(t, `src-open-${i}`, isWindows() ? "Explorer" : "Finder", () => this.openFolder({ dir: src.root })))
      .when(configured && srcs.length > 1, (el) => el.child(this.button(t, `src-rm-${i}`, "Remove", (cx) => save(srcs.filter((x) => x !== src).map((x) => x.root), cx))));
    return v_flex().mt(12).gap(2)
      .child(h_flex().px(10).pb(2).gap(8).items_center()
        .child(div().flex_1().text_size(11).font_semibold().text_color(t.dim).child("Profile folders"))
        .child(div().text_size(10.5).text_color(t.dim).child("everywhere · first one wins a name")))
      .children(srcs.map(row))
      .child(h_flex().id("src-add").mx(5).mt(2).h(32).px(10).gap(8).rounded(7).items_center().flex_none()
        .border(1).border_color(t.border).text_color(t.muted).text_size(12)
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => add(cx))
        .child(div().child("+")).child(div().child("Add folder…")));
  }

  render() {
    const t = theme();
    const space = this.space(), current = this.spaceProfile(space);
    const list = this.profiles ?? [];
    const choices = this.choices();
    this.at = Math.min(this.at, choices.length - 1);

    const header = h_flex().px(14).pt(14).pb(10).gap(10).items_center().flex_none()
      .child(image("icons/claude.svg").size(20).flex_none())
      .child(v_flex().flex_1().min_w(0).gap(6)
        .child(h_flex().items_center().child(this.tabs(t)))
        .child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
          .when(Boolean(space), (el) => el
            .child(div().w(7).h(7).rounded(4).flex_none().bg(spaceDot(t, space)))
            .child(div().truncate().child(space.name))
            .child(div().child("·")).child(div().truncate().child(current ? `runs ${current}` : "no profile")))));

    const body = this.profiles === null
      ? div().px(14).py(16).text_size(12).text_color(t.dim).child("Reading profiles…")
      : this.view === "profiles" ? this.profilesView(t, list)
        : v_flex().px(5).gap(2).children(choices.map((c, i) => this.newRow(t, c, i, current)));

    const hint = (k, what) => h_flex().gap(4).items_center()
      .child(div().px(5).h(17).rounded(4).bg(t.raised).text_color(t.muted).text_size(10.5).flex().items_center().child(k))
      .child(div().text_color(t.dim).child(what));
    const footer = v_flex().flex_none().mt(6)
      .child(div().h(1).mx(5).bg(t.border))
      .when(Boolean(this.error), (el) => el.child(div().px(14).pt(8).text_size(11).text_color(t.blocked).child(this.error)))
      .child(h_flex().px(14).py(10).gap(12).items_center().text_size(11)
        .when(this.view === "new", (el) => el.child(hint("↵", "new space")).child(hint("⇧↵", "tab here")).child(hint("1–9", "start")))
        .when(this.view === "profiles", (el) => el.child(hint("N", "new profile")))
        .child(hint("⇥", this.view === "new" ? "profiles" : "new space"))
        .child(div().flex_1())
        .when(Boolean(this.sources?.length), (el) => el.child(div().id("ws").px(7).h(22).rounded(5).flex().items_center().text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(home(this.sources[0].root))
          .on_click(() => this.openFolder({ dir: this.sources[0].root })).child("Open profiles folder"))));

    return v_flex().id("agent-launcher").size_full().bg(t.popover).text_size(12.8)
      .track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx))
      .child(header)
      .child(v_flex().id("body").flex_1().min_h(0).overflow_y_scrollbar().child(body))
      .child(footer);
  }
}
