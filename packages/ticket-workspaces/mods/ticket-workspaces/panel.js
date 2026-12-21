// The shown ticket space's Jira card and its repos' pull requests with CI (space-templates ticket workspaces).
// props.bar: the status-row chip ("ABC-1234 · In Progress · 2 PRs ✓"); it also refreshes every ticket space
// in the background so the Spaces sidebar can show a CI dot. Without props: the side panel (layout block
// "ticket" in the "panel-body" stack), opened from the tab bar's Ticket button or by clicking the chip.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, run, spaces, shared, props, checking, layout } from "herdr";
import { ticketOf, load, isLoading, summary, ciColor, openUrl, copy } from "./panel-data.js";
import { launcherArgv, shellArgv } from "./lib.js";

const REFRESH = 90_000;
const ago = (at) => {
  const s = Math.round((Date.now() - at) / 1000);
  return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const find = (node, id) => node?.id === id ? node : (node?.children ?? []).reduce((hit, c) => hit ?? find(c, id), null);
const REFRESH_ICON = "mods/ticket-workspaces/icons/refresh.svg";
const showPanel = () => { run("layout.select", { stack: "panel-body", child: "ticket" }); run("layout.show", { id: "panel" }); };

export class TicketPanel {
  init(_p, cx) {
    this.bar = !!props()?.bar;
    if (checking()) return;
    // The chip keeps every ticket space fresh; the panel only ticks its "updated … ago".
    cx.timer.every(this.bar ? REFRESH : 30_000, (cx) => (this.bar ? this.refreshAll(cx) : cx.notify()));
    if (this.bar) this.refreshAll(cx);
  }

  refreshAll(cx) {
    cx.spawn(async (cx) => {
      const list = spaces().map((s) => [s.id, ticketOf(s.id), s.active]).filter(([, k]) => k);
      list.sort((a, b) => b[2] - a[2]); // the shown one first
      for (const [id, key] of list) { await load(id, key); cx.notify(); }
    });
  }

  refresh(cx, spaceId, key) {
    cx.spawn(async (cx) => { const done = load(spaceId, key); cx.notify(); await done; cx.notify(); });
  }

  render(cx) {
    const t = theme();
    const space = spaces().find((s) => s.active);
    const key = space ? ticketOf(space.id) : null;
    const entry = key ? (shared("ticket.data") ?? {})[space.id] : null;
    const data = entry?.key === key ? entry : null;
    // Never seen this space: load it (once; load() ignores repeats while it runs).
    if (key && !data && !isLoading(space.id) && !checking()) this.refresh(cx, space.id, key);
    // Opening the Ticket panel, or switching spaces while it is open, reloads the shown ticket.
    if (!this.bar) {
      const root = layout(), panel = find(root, "panel");
      const open = key && panel && !panel.hidden && find(root, "panel-body")?.active === "ticket" ? `${space.id}:${key}` : null;
      if (open && open !== this.open && data && !checking()) this.refresh(cx, space.id, key);
      this.open = open;
    }
    return this.bar ? this.chip(t, space, key, data) : this.panel(t, space, key, data, cx);
  }

  chip(t, space, key, data) {
    if (!key) return div().size_full().bg(t.chrome).border_t(1).border_color(t.border);
    const s = summary(data);
    const card = data?.card;
    return h_flex().id("ticket-chip").size_full().px(12).gap(8).items_center().bg(t.chrome).border_t(1).border_color(t.border)
      .text_size(11.8).text_color(t.muted).hover((st) => st.bg(t.hover)).cursor_pointer().on_click(showPanel)
      .child(svg("mods/workspace-chrome/file-text.svg").size(13).flex_none())
      .child(div().flex_none().text_color(t.foreground).child(key))
      .when(Boolean(card?.status), (el) => el.child(div().flex_none().child(`· ${card.status}`)))
      .when(s.open > 0, (el) => el.child(h_flex().flex_none().gap(5).items_center()
        .child(div().child(`· ${s.open} ${s.open === 1 ? "PR" : "PRs"}`))
        .child(div().size(7).rounded(4).bg(ciColor(s.ci, t)))
        .when(s.conflict, (e) => e.child(div().text_color(t.blocked).child("conflict")))
        .when(s.changes, (e) => e.child(div().text_color(t.blocked).child("changes requested")))))
      .when(!data && isLoading(space.id), (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(11).text_color(t.dim).spin(900)));
  }

  panel(t, space, key, data, cx) {
    const root = v_flex().id("ticket-panel").size_full().bg(t.background).text_color(t.foreground).text_size(12.8);
    if (!key) return root.p(16).child(div().text_color(t.dim).child("This space has no Jira ticket. Start a ticket space from + to see its ticket and pull requests here."));
    if (!data) return root.p(16).child(h_flex().gap(8).items_center().text_color(t.dim)
      .child(svg("mods/workspace-chrome/spinner.svg").size(13).spin(900)).child(`Loading ${key}…`));
    const loadingNow = isLoading(space.id);
    return root.child(v_flex().id("ticket-scroll").flex_1().min_h(0).overflow_y_scrollbar().p(14).gap(14)
      .child(this.card(t, space, key, data, cx))
      .child(this.prs(t, space, key, data, loadingNow)))
      .child(h_flex().flex_none().h(30).px(14).gap(8).items_center().border_t(1).border_color(t.border).text_size(11.5).text_color(t.dim)
        .child(div().flex_1().min_w(0).truncate().text_color(data.error ? t.blocked : t.dim)
          .child(data.error ? data.error.split("\n")[0] : `Updated ${ago(data.at)}`))
        .child(h_flex().id("ticket-refresh").gap(5).items_center().cursor_pointer().hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => this.refresh(cx, space.id, key))
          .child(svg(REFRESH_ICON).size(12).when(loadingNow, (s) => s.spin(900)))
          .child(loadingNow ? "Refreshing" : "Refresh")));
  }

  card(t, space, key, data) {
    const c = data.card;
    const statusColor = { new: t.dim, indeterminate: t.working, done: t.done }[c?.category] ?? t.dim;
    return v_flex().gap(8)
      .child(h_flex().gap(8).items_center().text_size(11.5).text_color(t.dim)
        .child(div().id("ticket-key").text_color(t.accent).font_semibold().cursor_pointer().hover((s) => s.opacity(0.8))
          .on_click(() => openUrl(c?.url)).child(key))
        .child(div().id("ticket-copy").flex_none().cursor_pointer().text_color(this.copied ? t.done : t.dim).hover((s) => s.text_color(t.foreground))
          .on_click((_e, cx) => {
            copy(key); this.copied = true; cx.notify();
            cx.spawn(async (cx) => { await cx.sleep(1200); this.copied = false; cx.notify(); });
          })
          .child(svg(this.copied ? "mods/workspace-chrome/check.svg" : "mods/ticket-workspaces/icons/copy.svg").size(12)))
        .when(Boolean(c?.type), (el) => el.child(div().child(c.type)))
        .when(Boolean(c?.priority), (el) => el.child(div().child(`· ${c.priority}`)))
        .child(div().flex_1())
        .when(Boolean(c?.assignee), (el) => el.child(div().truncate().child(c.assignee))))
      .child(div().text_size(14.5).font_semibold().whitespace_normal().child(c?.summary ?? "(ticket not loaded)"))
      .when(Boolean(c), (el) => el.child(h_flex().gap(6).items_center()
        .child(h_flex().h(22).px(8).gap(6).items_center().rounded(11).border_1().border_color(statusColor).text_size(11.5)
          .child(div().size(6).rounded(3).bg(statusColor)).child(c.status))));
  }

  prs(t, space, key, data, loadingNow) {
    const rows = data.prs ?? [];
    return v_flex().gap(6)
      .child(h_flex().gap(8).items_center().pt(4).border_t(1).border_color(t.border)
        .child(div().pt(10).text_size(11).font_semibold().text_color(t.dim).child("PULL REQUESTS"))
        .child(div().flex_1())
        .child(div().id("prs-refresh").mt(10).p(3).rounded(4).flex_none().cursor_pointer().text_color(t.dim)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.refresh(cx, space.id, key))
          .child(svg(REFRESH_ICON).size(12).when(loadingNow, (s) => s.spin(900)))))
      .when(rows.length === 0, (el) => el.child(div().text_color(t.dim).child(data.workspace ? "No repo has work on its ticket branch yet." : "No ticket workspace found.")))
      .children(rows.map((r, i) => this.repo(t, r, i)));
  }

  // A red tag that turns into its action on hover ("conflict" -> "resolve") and runs it on click.
  actionTag(t, id, label, action, onClick, color = t.blocked) {
    const hot = this.hot === id;
    return div().id(id).flex_none().px(6).h(18).rounded(9).border_1().border_color(color)
      .text_size(10.5).flex().items_center().cursor_pointer()
      .bg(hot ? color : t.surface).text_color(hot ? t.solid_foreground : color)
      .on_hover((h, cx) => { this.hot = h ? id : (this.hot === id ? null : this.hot); cx.notify(); })
      .on_click(onClick)
      .child(hot ? action : label);
  }

  // A new Claude in a tab of this space (as resolve), told to find why the PR's build fails and fix it.
  // A new Claude in a tab of this space (as resolve), told to verify the PR's open review threads and report
  // a verdict on each. Read-only: it changes, pushes and posts nothing.
  address(r) {
    const pr = r.pr, slug = r.host === "github" ? r.web.replace("https://github.com/", "") : null;
    const [owner, name] = (slug ?? "/").split("/");
    const read = r.host === "github"
      ? [`Read them with: gh api graphql -F o=${owner} -F r=${name} -F n=${pr.number} -f query='query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{id isResolved isOutdated path line comments(first:50){nodes{databaseId author{login} body createdAt}}}}}}}'`]
      : [`Read them with: bkt pr comments ${pr.number} --details (Stash Data Center; resolved threads are in the API's threadResolved field: bkt api /rest/api/1.0/projects/<PROJECT>/repos/<repo>/pull-requests/${pr.number}/activities)`];
    const prompt = [
      `Pull request #${pr.number} (${pr.url}) has ${pr.comments} open review ${pr.comments === 1 ? "thread" : "threads"} waiting on me. The repo is at ${r.dir}, branch \`${r.branch}\`.`,
      ...read,
      `Look only at unresolved threads whose last comment isn't mine (skip bots' scan summaries).`,
      `For each, read the code it points at and verify the comment: is it correct, does it still apply to the current code, and what would addressing it involve?`,
      `Then present them to me, one per thread: who and where (file:line), what they say in a sentence, your verdict (valid / partly valid / not valid / question to answer) with the reason, and what you'd do.`,
      `Only investigate and report: don't change code, commit, push, reply or resolve anything. I'll decide what to do next.`,
    ].join("\n");
    launcherArgv(prompt).then((argv) => run("terminal.open", { place: "tab", folder: r.dir, name: `Address ${r.repo} #${pr.number}`, argv }));
  }

  investigate(r) {
    const pr = r.pr, slug = r.host === "github" ? r.web.replace("https://github.com/", "") : null;
    const checks = (pr.failing ?? []).map((f) => `- ${f.name}${f.url ? `: ${f.url}` : ""}${f.run && slug ? ` (gh run view ${f.run} --repo ${slug} --log-failed)` : ""}`);
    const prompt = [
      `The build of pull request #${pr.number} (${pr.url}) fails. The repo is at ${r.dir}, branch \`${r.branch}\`.`,
      `Failing checks:`, ...(checks.length ? checks : [r.host === "stash" ? `- see the build status on the PR (bkt status pr ${pr.number} --json)` : `- see the PR's checks (gh pr checks ${pr.number} --repo ${slug})`]),
      `1. Read the failing logs and find the root cause.`,
      `2. If our branch causes it: reproduce it locally, fix it, run the affected build and tests, then commit and push ${r.branch} (never force-push).`,
      `3. If it is flaky, infrastructure or caused by the target branch: don't change code; tell me what you found and what to do (e.g. re-run).`,
      `End with a short summary: cause, fix (or why none), and the commit.`,
    ].join("\n");
    launcherArgv(prompt).then((argv) => run("terminal.open", { place: "tab", folder: r.dir, name: `Investigate ${r.repo} #${pr.number}`, argv }));
  }

  // A new Claude (the space's profile, through claude-space) in a tab of this space, told to merge the PR's
  // target branch into the ticket branch, resolve the conflicts, verify, commit and push.
  resolve(r) {
    const pr = r.pr, base = pr.base || "main";
    const prompt = [
      `Pull request #${pr.number} (${pr.url}) in the repo at ${r.dir} has merge conflicts with its target branch \`${base}\`.`,
      `Resolve them there, on branch \`${r.branch}\`:`,
      `1. git fetch origin, then merge origin/${base} into ${r.branch} (merge, not rebase: the branch is pushed and under review).`,
      `2. Resolve every conflict keeping the intent of both sides; read the commits on each side when it isn't obvious. Ask me when a conflict needs a decision only I can make.`,
      `3. Build and run the tests that cover the files you touched; fix what the merge broke.`,
      `4. Commit the merge and push ${r.branch} (never force-push). Then tell me what conflicted and how you resolved it.`,
    ].join("\n");
    launcherArgv(prompt).then((argv) => run("terminal.open", { place: "tab", folder: r.dir, name: `Resolve ${r.repo} #${pr.number}`, argv }));
  }

  repo(t, r, i) {
    const pr = r.pr;
    const createUrl = r.host === "github" ? `${r.web}/compare/${encodeURIComponent(r.branch)}?expand=1`
      : r.host === "stash" ? `${r.web}/pull-requests?create&sourceBranch=${encodeURIComponent(`refs/heads/${r.branch}`)}` : null;
    const slug = r.host === "github" ? r.web.replace("https://github.com/", "") : null;
    const tag = (text, color) => div().flex_none().px(6).h(18).rounded(9).border_1().border_color(color).text_color(color).text_size(10.5)
      .flex().items_center().child(text);
    const state = !pr ? null : pr.state === "MERGED" ? tag("merged", t.done) : pr.state !== "OPEN" ? tag(pr.state.toLowerCase(), t.dim)
      : pr.draft ? tag("draft", t.dim) : null;
    const ci = pr?.ci ?? r.ci;
    return v_flex().id(`repo-${i}`).p(8).gap(4).rounded(8).border_1().border_color(t.border).bg(t.surface)
      .child(h_flex().gap(7).items_center()
        .child(div().size(8).flex_none().rounded(4).bg(ciColor(ci, t)))
        .child(pr
          ? div().id(`pr-${i}`).flex_none().min_w(46).text_color(t.accent).cursor_pointer().hover((s) => s.opacity(0.8)).on_click(() => openUrl(pr.url)).child(`#${pr.number}`)
          : div().flex_none().w(46))
        .child(h_flex().flex_1().min_w(0).child(div().id(`name-${i}`).min_w(0).truncate().font_semibold()
          .when(Boolean(pr?.url), (e) => e.cursor_pointer().hover((s) => s.text_color(t.accent)).on_click(() => openUrl(pr.url)))
          .child(r.repo)))
        .when(Boolean(state), (el) => el.child(state))
        .when(pr?.review === "APPROVED", (el) => el.child(tag("approved", t.done)))
        .when(pr?.review === "CHANGES", (el) => el.child(tag("changes", t.blocked)))
        .when(pr?.state === "OPEN" && pr?.ci === "failure", (el) => el.child(this.actionTag(t, `build-${i}`, "build failed", "investigate", () => this.investigate(r))))
        .when(Boolean(pr?.conflict), (el) => el.child(this.actionTag(t, `resolve-${i}`, "conflict", "resolve", () => this.resolve(r))))
        .when(pr?.state === "OPEN" && pr?.comments > 0, (el) => el.child(this.actionTag(t, `address-${i}`,
          `${pr.comments} ${pr.comments === 1 ? "comment" : "comments"}`, "address", () => this.address(r), t.accent)))
        .child(pr
          ? div()
          : r.error
            ? div().flex_none().text_size(11).text_color(t.blocked).child("error")
            : createUrl && !r.error
              ? div().id(`create-${i}`).flex_none().text_size(11.5).text_color(t.accent).cursor_pointer().hover((s) => s.opacity(0.8))
                .on_click(() => openUrl(createUrl)).child(r.pushed ? "Create PR" : "not pushed")
              : div()))
      .child(h_flex().gap(6).pl(68).text_size(11.3).text_color(t.dim)
        .child(div().id(`title-${i}`).flex_1().min_w(0).truncate()
          .when(Boolean(pr?.url), (e) => e.cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => openUrl(pr.url)))
          .child(pr?.title ?? r.branch)))
      .when(Boolean(r.error), (el) => el.child(div().pl(68).text_size(11).text_color(t.blocked).truncate().child(r.error)))
      .children((pr?.failing ?? []).map((f, j) => h_flex().id(`fail-${i}-${j}`).pl(68).gap(6).items_center().text_size(11.3)
        .child(div().flex_none().text_color(t.blocked).child("✗"))
        .child(div().flex_1().min_w(0).truncate().cursor_pointer().hover((s) => s.text_color(t.foreground)).on_click(() => openUrl(f.url)).child(f.name))
        .when(Boolean(f.run && slug), (e) => e.child(div().id(`log-${i}-${j}`).flex_none().text_color(t.accent).cursor_pointer().hover((s) => s.opacity(0.8))
          .on_click(() => shellArgv(`gh run view ${f.run} --repo ${slug} --log-failed | less -R +G`)
            .then((argv) => run("terminal.open", { place: "down", folder: r.dir, argv })))
          .child("log")))));
  }
}
