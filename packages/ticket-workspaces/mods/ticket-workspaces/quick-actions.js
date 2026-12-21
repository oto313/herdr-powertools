// Quick actions (props.role "quick-actions"): the repos of the shown space's workspace (its ticket workspace,
// else the nearest folder above its terminals with a repositories.yaml), each with its commits on the branch and
// its uncommitted files, and four ways to open it: its folder (Finder / File Explorer), a terminal tab there,
// VS Code (the workspace row opens its .code-workspace file when it has one), or its origin on the web (GitHub or
// Bitbucket Data Center, at the pushed branch). Opened as a popup from the tab bar's "Quick actions" button.
// Keys: ↑/↓, Enter VS Code, T terminal, F folder, W web, Esc closes.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run, props, closeOverlay, spaces, exec, checking } from "herdr";
import * as fs from "fs/promises";
import { repoWorkspace, openInVsCode, openFolder, openUrl, isWindows, shellArgv, settings } from "./lib.js";

const ICONS = "mods/ticket-workspaces/icons";

// The page of a remote ("git@github-alias:org/repo.git", "ssh://git@host/proj/repo.git",
// "https://host/scm/proj/repo.git") at a branch, or at its default branch without one. A host with "github" in its
// name is github.com: the SSH config may give it an alias. Bitbucket Data Center is settings' stash.host, or any
// host serving the repo under /scm/.
export function webUrl(remote, branch, stashHost) {
  const m = (remote ?? "").trim().match(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i);
  if (!m) return null;
  const [, host, path] = m;
  const segments = (b) => b.split("/").map(encodeURIComponent).join("/");
  if (/github/i.test(host)) return `https://github.com/${path}${branch ? `/tree/${segments(branch)}` : ""}`;
  const [project, repo, extra] = path.replace(/^scm\//, "").split("/");
  if ((host === stashHost || path.startsWith("scm/")) && repo && !extra)
    return `https://${host}/projects/${project.toUpperCase()}/repos/${repo}/browse${branch ? `?at=${encodeURIComponent(`refs/heads/${branch}`)}` : ""}`;
  return `https://${host}/${path}`;
}

// The branch only once pushed: its upstream's name, else the repo's default page instead of a 404.
async function openOnWeb(dir) {
  const git = (...args) => exec("git", ["-C", dir, ...args], { timeout: 5000 }).then((o) => (o?.code === 0 ? o.stdout.trim() : ""), () => "");
  const [remote, upstream, s] = await Promise.all([git("remote", "get-url", "origin"),
    git("rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"), settings()]);
  const branch = upstream.startsWith("origin/") ? upstream.slice("origin/".length) : "";
  const url = webUrl(remote, branch, s?.stash?.host);
  if (url) await openUrl(url);
}

async function openInCode(r) {
  let target = r.dir;
  if (r.workspace) {
    const file = (await fs.readdir(r.dir).catch(() => [])).find((n) => n.endsWith(".code-workspace"));
    if (file) target = `${r.dir}/${file}`;
  }
  await openInVsCode(target);
}

export class QuickActions {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.state = "looking"; // looking | none | ready
    this.rows = [];
    this.sel = 0;
    if (checking()) return;
    cx.spawn(async (cx) => {
      this.ws = await repoWorkspace(spaces().find((s) => s.active));
      if (!this.ws) { this.state = "none"; cx.notify(); return; }
      const names = (await fs.readdir(`${this.ws}/repositories`, { withFileTypes: true }).catch(() => []))
        .filter((e) => e.isDirectory()).map((e) => e.name).sort((a, b) => a.localeCompare(b));
      const tail = [{ name: "workspace", dir: this.ws, workspace: true }];
      // The names show at once; the counts follow.
      this.rows = [...names.map((name) => ({ name, dir: `${this.ws}/repositories/${name}` })), ...tail];
      this.state = "ready";
      cx.notify();
      // One program for every repo's counts (all repos at once), not two git runs per repo:
      // "<name> TAB <commits ahead of origin/HEAD> TAB <changed files>" per line.
      const script = `for d in */; do ( n=\${d%/}; a=$(git -C "$d" rev-list --count origin/HEAD..HEAD 2>/dev/null); c=$(git -C "$d" status --porcelain 2>/dev/null | wc -l); printf '%s\\t%s\\t%s\\n' "$n" "\${a:-0}" "$c" ) & done; wait`;
      const [command, ...args] = await shellArgv(script);
      const out = await exec(command, args, { cwd: `${this.ws}/repositories`, timeout: 20000 }).catch(() => null);
      const counts = {};
      for (const line of (out?.stdout ?? "").split("\n")) {
        const [name, commits, changed] = line.split("\t");
        if (name && changed !== undefined) counts[name] = { commits: Number(commits.trim()) || 0, changed: Number(changed.trim()) || 0 };
      }
      const rows = names.map((name) => ({ name, dir: `${this.ws}/repositories/${name}`, commits: 0, changed: 0, ...counts[name] }));
      // The ones with work on them first, then by name; the selection stays on its row.
      rows.sort((a, b) => (b.commits + b.changed > 0) - (a.commits + a.changed > 0) || a.name.localeCompare(b.name));
      const selected = this.rows[this.sel]?.dir;
      this.rows = [...rows, ...tail];
      this.sel = Math.max(0, this.rows.findIndex((r) => r.dir === selected));
      cx.notify();
    });
  }

  // Runs one of the four, then closes the popup: only once it ran, since closing first cancels the task.
  act(what, r, cx) {
    if (!r?.dir) return;
    const overlay = props().overlay;
    cx.spawn(async () => {
      try {
        if (what === "code") await openInCode(r);
        else if (what === "folder") await openFolder(r.dir);
        else if (what === "web") await openOnWeb(r.dir);
        else if (what === "terminal") run("tab.new", { folder: r.dir, name: r.workspace ? undefined : r.name });
      } finally { closeOverlay(overlay); }
    });
  }

  render() {
    const t = theme();
    const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const button = (id, icon, tip, fn) => h_flex().id(id).flex_none().size(22).items_center().justify_center().rounded(4)
      .text_color(t.muted).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip(tip)
      .on_click((_e, cx) => { cx.stop_propagation(); fn(cx); }).child(svg(`${ICONS}/${icon}.svg`).size(14));
    const folder = isWindows() ? "Explorer" : "Finder";
    const row = (r, i) => {
      const busy = (r.commits ?? 0) + (r.changed ?? 0) > 0;
      const info = r.workspace || r.commits === undefined ? "" : [r.commits ? plural(r.commits, "commit") : "", r.changed ? `${r.changed} changed` : ""].filter(Boolean).join(" · ") || "–";
      return h_flex().id(`repo-${i}`).h(30).px(9).gap(6).rounded(6).items_center().flex_none()
        .when(i === this.sel, (el) => el.bg(t.selected)).hover((s) => s.bg(t.selected))
        .on_click((_e, cx) => { this.sel = i; cx.notify(); })
        .child(div().w(8).flex_none().text_color(t.accent).child(busy ? "●" : ""))
        .child(div().flex_1().min_w(0).truncate().text_color(t.foreground).child(r.name))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(info))
        .child(button(`folder-${i}`, "folder", `Open the folder in ${folder} (F)`, (cx) => this.act("folder", r, cx)))
        .child(button(`term-${i}`, "terminal", "A new terminal tab there (T)", (cx) => this.act("terminal", r, cx)))
        .child(button(`code-${i}`, "code", "Open in VS Code (Enter)", (cx) => this.act("code", r, cx)))
        .child(button(`web-${i}`, "globe", "Open on GitHub / Bitbucket, at the pushed branch (W)", (cx) => this.act("web", r, cx)));
    };
    const repos = this.rows.filter((r) => !r.workspace).length;
    return v_flex().id("quick-actions").track_focus(this.handle)
      .on_key_down((e, cx) => {
        const n = this.rows.length;
        if (e.key === "escape") { closeOverlay(props().overlay); cx.stop_propagation(); return; }
        if (!n) return;
        if (e.key === "down") this.sel = (this.sel + 1) % n;
        else if (e.key === "up") this.sel = (this.sel - 1 + n) % n;
        else if (e.key === "enter") return this.act("code", this.rows[this.sel], cx);
        else if (e.key === "t") return this.act("terminal", this.rows[this.sel], cx);
        else if (e.key === "f") return this.act("folder", this.rows[this.sel], cx);
        else if (e.key === "w") return this.act("web", this.rows[this.sel], cx);
        else return;
        cx.stop_propagation();
        cx.notify();
      })
      .w_full().h(Math.min(480, 46 + Math.max(1, this.rows.length + 1) * 30)).bg(t.popover).p(5).text_size(12.8)
      .child(div().px(9).pt(4).pb(5).text_size(11).text_color(t.dim).truncate()
        .child(this.ws ? `Quick actions · ${this.ws.split("/").pop()} · ↩ VS Code · T terminal · F ${folder} · W web` : "Quick actions"))
      .when(this.state === "looking", (el) => el.child(div().px(9).py(6).text_color(t.dim).child("Reading the workspace's repos…")))
      .when(this.state === "none", (el) => el.child(div().px(9).py(6).text_color(t.dim).child("This space has no workspace (no repositories.yaml above its terminals).")))
      .when(this.state === "ready", (el) => el.child(v_flex().flex_1().min_h(0).overflow_y_scrollbar()
        .children(this.rows.map((r, i) => [i === repos && repos > 0 ? div().id(`sep-${i}`).h(1).mx(4).my(4).flex_none().bg(t.border) : null, row(r, i)]).flat().filter(Boolean))));
  }
}
