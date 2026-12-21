// The tab bar (role "tabs"): Herdr's shipped tabs mod, plus what ties it to the other views of this mod and to
// the Git panel (Power Tools' git-panel) and herdr-bots mods. Settings "tabs" turns the extras off one by one, or all with
// "enabled": false, which leaves a bar that behaves like Herdr's own.
//
// Extras:
// - Quick actions button (repoButton): in a ticket space or a space inside a workspace (a repositories.yaml above
//   one of its terminals), with ticket-workspaces installed: its repos, to open in Finder, a terminal or VS Code.
// - Panel buttons (panels): Git ("graph"), Bots ("bots"), Ticket ("ticket", in ticket spaces). A button shows
//   only when the layout's panel-body has a child with that id, so a missing mod shows no dead button.
// - The active tab's × runs workspace-tabs.close-tab (closing.js), so a space outlives its
//   last tab.
import { div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, terminals, run, openOverlay, theme, window, shared, layout, settings as appSettings, checking, home, appHome } from "herdr";
import * as fs from "fs/promises";
import { settings, json } from "./lib.js";
// Handover is agent-launcher's: the button only reads its state (shared "agent-launcher.handover", by terminal) and
// runs its commands, which a copy of it that is always shown (its service block) takes.
const pendingHandovers = () => { const all = shared("agent-launcher.handover"); return all && typeof all === "object" ? all : {}; };
// The shown tab's Claude chat (the focused pane when it is one) on this computer, or null: what agent-launcher hands over.
function handoverTarget() {
  const space = spaces().find((s) => s.active), tab = space?.tabs?.find((t) => t.active);
  if (!tab || space.machine) return null;
  const chats = panes().filter((p) => p.tab === tab.id && p.terminal && p.program?.key === "claude");
  return (chats.find((p) => p.focused) ?? chats[0]) ?? null;
}
// The extension mods this bar has buttons for, by whether their folder is there.
const installed = {};
async function has(mod) {
  if (!(mod in installed)) { try { installed[mod] = await fs.exists(`${appHome()}/mods/${mod}/main.js`); } catch { installed[mod] = false; } }
  return installed[mod];
}

const EXTRA_PANELS = { graph: ["Git", "mods/workspace-chrome/git-branch.svg"], bots: ["Bots", "mods/herdr-bots/bot.svg"], ticket: ["Ticket", "mods/workspace-chrome/file-text.svg"] };
const DEFAULTS = { enabled: true, repoButton: true, panels: Object.keys(EXTRA_PANELS) };

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// Same as the agents mod: drops a status glyph, keeps a leading bracket or quote.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

// A tab Herdr named (unnamed, or after its program) follows its agent's live
// title, as the agents list does; a name the person gave stays.
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

// The nearest folder at or above `dir` holding a repositories.yaml (this mod's workspace), or null.
async function workspaceOf(dir, seen) {
  // Mods may only read inside home: stop there (fs.exists throws outside it).
  // Windows hands out C:\… paths: compared with / between the parts.
  const top = home().replace(/\\/g, "/").replace(/\/$/, "");
  for (let d = dir.replace(/\\/g, "/").replace(/^~(?=\/|$)/, top).replace(/\/$/, ""); d.startsWith(top + "/"); d = d.slice(0, d.lastIndexOf("/"))) {
    if (!(d in seen)) { try { seen[d] = await fs.exists(`${d}/repositories.yaml`); } catch { seen[d] = false; } }
    if (seen[d]) return d;
  }
  return null;
}

function readOptions(s) {
  const t = s?.tabs ?? {};
  const enabled = t.enabled !== false;
  return {
    enabled,
    repoButton: enabled && t.repoButton !== false,
    panels: enabled ? (Array.isArray(t.panels) ? t.panels : DEFAULTS.panels).filter((p) => p in EXTRA_PANELS) : [],
  };
}

export class TabBar {
  init(_props, cx) {
    this.opts = { ...DEFAULTS };
    this.repoSpaces = new Set();
    this.pressed = null;
    this.scroll = ScrollHandle.new();
    try { this.panels = JSON.parse(localStorage.getItem("tabs.panels") ?? "null"); } catch { this.panels = null; }
    if (!this.panels || typeof this.panels !== "object" || Array.isArray(this.panels)) this.panels = {};
    // Once: carry over each space's panel from the tabs-graph mod this view replaced.
    if (!localStorage.getItem("tabs.imported")) json(`${appHome()}/data/tabs-graph/store.json`).then((old) => {
      try { const p = JSON.parse(old?.panels ?? "{}"); if (p && typeof p === "object" && !Array.isArray(p)) this.panels = { ...p, ...this.panels }; } catch {}
      localStorage.setItem("tabs.panels", JSON.stringify(this.panels));
      localStorage.setItem("tabs.imported", "1");
    });
    this.swipe = { acc: 0, steps: 0, at: 0, last: 0 };
    if (checking()) return;
    has("agent-launcher").then(() => has("ticket-workspaces")).then(() => cx.notify());
    // Settings are read again every ~30 s; the spaces that get the Quick actions button every 2 s.
    cx.spawn(async (cx) => {
      let seen = {};
      for (let n = 0; ; n++) {
        if (n % 15 === 0) {
          const opts = readOptions(await settings());
          if (JSON.stringify(opts) !== JSON.stringify(this.opts)) { this.opts = opts; cx.notify(); }
          seen = {};
        }
        const found = new Set();
        if (this.opts.repoButton) for (const s of spaces()) {
          const tabs = new Set((s.tabs ?? []).map(t => t.id));
          for (const p of panes()) if (tabs.has(p.tab) && p.cwd && await workspaceOf(p.cwd, seen)) { found.add(s.id); break; }
        }
        if ([...found].sort().join() !== [...this.repoSpaces].sort().join()) { this.repoSpaces = found; cx.notify(); }
        await cx.sleep(2000);
      }
    });
  }

  // One tab per wheel notch. A touchpad or smooth-scrolling mouse sends many
  // small events per gesture: a short swipe or one smoothed notch (about
  // 25 px) switches one tab, a longer swipe keeps going a tab per 60 px, at
  // most one every 100 ms so each shows.
  wheel(e) {
    if (e.delta_lines) {
      if (e.delta_lines.y) run(e.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const s = this.swipe, now = Date.now();
    // Phases often arrive only as moves (a macOS touchpad included): a pause
    // or a turn starts a new gesture.
    if (e.touch_phase === "started" || now - s.at > 250 || e.delta.y * s.acc < 0) Object.assign(s, { acc: 0, steps: 0 });
    s.at = now;
    s.acc += e.delta.y;
    const need = s.steps ? 60 : 20;
    if (Math.abs(s.acc) < need || now - s.last < 100) return;
    s.acc -= Math.sign(s.acc) * need;
    s.steps++;
    s.last = now;
    run(e.delta.y > 0 ? "tab.prev" : "tab.next");
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("tabs.panels", JSON.stringify(this.panels));
  }

  render() {
    const t = theme(), o = this.opts;
    const space = spaces().find(p => p.active);
    const shown = space?.tabs ?? [];
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // The active tab's ×: a space outlives its last tab (closing.js), unless the extras are off.
    const closeTab = o.enabled ? "workspace-tabs.close-tab" : "tab.close";
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(6).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const item = (c, i) => {
      const lead = panes().find(p => p.tab === c.id && p.program?.agent) ?? panes().find(p => p.tab === c.id);
      const program = lead?.program;
      const name = label(c, lead);
      return h_flex().id(`tab-${c.id}`).h(29).px(10).gap(7).rounded(7).items_center().flex_none().text_size(12.8)
        // A rename or status dot on this or an earlier tab can push the active one out.
        .when(i <= active, el => el.on_size_change((_size, cx) => { this.scroll.scroll_to_item(active); cx.notify(); }))
        .border(1).border_color(c.active ? t.border : t.chrome).bg(c.active ? t.raised : t.chrome).text_color(c.active ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover))
        .on_mouse_down("left", (e, cx) => { cx.stop_propagation(); this.pressed = i; if (e.click_count === 2) run("tab.rename", { id: c.id }); })
        .on_mouse_up("left", () => {
          const from = this.pressed; this.pressed = null;
          if (from !== null && from !== i) run("tab.move", { id: shown[from].id, index: space.tabs.findIndex(x => x.id === c.id) + 1 });
          else run("tab.select", { id: c.id });
        })
        .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id, space: space.id } } }); })
        .when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(c.status === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
        .when(c.status === "blocked" || c.status === "done", el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active, el => el.child(div().id(`close-${c.id}`).text_color(t.dim).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run(closeTab, { id: c.id }); }).child(svg("mods/pane/close.svg").size(12))));
    };
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / appSettings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    // An extra panel counts only when the layout has it (its mod may not be installed).
    const extra = o.panels.filter((id) => find(body, id));
    const enabled = [...(shared("workspace.panels") ?? ["files", "changes"]), ...extra];
    this.syncPanel(space, panel, body, enabled);
    const ticketSpace = Boolean(space) && terminals().some(term => term.labels?.["herdr.space"] === space.id && term.labels?.["claude.ticket"]);
    // Quick actions (ticket-workspaces): open one of the workspace's repos in Finder / File Explorer, a terminal or VS Code.
    const reposButton = () => h_flex().id("panel-repos").h(26).px(8).gap(5).flex_none().items_center().rounded(6)
      .text_size(12).bg(t.chrome).text_color(t.muted)
      .hover(s => s.bg(t.hover).text_color(t.foreground)).on_mouse_down("left", stop)
      .on_click(() => openOverlay({ mod: "ticket-workspaces", kind: "popup", width: 520, height: 480, props: { role: "quick-actions" } }))
      .child(svg("mods/files/folder.svg").size(14)).child("Quick actions").child("▾");
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(26).px(8).gap(5).flex_none().items_center().rounded(6)
        .text_size(12).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(icon).size(14)).child(label);
    };
    // Handover: the shown tab's Claude chat writes where it stands, a new tab with options picks it up.
    const target = o.enabled && installed["agent-launcher"] ? handoverTarget() : null;
    const pending = target && pendingHandovers()[target.terminal];
    const waiting = pending && panes().find((p) => p.terminal === target.terminal)?.status === "blocked";
    const handoverButton = () => h_flex().id("handover").size(26).flex_none().items_center().justify_center().rounded(6)
      .tooltip(!pending ? "Handover: this chat writes where the work stands; you review it and pick options, then a new session continues from it"
        : waiting ? "Handover: Claude is asking you something in this tab · click to cancel" : "Writing the handover… · click to cancel")
      .text_size(14).bg(pending ? t.selected : t.chrome).text_color(pending ? t.foreground : t.dim)
      .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
      .on_click(() => run(pending ? "agent-launcher.handover-cancel" : "agent-launcher.handover"))
      .when(Boolean(pending) && !waiting, el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).text_color(t.working).spin(900)))
      .when(Boolean(waiting), el => el.child(div().size(6).rounded(3).bg(t.blocked)))
      .when(!pending, el => el.child("⇢"));
    const winIcon = (name) => svg(`mods/workspace-tabs/icons/${name}.svg`).size(16);
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_mouse_up("left", () => { this.pressed = null; })
      .on_scroll_wheel(e => this.wheel(e))
      .child(h_flex().id("tab-scroll").flex_1().min_w(0).h_full().items_center().gap(3).overflow_x_scrollbar().track_scroll(this.scroll)
        .on_size_change((_size, cx) => { if (active >= 0) { this.scroll.scroll_to_item(active); cx.notify(); } })
        .children(shown.map(item)))
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(Boolean(target), el => el.child(handoverButton()))
      .when(o.repoButton && installed["ticket-workspaces"] && (ticketSpace || this.repoSpaces.has(space?.id)), el => el.child(reposButton()))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .children(extra.filter((id) => id !== "ticket" || ticketSpace).map((id) => panelButton(id, ...EXTRA_PANELS[id])))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? winIcon("win-min") : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? winIcon(w.maximized ? "win-restore" : "win-max") : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? winIcon("win-close") : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
