// Handover: when a Claude chat's context is filling up, it writes down where the work stands and a fresh session in
// a new tab picks it up from there.
//
// The tab bar's ⇢ button puts a request in shared state ("agent-launcher.handover", by terminal); the tab bar, which
// stays open, carries it out (watchHandovers):
//   1. types the handover prompt into the chat (hc send): write /tmp/herdr-handovers/<time>-<space>.md;
//   2. waits until that file exists and the chat has stopped working (a permission question waits for the person);
//   3. opens "New agent tab" (launch.js) with props.handover: the handover's text to read and edit, and the same
//      options as cmd+shift+T. Its "Hand over" starts claude-space in a new tab of the same space and folder, with a
//      first message that tells it to read the file and carry on, or holds the text itself when the person edited
//      it (a mod writes only under the app's home, not in /tmp) (startHandover).
// The old chat stays in its tab, untouched, to look back at or close.
import { panes, spaces, hc, run, notify, home, exec, shared, setShared, openOverlay } from "herdr";
import { scriptArgv, shellArgv, path, isWindows } from "./lib.js";

const KEY = "agent-launcher.handover";
const GIVE_UP = 30 * 60 * 1000;

// The shown tab's Claude chat (the focused pane when it is one) on this computer, or null.
export function handoverTarget() {
  const space = spaces().find((s) => s.active), tab = space?.tabs?.find((t) => t.active);
  if (!tab || space.machine) return null;
  const chats = panes().filter((p) => p.tab === tab.id && p.terminal && p.program?.key === "claude");
  const pane = chats.find((p) => p.focused) ?? chats[0];
  return pane ? { terminal: pane.terminal, space: space.id, spaceName: space.name, tab: tab.id, cwd: pane.cwd } : null;
}

export const pendingHandovers = () => {
  const all = shared(KEY);
  return all && typeof all === "object" ? all : {};
};

const put = (terminal, value) => {
  const all = { ...pendingHandovers() };
  if (value) all[terminal] = value; else delete all[terminal];
  setShared(KEY, all);
};

// In the temp folder: Claude writes there without asking, and old handovers clear themselves.
function handoverFile(target) {
  const pad = (n) => String(n).padStart(2, "0"), d = new Date();
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const slug = (target.spaceName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "session";
  const tmp = isWindows() ? `${path(home())}/AppData/Local/Temp` : "/tmp";
  return `${tmp}/herdr-handovers/${stamp}-${slug}.md`;
}

// The ⇢ button: the prompt goes to the chat at once (not on the watcher's next round); the dialog opens when it's done.
export function requestHandover(target) {
  const h = { ...target, file: handoverFile(target), state: "writing", at: Date.now() };
  put(target.terminal, h);
  send(target.terminal, h.file);
}

async function send(terminal, file) {
  const r = await hc(["send", terminal, writePrompt(file)]).catch((e) => ({ code: 1, stderr: String(e) }));
  if (r.code === 0) return;
  put(terminal, null);
  notify({ title: "Handover failed", body: (r.stderr || r.stdout || "hc send failed").trim().slice(0, 300), level: "error" });
}
export const cancelHandover = (terminal) => put(terminal, null);

const writePrompt = (file) => `Your context is filling up, so this work moves to a fresh Claude session. Write a handover for it and do nothing else (don't continue the task).

Save it as Markdown to ${file} (create the folder if needed). The new session has none of this conversation, only that file, so make it self-contained and specific, with exact paths, commands, branch names, ticket keys and ids:
- Goal: what the person wants, their requirements and preferences, and how they like to work.
- Done so far: what changed and where (files, commits, PRs), and how it was verified.
- Current state: branch, uncommitted changes, what works, what fails (with the exact error), anything running.
- Decisions and why; approaches tried that didn't work, so they aren't tried again.
- Open questions for the person.
- Next steps, in order, concrete enough to start on right away.

When the file is written, reply with its path only.`;

const AFTER = "Then say in a few lines what you understood and what you'll do next, and carry on with the next steps unless the handover says to wait for the person.";
const continuePrompt = (file) => `Continue the work handed over from a previous session. The handover is in ${file}: read it first, and the files it points to as needed. ${AFTER}`;
const continueWith = (text) => `Continue the work handed over from a previous session. Its handover is below; read the files it points to as needed. ${AFTER}\n\n<handover>\n${text}\n</handover>`;

// The handover's text, or null while it isn't written. Through the shell: mods' own file reading stops at home.
export async function readHandover(file) {
  const [command, ...args] = await shellArgv('cat "$1"');
  const r = await exec(command, [...args, "_", file]).catch(() => null);
  return r?.code === 0 && r.stdout.trim() ? r.stdout : null;
}

// From the dialog's "Hand over": `args` are claude-space's (options, model, more arguments), as for a new agent tab;
// `edited` is the person's version of the handover, null when they left it as written.
export async function startHandover(h, args, edited) {
  const argv = await scriptArgv("claude-space", ...args, edited ? continueWith(edited) : continuePrompt(h.file));
  run("tab.new", { space: h.space, argv, ...(h.cwd ? { folder: h.cwd } : {}) });
}

// The tab bar runs this once: it watches for the written handover; it does nothing while none is pending.
export async function watchHandovers(cx) {
  for (;;) {
    for (const [terminal, h] of Object.entries(pendingHandovers())) {
      const pane = panes().find((p) => p.terminal === terminal);
      if (!pane) {
        put(terminal, null);
        notify({ title: "Handover stopped", body: "The chat's terminal is gone.", level: "warning" });
        continue;
      }
      // A request from before this version.
      if (h.state === "send") { put(terminal, { ...h, state: "writing" }); send(terminal, h.file); continue; }
      if (Date.now() - h.at > GIVE_UP) {
        put(terminal, null);
        notify({ title: "Handover gave up", body: `No handover written after 30 minutes (${h.file}).`, level: "warning" });
        continue;
      }
      if (pane.status === "working" || pane.status === "blocked" || !(await readHandover(h.file))) continue;
      put(terminal, null);
      openOverlay({ mod: "agent-launcher", kind: "dialog", width: 640, height: 800, props: { role: "launch", handover: h } });
    }
    await cx.sleep(1500);
  }
}
