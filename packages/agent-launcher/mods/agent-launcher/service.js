// agent-launcher's service (props.role "service"): a block 0 px tall that is always in the layout, so it runs all
// the time. It does the launcher's background work and takes its commands (the palette's and keys.json's):
//   - the bin (bin.js): spaces past their days are deleted (with each extension's cleanup), the Claude chats in a
//     binned space are stopped and resume when it comes back, and the delete dialog's go-ahead is carried out;
//   - the home space (home.js) is made when missing;
//   - Handover (handover.js): a chat asked to hand over writes where it stands, then the dialog opens.
import { div } from "gpui-kit";
import { spaces, agents, terminals, run, hc, shared, setShared, notify, checking, nextCommand, openOverlay } from "herdr";
import { binned, restore, toBin, openBin, BIN_DAYS } from "./bin.js";
import { settings, promptLine, isWindows, endProcess, endLauncherClaude } from "./lib.js";
import { ensureHome, progressTab, showHome } from "./home.js";
import { describe, snapshot, removeArgv, removeAll } from "./extensions.js";
import * as profiles from "./profiles.js";
import { watchHandovers, requestHandover, cancelHandover, pendingHandovers, handoverTarget } from "./handover.js";

const agentWorking = (spaceId) => agents().some((a) => a.space === spaceId && a.status === "working");

export class Service {
  init(_props, cx) {
    this.binDays = null; // days a space stays in the bin (settings "bin.days"); null until read
    this.swept = 0; // when the bin was last looked through for spaces past their days
    this.tended = 0; // when the bin's chats were last looked at
    this.discarding = new Set(); // spaces being deleted from the bin right now
    this.tending = new Set(); // spaces being parked and terminals being resumed right now
    this.parkTried = {}; // terminal → when its chat was last stopped (or tried), for the bin
    this.homeChecked = 0;
    if (checking()) return;
    settings().then((s) => { const d = Number(s.bin?.days ?? BIN_DAYS); this.binDays = Number.isFinite(d) && d >= 0 ? d : BIN_DAYS; });
    cx.timer.every(1000, () => this.tick());
    // Herdr's + menu lists the profiles (programs.json): now, and again when the profiles change.
    const sync = () => profiles.list().then((l) => { const k = l.map((p) => p.name).join(); if (k !== this.synced) { this.synced = k; return profiles.syncPrograms(l); } }).catch(() => null);
    sync();
    cx.timer.every(60000, () => { sync(); });
    cx.spawn((cx) => watchHandovers(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        this.command(c, cx);
        cx.notify();
      }
    });
  }

  // The palette's and keys.json's agent-launcher.<command>.
  command(c, cx) {
    const shown = spaces().find((s) => s.active);
    if (c === "launch") openOverlay({ mod: "agent-launcher", kind: "dialog", width: 560, height: 580, props: { role: "launch" } });
    else if (c === "home") showHome(cx).catch(() => null);
    else if (c === "bin") openBin();
    else if (c === "to-bin") toBin(shown?.id);
    else if (c === "handover") { const target = handoverTarget(); if (target && !pendingHandovers()[target.terminal]) requestHandover(target); }
    else if (c === "handover-cancel") { const target = handoverTarget(); if (target) cancelHandover(target.terminal); }
  }

  render() { return div(); }

  tick() {
    const now = Date.now();
    if (now - this.homeChecked > 10000) { this.homeChecked = now; ensureHome(true).catch(() => null); }
    this.sweep(now);
    this.tend(now);
  }

  // Spaces past their days in the bin are deleted (not while an agent in one still works). One whose
  // ticket workspace has uncommitted work waits for the person instead, looked at again every half hour.
  // Entries of spaces already gone are dropped once they are that old too.
  sweep(now) {
    // The dialog's go-ahead (bin-delete.js), done here because the dialog is gone by now.
    const asked = shared("space.bin.delete");
    if (asked) {
      setShared("space.bin.delete", null);
      this.discard(asked.id, { force: !!asked.force });
    }
    if (this.binDays === null || now - this.swept < 60000) return;
    this.swept = now;
    if (!this.binDays) return;
    const bin = binned(), sp = spaces();
    const old = Object.keys(bin).filter((id) => typeof bin[id]?.at === "number" && now - bin[id].at > this.binDays * 86400000);
    for (const id of old) {
      if (!sp.some((s) => s.id === id)) restore(id);
      else if (!agentWorking(id) && !(bin[id].dirty && now - bin[id].dirty < 1800000)) this.discard(id, { auto: true });
    }
  }

  // Delete a binned space: close it and run each extension's cleanup (a ticket workspace, say); by hand in a visible
  // tab, by the bin in the background. Uncommitted work an extension reports stops it unless `force` (the dialog's red
  // button): the space stays in the bin, marked, until the person deletes it there.
  async discard(id, { force = false, auto = false } = {}) {
    if (this.discarding.has(id)) return;
    this.discarding.add(id);
    try {
      const space = spaces().find((s) => s.id === id);
      if (!space) return restore(id);
      const found = await describe(space).catch(() => []);
      if (!force && found.some((f) => f.dirty)) {
        const bin = binned();
        if (bin[id]) {
          if (!bin[id].dirty) notify({ title: "Not deleted: uncommitted work", body: `${space.name} stays in the bin. Delete it there to approve losing the changes.`, level: "warning" });
          setShared("space.bin", { ...bin, [id]: { ...bin[id], dirty: Date.now() } });
        }
        return;
      }
      // What the hooks need to know, read before the space is gone.
      const { info, all } = await snapshot(space);
      // Close the space first, so nothing is still writing in the folders being removed.
      run("space.close", { id, confirmed: true });
      restore(id);
      if (!found.length) return;
      // Deleted by hand: each removal runs in a tab of the home space (home.js; else the shown one), so its progress
      // shows. The bin's own deletions stay out of sight and say how it went in a notification.
      if (!auto) {
        for (const f of found) progressTab(`Removing ${space.name}`, await removeArgv(f.hook, info, all, force));
        return;
      }
      for (const r of await removeAll(found, info, all, force)) {
        if (r.code === 0) notify({ title: "Bin: cleaned up", body: `${space.name}: ${r.mod} removed what it kept for it.`, level: "success" });
        else notify({ title: "Bin: not cleaned up", body: `${space.name} (${r.mod}): ${(r.stdout ?? "").trim().split("\n").pop()}`, level: "error" });
      }
    } finally {
      this.discarding.delete(id);
    }
  }

  // A space going into the bin stops its Claude chats, so they hold no memory there; coming out, they
  // resume. Only chats the launcher started (bin/claude-space: their terminal carries the session id in a
  // claude.session label) on this computer. A stopped one keeps its id in claude.parked and its terminal
  // a shell; a Claude started by hand in a shell is left running.
  tend(now) {
    if (now - this.tended < 1000) return;
    this.tended = now;
    const bin = binned(), sp = spaces(), terms = terminals();
    // Every chat still running in a binned space is stopped, until none is: one restarted while it sat there
    // (a core restart brings a terminal back with plain `claude --resume`) included. A terminal that can't be
    // stopped is tried again once a minute.
    for (const s of sp) {
      if (!bin[s.id] || s.machine || this.tending.has(s.id)) continue;
      const mine = terms.filter((t) => t.labels?.["herdr.space"] === s.id && t.labels["claude.session"]
        && now - (this.parkTried[t.address] ?? 0) > 60000);
      if (!mine.length) continue;
      this.tending.add(s.id);
      for (const t of mine) this.parkTried[t.address] = now;
      Promise.all(mine.map((t) => this.park(t.address).catch(() => null))).then(() => this.tending.delete(s.id));
    }
    for (const t of terms) {
      const l = t.labels ?? {}, session = l["claude.parked"];
      if (!session || !l["herdr.space"] || bin[l["herdr.space"]] || this.tending.has(t.address)) continue;
      if (!sp.some((s) => s.id === l["herdr.space"])) continue;
      this.tending.add(t.address);
      // The launcher, typed at the terminal's shell, resumes the session its claude.session label names. On
      // Windows park ended claude hard (taskkill), so the terminal still shows the status claude last reported;
      // when that was "blocked" (a permission prompt), hc send would refuse to type without --force.
      hc(["label", t.address, `claude.session=${session}`, "claude.parked="])
        .then(() => promptLine(t.address, "claude-space"))
        .then((line) => hc(["send", ...(isWindows() ? ["--force"] : []), t.address, line]))
        .catch(() => null)
        .then(() => this.tending.delete(t.address));
    }
  }

  // Stop one terminal's chat: remember its session (claude.parked), then end claude. Under the launcher, claude is
  // its child: the launcher goes on to clear claude.session and leave the terminal's shell. A claude running on its
  // own (a terminal a core restart brought back) is ended itself, and its claude.session cleared here, so the shell
  // that follows doesn't start it again.
  async park(address) {
    const got = await hc(["get", address, "--json"]);
    if (got.code !== 0) return;
    const info = JSON.parse(got.stdout), session = info.labels?.["claude.session"], fg = info.foreground;
    if (!session || !fg?.pid) return;
    const argv = fg.argv ?? [];
    const launcher = argv.some((a) => /[\/\\]claude-space$/.test(a));
    // Windows names it claude.exe.
    const bare = !launcher && /(^|[\/\\])claude(\.exe)?$/i.test(argv[0] ?? "");
    if (!launcher && !bare) return;
    await hc(["label", address, `claude.parked=${session}`, ...(bare ? ["claude.session="] : [])]);
    const killed = await (launcher ? endLauncherClaude(fg.pid) : endProcess(fg.pid)).catch(() => null);
    if (killed?.code !== 0) await hc(["label", address, "claude.parked=", ...(bare ? [`claude.session=${session}`] : [])]);
  }

}

