// "New agent tab" (role "launch"; cmd+shift+T through the sidebar's `launch` command): a new tab in the shown space
// running bin/claude-space, the same launcher as cmd+T (the space's profile, ticket, session), with what this
// session gets changed for once.
//
// It shows the space's defaults, read the way claude-space reads them, each a checkbox:
// - MCP servers: <workspace>/mcp.json and the profile's mcp.json; ticked: the profile's herdr.json "mcp" and every
//   server of its own mcp.json.
// - Other servers, each on its own: the user's (~/.claude.json), the workspace's project ones and the claude.ai
//   connectors (~/.claude.json claudeAiMcpEverConnected). Ticked unless herdr.json "strictMcp" is set or the
//   profile's or the user's permissions.deny names it (mcp__<server>, mcp__claude_ai_<Connector>).
// - Claude in Chrome (when its extension is set up): herdr.json "chrome", else ~/.claude.json
//   claudeInChromeDefaultEnabled; a change adds --chrome or --no-chrome to the arguments.
// - Plugins: the profile's skills/ (its "<profile>-workspace" plugin) and the installed Claude plugins
//   (~/.claude/plugins/installed_plugins.json); ticked when the profile's or the user's settings turn it on.
// Only what differs from the defaults goes to claude-space (--space-mcp, --space-strict-mcp, --space-deny,
// --space-plugins, --space-skills), so with nothing changed it starts what cmd+T starts. Changed other servers: none
// ticked is strict MCP; else strict off with every unticked one denied.
//
// Below: more Claude arguments (split like a shell would; presets from settings "launch.presets" [{name, args}] and
// the ones used lately, data/agent-launcher/launch-recent.json). Enter starts.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea } from "gpui-base";
import { run, props, closeOverlay, theme, readTextFile, writeTextFile, appHome, home, checking, spaces, terminals, shared } from "herdr";
import * as fs from "fs/promises";
import { settings, scriptArgv, json, path } from "./lib.js";
import { startHandover, readHandover } from "./handover.js";
import * as P from "./profiles.js";

const MAX_RECENT = 8;
const DEFAULT_PRESETS = [
  { name: "Plan mode", args: "--permission-mode plan" },
];
// The Model row: null is the profile's or Claude's own default; the others go out as --model <alias>.
const MODELS = [[null, "Default"], ["fable", "Fable"], ["opus", "Opus"], ["sonnet", "Sonnet"], ["haiku", "Haiku"]];
const recentFile = () => `${appHome()}/data/agent-launcher/launch-recent.json`;
const parse = (s) => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()) : []; } catch { return []; } };
const keys = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.keys(o) : []);
const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
const exists = (p) => fs.exists(p).catch(() => false);

// Shell-like words: whitespace splits, quotes group, backslash escapes (not inside '…'). null when a quote is open.
export function splitArgs(s) {
  const out = []; let cur = "", has = false, q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q === "'") { if (c === "'") q = null; else cur += c; continue; }
    if (c === "\\" && i + 1 < s.length) { cur += s[++i]; has = true; continue; }
    if (q === '"') { if (c === '"') q = null; else cur += c; continue; }
    if (c === "'" || c === '"') { q = c; has = true; continue; }
    if (/\s/.test(c)) { if (has || cur) out.push(cur); cur = ""; has = false; continue; }
    cur += c;
  }
  if (q) return null;
  if (has || cur) out.push(cur);
  return out;
}

// The shown space's profile and ticket, as claude-space finds them: its terminals' labels, else its name's first word.
// `forced`: another profile picked in the dialog's Profile row (then started with --profile).
async function spaceDefaults(workspace, forced) {
  const space = spaces().find((s) => s.active);
  const labels = terminals().filter((t) => space && t.labels?.["herdr.space"] === space.id).map((t) => t.labels);
  let profile = forced ?? labels.map((l) => l["claude.profile"]).find(Boolean) ?? null;
  const ticket = labels.map((l) => l["claude.ticket"]).find(Boolean) ?? null;
  if (!profile) {
    const first = (space?.name ?? "").toLowerCase().replace(/[·/:]/g, " ").trim().split(/\s+/)[0];
    if (first && await P.find(first)) profile = first;
  }
  // The profile's folder and its workspace, from the profile folders (profiles.js), as claude-space finds them.
  const found = profile ? await P.find(profile) : null;
  if (!found) profile = null;
  const dir = found?.dir ?? null;
  if (found) workspace = found.workspace;
  const [herdr, pmcp, wmcp, pset, uset, inst, cj, skills] = await Promise.all([
    dir ? json(`${dir}/herdr.json`) : {}, dir ? json(`${dir}/mcp.json`) : {}, workspace ? json(`${workspace}/mcp.json`) : {},
    dir ? json(`${dir}/settings.json`) : {}, json(`${path(home())}/.claude/settings.json`),
    json(`${path(home())}/.claude/plugins/installed_plugins.json`), json(`${path(home())}/.claude.json`),
    dir ? exists(`${dir}/skills`) : false]);
  const own = keys(pmcp.mcpServers);
  const servers = [...new Set([...keys(wmcp.mcpServers), ...own])].sort();
  const mcp = new Set([...(Array.isArray(herdr.mcp) ? herdr.mcp : []), ...own].filter((m) => servers.includes(m)));
  const denied = new Set([...(pset.permissions?.deny ?? []), ...(uset.permissions?.deny ?? [])]);
  const project = await json(`${workspace}/.mcp.json`);
  const others = [
    ...keys(cj.mcpServers).map((k) => ({ id: `mcp__${k}`, title: k, kind: "user" })),
    ...[...new Set([...keys(cj.projects?.[workspace]?.mcpServers), ...keys(project.mcpServers)])]
      .filter((k) => !servers.includes(k)).map((k) => ({ id: `mcp__${k}`, title: k, kind: "project" })),
    ...(Array.isArray(cj.claudeAiMcpEverConnected) ? cj.claudeAiMcpEverConnected : []).map((n) => {
      const title = String(n).replace(/^claude\.ai /, "");
      return { id: `mcp__claude_ai_${title.replace(/[^A-Za-z0-9_-]/g, "_")}`, title, kind: "claude.ai" };
    }),
  ];
  const strict = herdr.strictMcp === true;
  const plugins = keys(inst.plugins).sort();
  const on = (k) => (pset.enabledPlugins?.[k] ?? uset.enabledPlugins?.[k]) === true;
  return {
    space: space?.name ?? "", profile, ticket, servers, mcp, strict,
    others, othersOn: new Set(strict ? [] : others.filter((o) => !denied.has(o.id)).map((o) => o.id)),
    plugins, enabled: new Set(plugins.filter(on)), skills: Boolean(skills),
    chromeReady: Boolean(cj.cachedChromeExtensionInstalled || cj.hasCompletedClaudeInChromeOnboarding),
    chrome: typeof herdr.chrome === "boolean" ? herdr.chrome : cj.claudeInChromeDefaultEnabled === true,
  };
}

export class LaunchAgent {
  init(_props, cx) {
    // From the tab bar's Handover button: the chat to hand over (handover.js). Start then hands it over.
    this.handover = props()?.handover ?? null;
    if (this.handover) {
      // The handover the old chat wrote, to read and change before the new session gets it.
      this.handoverText = null;
      this.prompt = TextareaState.new({ value: "", rows: 16 });
      this.prompt.on("change", (_e, cx) => cx.notify());
      this.prompt.on("focus", (_e, cx) => { this.focus = "prompt"; cx.notify(); });
      if (!checking()) cx.spawn(async (cx) => {
        this.handoverText = (await readHandover(this.handover.file)) ?? "";
        this.prompt.set_value(this.handoverText);
        cx.notify();
      });
    }
    this.d = null;          // the space's defaults, once read
    this.mcp = new Set(); this.othersOn = new Set(); this.enabled = new Set(); this.skills = true; this.chrome = false; this.model = null;
    this.presets = DEFAULT_PRESETS;
    this.recent = [];
    this.recentRaw = null;
    this.focus = "args";
    this.args = InputState.new({ placeholder: "More arguments, e.g. --permission-mode plan" });
    for (const [name, input] of [["args", this.args]]) {
      input.on("change", (_e, cx) => cx.notify());
      input.on("submit", () => this.submit());
      input.on("focus", (_e, cx) => { this.focus = name; cx.notify(); });
    }
    this.handle = cx.focus_handle();
    if (checking()) return;
    this.args.focus();
    cx.timer.after(300, () => { if (this.focus === "args") this.args.focus(); });
    cx.spawn(async (cx) => {
      const s = await settings();
      this.workspace = path(s.workspace);
      const [d, raw, list] = await Promise.all([spaceDefaults(this.workspace), readTextFile(recentFile()).catch(() => null), P.list().catch(() => [])]);
      this.profileNames = list.map((p) => p.name);
      this.spaceProfile = d.profile;
      const p = s.launch?.presets;
      if (Array.isArray(p)) this.presets = p.filter((x) => x && typeof x.args === "string").map((x) => ({ name: String(x.name ?? x.args), args: x.args }));
      this.recentRaw = raw; this.recent = parse(raw);
      this.d = d;
      this.mcp = new Set(d.mcp); this.othersOn = new Set(d.othersOn); this.enabled = new Set(d.enabled); this.skills = d.skills; this.chrome = d.chrome;
      cx.notify();
    });
  }

  // claude-space's --space-* options for what differs from the defaults.
  overrides() {
    const d = this.d, o = [];
    if (!d) return o;
    if (!same(this.mcp, d.mcp)) o.push("--space-mcp", [...this.mcp].join(","));
    if (!same(this.othersOn, d.othersOn)) {
      if (!this.othersOn.size) o.push("--space-strict-mcp", "on");
      else o.push("--space-strict-mcp", "off", "--space-deny", d.others.filter((x) => !this.othersOn.has(x.id)).map((x) => x.id).join(","));
    }
    if (!same(this.enabled, d.enabled)) o.push("--space-plugins", [...this.enabled].join(","));
    if (d.skills && this.skills !== d.skills) o.push("--space-skills", this.skills ? "on" : "off");
    if (this.chrome !== d.chrome) o.push(this.chrome ? "--chrome" : "--no-chrome");
    return o;
  }

  submit() {
    const text = this.args.value().trim(), words = splitArgs(text);
    if (!words) return;
    closeOverlay(props()?.overlay);
    if (checking()) return;
    if (text) {
      const recent = [text, ...this.recent.filter((a) => a !== text)].slice(0, MAX_RECENT);
      writeTextFile(recentFile(), JSON.stringify(recent, null, 2) + "\n", this.recentRaw).catch(() => null);
    }
    // A --model typed in the arguments wins over the Model row.
    const model = this.model && !words.some((w) => w === "--model" || w.startsWith("--model=")) ? ["--model", this.model] : [];
    // Another profile picked in the Profile row: claude-space starts that one.
    const pick = this.d?.profile && this.d.profile !== this.spaceProfile ? ["--profile", this.d.profile] : [];
    model.unshift(...pick);
    if (this.handover) {
      // Edited: the new session gets the text itself (a mod can't write the file in the temp folder).
      const text = this.prompt.value();
      startHandover(this.handover, [...this.overrides(), ...model, ...words], text === this.handoverText ? null : text);
      return;
    }
    scriptArgv("claude-space", ...this.overrides(), ...model, ...words).then((argv) => run("tab.new", { argv }));
  }

  toggle(set, k, cx) { if (set.has(k)) set.delete(k); else set.add(k); cx.notify(); }

  // Another profile: its defaults replace the shown ones (what was changed is dropped).
  pickProfile(name, cx) {
    if (!this.d || name === this.d.profile) return;
    cx.spawn(async (cx) => {
      const d = await spaceDefaults(this.workspace, name);
      this.d = d;
      this.mcp = new Set(d.mcp); this.othersOn = new Set(d.othersOn); this.enabled = new Set(d.enabled); this.skills = d.skills; this.chrome = d.chrome;
      cx.notify();
    });
  }

  // ---- drawing, in the style of the launcher's dialog (dialog.js)

  chip(t, id, text, on, changed, onClick, detail = null) {
    return h_flex().id(id).h(26).px(9).gap(5).flex_none().rounded(6).items_center().text_size(11.8).cursor_pointer()
      .bg(on ? t.accent : t.raised).text_color(on ? t.accent_foreground : t.muted)
      .border_1().border_color(changed ? t.working : on ? t.accent : t.raised)
      .when(!on, (el) => el.hover((s) => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => onClick(cx))
      .child(text)
      .when(Boolean(detail), (el) => el.child(div().text_size(10.5).opacity(0.7).child(detail)));
  }

  section(t, title, chips, extra = null) {
    if (!chips.length) return null;
    return v_flex().px(14).pt(10).gap(6).flex_none()
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().text_size(11).font_semibold().text_color(t.dim).child(title))
        .when(Boolean(extra), (el) => el.child(extra)))
      .child(h_flex().flex_wrap().gap(5).children(chips));
  }

  render() {
    const t = theme(), d = this.d;
    const text = this.args.value().trim(), words = splitArgs(text), bad = words === null;
    const over = this.overrides();
    const space = spaces().find((s) => s.active);
    const dot = (() => { const c = (shared("space.colors") ?? {})[space?.id]; return !c ? t.dim : c.startsWith("#") ? c : (t[c] ?? t.dim); })();
    const picked = d?.profile && d.profile !== this.spaceProfile;
    const sent = [...(picked ? ["--profile", d.profile] : []), ...over, ...(this.model ? ["--model", this.model] : [])];
    const link = (id, label, fn) => div().id(id).text_size(11).text_color(t.accent).cursor_pointer().hover((s) => s.opacity(0.8)).on_click((_e, cx) => fn(cx)).child(label);
    const button = (id, label, strong, fn, disabled = false) => div().id(id).px(14).h(30).flex_none().rounded(7).flex().items_center().text_size(12.5)
      .bg(strong ? t.accent : t.raised).text_color(strong ? t.accent_foreground : t.muted)
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el.cursor_pointer().hover((s) => (strong ? s.opacity(0.9) : s.bg(t.hover).text_color(t.foreground))).on_click(fn))
      .child(label);

    const header = h_flex().px(14).pt(14).pb(6).gap(10).items_center().flex_none()
      .child(svg("icons/claude.svg").size(20).flex_none().text_color("#D97757"))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(14).font_semibold().text_color(t.foreground).child(this.handover ? "Hand over to a new session" : "New agent tab"))
        .child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.dim)
          .child(div().w(7).h(7).rounded(4).flex_none().bg(dot))
          .child(div().truncate().child(space?.name ?? ""))
          .child(div().child("·"))
          .child(div().truncate().child(!d ? "reading its defaults…" : d.profile ? `${d.profile}${d.ticket ? ` · ${d.ticket}` : ""}` : "no profile"))))
      .child(div().text_size(11).text_color(t.dim).child("Esc"));

    const sections = [];
    if (this.handover) sections.push(v_flex().px(14).pt(8).gap(6).flex_none()
      .child(div().text_size(11.5).text_color(t.muted).child("The current chat wrote this handover. Edit it if you like; the new tab continues from it, the old chat stays."))
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.dim).child(this.handover.file))
        .when(this.handoverText !== null && this.prompt.value() !== this.handoverText, (el) => el.child(link("prompt-reset", "undo edits", (cx) => { this.prompt.set_value(this.handoverText); cx.notify(); }))))
      .child(Textarea.new(this.prompt).h(260).px(10).py(8).rounded(8).border_1()
        .border_color(this.focus === "prompt" ? t.accent : t.input).bg(t.background).text_size(12.3).text_color(t.foreground)));
    if (d) {
      if ((this.profileNames ?? []).length) sections.push(this.section(t, "Profile",
        this.profileNames.map((n) => this.chip(t, `pr-${n}`, n, d.profile === n, n !== this.spaceProfile && d.profile === n, (cx) => this.pickProfile(n, cx)))));
      sections.push(this.section(t, d.profile ? "MCP servers" : "MCP servers · from the workspace",
        d.servers.map((m) => this.chip(t, `mcp-${m}`, m, this.mcp.has(m), this.mcp.has(m) !== d.mcp.has(m), (cx) => this.toggle(this.mcp, m, cx)))));
      const group = (title, list) => {
        const all = list.every((x) => this.othersOn.has(x.id));
        return this.section(t, title,
          list.map((x) => this.chip(t, `o-${x.id}`, x.title, this.othersOn.has(x.id), this.othersOn.has(x.id) !== d.othersOn.has(x.id), (cx) => this.toggle(this.othersOn, x.id, cx),
            x.kind === "claude.ai" ? (x.title === "Atlassian Rovo" ? "Confluence, Jira" : null) : x.kind)),
          link(`all-${title}`, all ? "none" : "all", (cx) => { for (const x of list) { if (all) this.othersOn.delete(x.id); else this.othersOn.add(x.id); } cx.notify(); }));
      };
      sections.push(group("Your servers", d.others.filter((x) => x.kind !== "claude.ai")));
      sections.push(group("claude.ai connectors", d.others.filter((x) => x.kind === "claude.ai")));
      const extras = [];
      if (d.chromeReady) extras.push(this.chip(t, "chrome", "Claude in Chrome", this.chrome, this.chrome !== d.chrome, (cx) => { this.chrome = !this.chrome; cx.notify(); }));
      if (d.skills) extras.push(this.chip(t, "skills", `${d.profile} skills`, this.skills, !this.skills, (cx) => { this.skills = !this.skills; cx.notify(); }));
      for (const k of d.plugins) extras.push(this.chip(t, `pl-${k}`, k.split("@")[0], this.enabled.has(k), this.enabled.has(k) !== d.enabled.has(k), (cx) => this.toggle(this.enabled, k, cx)));
      sections.push(this.section(t, "Browser, skills and plugins", extras));
    } else sections.push(div().px(14).py(12).text_size(12).text_color(t.dim).child("Reading this space's defaults…"));

    const fill = (args) => (cx) => { this.args.set_value(args); this.args.focus(); cx.notify(); };
    const known = new Set(this.presets.map((p) => p.args.trim()));
    const presets = [...this.presets.map((p) => [p.name, p.args]), ...this.recent.filter((a) => !known.has(a.trim()) && !/^--model[ =]\S+$/.test(a.trim())).map((a) => [a, a])];
    const bottom = v_flex().px(14).pt(10).gap(8).flex_none()
      .child(h_flex().gap(10).items_center()
        .child(div().w(46).flex_none().text_size(11).font_semibold().text_color(t.dim).child("Model"))
        .child(h_flex().gap(5).flex_wrap().children(MODELS.map(([id, label]) => this.chip(t, `model-${id ?? "default"}`, label, this.model === id, false, (cx) => { this.model = id; cx.notify(); })))))
      .child(h_flex().gap(10).items_center()
        .child(div().w(46).flex_none().text_size(11).font_semibold().text_color(t.dim).child("Args"))
        .child(Input.new(this.args).h(30).flex_1().min_w(0).px(9).rounded(7).border_1()
          .border_color(bad ? t.blocked : this.focus === "args" ? t.accent : t.input).bg(t.background).text_size(12.5).text_color(t.foreground)))
      .when(presets.length > 0, (el) => el.child(h_flex().pl(56).gap(5).flex_wrap()
        .children(presets.map(([name, args], i) => div().id(`la-chip-${i}`).px(8).h(22).rounded(6).flex().items_center().text_size(11).cursor_pointer()
          .bg(t.raised).text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => fill(args)(cx)).child(name)))));

    const hint = (k, what) => h_flex().gap(4).items_center()
      .child(div().px(5).h(17).rounded(4).bg(t.raised).text_color(t.muted).text_size(10.5).flex().items_center().child(k))
      .child(div().text_color(t.dim).child(what));
    const footer = v_flex().flex_none().mt(10)
      .child(div().h(1).mx(5).bg(t.border))
      .child(div().px(14).pt(8).text_size(11).truncate().text_color(bad ? t.blocked : sent.length ? t.working : t.dim)
        .child(bad ? "A quote is not closed." : sent.length ? `Changes: ${sent.join(" ")}` : "Same as cmd+T: nothing changed."))
      .child(h_flex().px(14).py(10).gap(12).items_center().text_size(11)
        .child(hint("↵", this.handover ? "hand over" : "start"))
        .child(hint("Esc", "close"))
        .child(div().flex_1())
        .child(button("la-cancel", "Cancel", false, () => closeOverlay(props()?.overlay)))
        .child(button("la-start", this.handover ? "Hand over" : "Start", true, () => this.submit(), bad || !d || (this.handover && !this.prompt.value().trim()))));

    return v_flex().id("launch-agent").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(props()?.overlay); cx.stop_propagation(); } })
      .size_full().min_h(0).bg(t.popover).text_color(t.foreground).text_size(12.8)
      .child(header)
      .child(v_flex().id("launch-body").flex_1().min_h(0).overflow_y_scrollbar().pb(4).children(sections.filter(Boolean)))
      .child(bottom)
      .child(footer);
  }
}
