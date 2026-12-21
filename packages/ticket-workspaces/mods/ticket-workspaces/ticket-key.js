// Ticket dialog for space-templates: asks for the Jira key, with autocomplete, and always names the space
// "<template> <KEY>", so the launcher knows the template whatever is typed or pasted.
// Opened as a dialog with props { template, args } (args: space.new's other arguments).
//
// Suggestions: with nothing typed, the ticket groups of settings.json "tickets.groups" (default: the person's open
// tickets), then the ones they viewed lately (bin/ticket-search,
// cached in data/ticket-workspaces/ticket-suggestions.json so they show at once). Typing filters those by key and
// summary, and after a short pause also searches Jira (text, or the exact key). Up/Down pick a row, Enter takes it;
// with no row picked, Enter uses the key typed (or none: a space without a ticket).
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { run, props, closeOverlay, theme, readTextFile, appHome, checking } from "herdr";
import { runScript } from "./lib.js";

const KEY = /[A-Za-z][A-Za-z0-9]+-[0-9]+/;
const KEY_ONLY = /^\s*[A-Za-z][A-Za-z0-9]+-[0-9]+\s*$/;
const NO_TICKET = { none: true, key: "" };   // "Create on master": a space without a ticket
const MAX_ROWS = 8;
const DEBOUNCE_MS = 280;

const parse = (s) => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };

export class SpaceTicket {
  init(_props, cx) {
    this.text = "";
    this.sel = -1;            // the picked row; -1: none (Create uses the typed key, or is off with nothing typed)
    this.suggestions = [];    // the person's tickets (no query)
    this.loading = true;
    this.remote = { q: null, items: [] };
    this.searching = null;    // the query a Jira search is running for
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
    if (checking()) { this.loading = false; return; }
    cx.spawn(async (cx) => {
      const cached = parse(await readTextFile(`${appHome()}/data/ticket-workspaces/ticket-suggestions.json`).catch(() => null));
      if (cached.length) { this.suggestions = cached; cx.notify(); }
      const r = await runScript("ticket-search", []).catch(() => null);
      const fresh = r?.code === 0 ? parse(r.stdout) : [];
      if (fresh.length || !cached.length) this.suggestions = fresh;
      this.loading = false;
      cx.notify();
    });
  }

  // A pasted URL or "ABC-1234 some words" works too: only the key is used.
  key() { return this.text.match(KEY)?.[0]?.toUpperCase() ?? ""; }
  query() { return this.key() || this.text.trim(); }

  changed(cx) {
    this.text = this.input.value();
    const q = this.query();
    this.sel = q ? 0 : -1;
    const gen = ++this.gen;
    if (q.length >= 2 && this.remote.q !== q) {
      cx.timer.after(DEBOUNCE_MS, (cx) => {
        if (gen !== this.gen) return;   // typed more since
        this.searching = q; cx.notify();
        cx.spawn(async (cx) => {
          const r = await runScript("ticket-search", [q]).catch(() => null);
          if (this.searching === q) this.searching = null;
          if (q === this.query()) { this.remote = { q, items: r?.code === 0 ? parse(r.stdout) : [] }; this.clampSel(); }
          cx.notify();
        });
      });
    }
    this.clampSel();
    cx.notify();
  }

  rows() {
    const q = this.query(), key = this.key();
    const remote = this.remote.q === q ? this.remote.items : [];
    if (!q) return this.suggestions.slice(0, MAX_ROWS);
    if (key && !KEY_ONLY.test(this.text)) {
      // A link or "ABC-123 some words": that one ticket.
      const hit = [...this.suggestions, ...remote].find((t) => t.key === key);
      return [hit ?? this.typedRow(key)];
    }
    if (key) {
      // Just a key, maybe a partial one (HCP-181): every known ticket whose key starts with it, the exact one first.
      // Without an exact match, the key as typed is the last row: a ticket Jira doesn't have (or can't show) works too.
      const local = this.suggestions.filter((t) => t.key.startsWith(key));
      const seen = new Set(local.map((t) => t.key));
      const all = [...local, ...remote.filter((t) => !seen.has(t.key))];
      const exact = all.findIndex((t) => t.key === key);
      if (exact > 0) all.unshift(...all.splice(exact, 1));
      return exact >= 0 ? all.slice(0, MAX_ROWS) : [...all.slice(0, MAX_ROWS - 1), this.typedRow(key)];
    }
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const local = this.suggestions.filter((t) => { const s = `${t.key} ${t.summary} ${t.group ?? ""}`.toLowerCase(); return words.every((w) => s.includes(w)); });
    const seen = new Set(local.map((t) => t.key));
    return [...local, ...remote.filter((t) => !seen.has(t.key))].slice(0, MAX_ROWS);
  }

  // A key as typed, for a ticket not (yet) found in Jira.
  typedRow(key) {
    return { key, unknown: true, summary: this.searching === key ? "Looking it up…" : "Not found in Jira · use this key anyway" };
  }

  clampSel() {
    const n = this.rows().length;
    if (!n) this.sel = -1;
    else if (this.sel >= n) this.sel = n - 1;
  }

  move(d) {
    const n = this.rows().length;
    if (!n) return;
    this.sel = this.sel < 0 ? (d > 0 ? 0 : n - 1) : (this.sel + d + n) % n;
  }

  submit(pick) {
    const p = props();
    const row = pick ?? (this.sel >= 0 ? this.rows()[this.sel] : null);
    const key = row ? row.key : this.key();       // NO_TICKET has key ""
    if (!key && !row?.none) return;               // Create/Enter with no ticket chosen: off (Create on master is for that)
    closeOverlay(p.overlay);
    run("space.new", { ...(p.args ?? {}), name: key ? `${p.template} ${key}` : p.template });
  }

  row(t, i, theme_) {
    const th = theme_, on = i === this.sel;
    const statusColor = t.category === "done" ? th.dim : t.category === "indeterminate" ? th.accent : th.muted;
    return h_flex().id(`tk-${t.key}`).h(34).px(9).gap(10).rounded(7).items_center().flex_none().cursor_pointer()
      .when(on, (el) => el.bg(th.selected)).hover((s) => s.bg(th.selected))
      .on_click(() => this.submit(t))
      .child(div().w(6).h(6).rounded(3).flex_none().when(Boolean(t.mine), (el) => el.bg(th.accent)))
      .child(div().w(92).flex_none().text_size(12.3).font_medium().text_color(th.foreground).child(t.key))
      .child(div().flex_1().min_w(0).truncate().text_size(12.3).text_color(t.unknown ? th.dim : th.foreground).child(t.summary ?? ""))
      .when(Boolean(t.group) && !t.mine, (el) => el.child(div().flex_none().px(6).py(1).rounded(5).border_1().border_color(th.border)
        .text_size(10.5).text_color(th.muted).child(t.group)))
      .when(Boolean(t.status), (el) => el.child(div().flex_none().max_w(130).truncate().text_size(11).text_color(statusColor).child(t.status)));
  }

  render() {
    const t = theme();
    const p = props() ?? {};
    const rows = this.rows();
    const key = this.key(), typed = this.text.trim();
    const picked = this.sel >= 0 ? rows[this.sel] : null;
    const chosen = picked ? picked.key : key;
    const bad = typed && !chosen;
    const hint = bad ? (this.searching ? "Searching Jira…" : "No matching ticket. Type a key like ABC-1234, or use Create on master.")
      : chosen ? `Space: ${p.template} ${chosen}${picked?.unknown && !this.searching ? " (not found in Jira)" : ""}`
      : `Pick a ticket (↓), type to search, or paste a key or Jira link. No ticket: Create on master.`;
    const listTitle = typed ? (this.searching ? "Matches · searching Jira…" : "Matches")
      : this.loading && !rows.length ? "Loading your tickets…" : "Suggested tickets";
    const button = (id, text, primary, action, disabled = false) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium()
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click(action))
      .child(text);
    return v_flex().id("space-ticket").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(props().overlay);
        else if (e.key === "down") this.move(1);
        else if (e.key === "up") this.move(-1);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .w_full().h_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().child(`New ${p.template} space`))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().pt(16).pb(7).text_size(11.5).text_color(t.dim).child("Jira ticket"))
      .child(Input.new(this.input).h(36).px(10).rounded(9).border_1()
        .border_color(bad ? t.blocked : this.focused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(div().pt(6).text_size(11.5).text_color(bad ? t.blocked : t.dim).truncate().child(hint))
      .child(div().pt(12).pb(4).px(9).text_size(11).text_color(t.dim).child(listTitle))
      .child(v_flex().flex_1().min_h(0).overflow_y_scrollbar().text_size(12.3)
        .children(rows.map((r, i) => this.row(r, i, t)))
        .when(!rows.length && !this.loading && !this.searching, (el) => el.child(div().px(9).py(6).text_size(11.5).text_color(t.dim)
          .child(typed ? "Nothing here matches." : "No tickets found (is the Jira token set up? see AGENTS.md)."))))
      .child(h_flex().pt(14).gap(8).items_center()
        .child(div().flex_1().text_size(11).text_color(t.dim).child("↑↓ pick · Enter create"))
        .child(button("st-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("st-none", "Create on master", false, () => this.submit(NO_TICKET)))
        .child(button("st-create", "Create", true, () => this.submit(), !chosen)));
  }
}
