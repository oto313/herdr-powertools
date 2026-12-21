// What ticket-workspaces' views share: the settings, where ticket workspaces live, and running the bin/ scripts
// and the system's opener, clipboard and editor on macOS, Linux and Windows.
import { appHome, home, exec, hc, readTextFile, panes, terminals, window } from "herdr";
import * as fs from "fs/promises";

export const isWindows = () => window()?.platform === "windows";
const isLinux = () => window()?.platform === "linux";

// Forward slashes, "~" expanded, no trailing slash: Windows hands out C:\… paths, the code compares C:/….
export const path = (p) => (p ?? "").trim().replace(/\\/g, "/").replace(/^~(?=\/|$)/, home().replace(/\\/g, "/")).replace(/\/$/, "");
export const json = async (f) => { try { return JSON.parse((await readTextFile(f)) ?? "null") ?? {}; } catch { return {}; } };
// This mod's settings (jira, stash, tickets), over agent-launcher's (workspace, bash): the profiles and their
// folders are the launcher's.
export const settings = async () => ({ ...(await json(`${appHome()}/data/agent-launcher/settings.json`)), ...(await json(`${appHome()}/data/ticket-workspaces/settings.json`)) });
const isAbsolute = (p) => /^([\/~]|[A-Za-z]:[\\/])/.test(p);

// agent-launcher's profile folders: settings "profileDirs", else <workspace>/profiles. A folder's workspace is the
// folder above it when it is called "profiles", else the folder itself.
async function profileRoots() {
  const s = await settings();
  const dirs = Array.isArray(s.profileDirs) ? s.profileDirs.filter((d) => typeof d === "string" && d.trim()).map(path) : [];
  const roots = dirs.length ? dirs : (path(s.workspace) ? [`${path(s.workspace)}/profiles`] : []);
  return roots.map((root) => ({ root, workspace: root.split("/").pop() === "profiles" ? root.slice(0, root.lastIndexOf("/")) : root }));
}

// Where ticket workspaces live: each profile's herdr.json "worktree" (true: <folder>/worktrees).
export async function worktreeDirs() {
  const dirs = new Set();
  for (const { root, workspace } of await profileRoots()) {
    for (const n of await fs.readdir(root).catch(() => [])) {
      const h = await json(`${root}/${n}/herdr.json`);
      const folder = path(h.folder) || workspace;
      if (h.worktree === true) dirs.add(`${folder}/worktrees`);
      else if (typeof h.worktree === "string" && h.worktree) dirs.add(isAbsolute(h.worktree) ? path(h.worktree) : `${folder}/${h.worktree}`);
    }
  }
  return [...dirs];
}

// A space's ticket workspace, <worktrees>/<KEY>-<slug>, or null: first by the ticket its terminals are labelled
// with (claude.ticket), the one thing that says which ticket the space is for; else the one its terminals are in
// (a terminal can sit in another ticket's workspace).
export async function spaceWorkspace(space) {
  const dirs = await worktreeDirs(), tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  const key = terminals().filter((t) => space && t.labels?.["herdr.space"] === space.id).map((t) => t.labels["claude.ticket"]).find(Boolean);
  if (key) for (const d of dirs) {
    const hit = (await fs.readdir(d).catch(() => [])).filter((n) => n.startsWith(`${key}-`));
    if (hit.length === 1) return `${d}/${hit[0]}`;
  }
  for (const p of panes().filter((p) => tabs.has(p.tab) && p.cwd)) {
    const cwd = path(p.cwd), d = dirs.find((d) => cwd.startsWith(d + "/"));
    if (d) return `${d}/${cwd.slice(d.length + 1).split("/")[0]}`;
  }
  return null;
}

// The workspace the Repo: picker lists for a space: its ticket worktree, else the nearest folder at or above
// one of its terminals' folders that holds a repositories.yaml. Only for showing repos: teardown and the bin
// delete what spaceWorkspace finds, never this.
export async function repoWorkspace(space) {
  const ws = await spaceWorkspace(space);
  if (ws) return ws;
  const tabs = new Set((space?.tabs ?? []).map((t) => t.id));
  for (const p of panes().filter((p) => tabs.has(p.tab) && p.cwd)) {
    // Mods may only read inside home: stop there (fs.exists throws outside it).
    const top = path(home());
    for (let d = path(p.cwd); d.startsWith(top + "/"); d = d.slice(0, d.lastIndexOf("/"))) {
      try { if (await fs.exists(`${d}/repositories.yaml`)) return d; } catch {}
    }
  }
  return null;
}

export const bin = (name) => `${appHome()}/mods/ticket-workspaces/bin/${name}`;

// Windows runs no script by its #! line: bash goes first, Git for Windows' unless settings "bash" names another.
async function bash() {
  return (await settings()).bash || "C:/Program Files/Git/bin/bash.exe";
}
export async function scriptArgv(name, ...args) {
  return isWindows() ? [await bash(), bin(name), ...args] : [bin(name), ...args];
}
// agent-launcher's claude-space, which starts Claude with the space's profile: this mod depends on it.
export const launcherScript = () => `${appHome()}/mods/agent-launcher/bin/claude-space`;
export async function launcherArgv(...args) {
  return isWindows() ? [await bash(), launcherScript(), ...args] : [launcherScript(), ...args];
}
export async function runScript(name, args, options) {
  const [command, ...rest] = await scriptArgv(name, ...args);
  return exec(command, rest, options);
}
export async function shellArgv(command) {
  return isWindows() ? [await bash(), "-c", command] : ["sh", "-c", command];
}

// The line that starts a bin/ script at a terminal's prompt (hc send). macOS and Linux run it by its #! line.
// On Windows that works in bash only (the shell the launcher leaves after its last session); Herdr's own shell
// there is PowerShell, which needs `& 'bash.exe' 'script'`, and cmd plain double quotes.
export async function promptLine(address, name) {
  if (!isWindows()) return `'${bin(name)}'`;
  const argv = (await scriptArgv(name)).map(path);
  const shell = await hc(["get", address, "--json"]).then((r) => JSON.parse(r.stdout).foreground?.name ?? "").catch(() => "");
  if (/^(pwsh|powershell)(\.exe)?$/i.test(shell)) return `& ${argv.map((a) => `'${a.replace(/'/g, "''")}'`).join(" ")}`;
  if (/^cmd(\.exe)?$/i.test(shell)) return argv.map((a) => `"${a}"`).join(" ");
  return `'${argv[argv.length - 1]}'`;
}

// rundll32 hands the URL to the default browser without cmd re-reading its & and ? characters.
export const openUrl = (url) => url && (isWindows() ? exec("rundll32", ["url.dll,FileProtocolHandler", url])
  : exec(isLinux() ? "xdg-open" : "open", [url])).catch(() => null);

export async function copyText(text) {
  // Windows: the text goes through a file, not PowerShell's command line, whose quoting mangles " and newlines.
  if (isWindows()) {
    const dir = `${appHome()}/data/ticket-workspaces/tmp`, file = `${dir}/clip-${Date.now()}.txt`;
    try {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file, text);
      return await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", `Get-Content -Raw -Encoding UTF8 -LiteralPath '${file.replace(/'/g, "''")}' | Set-Clipboard`]).catch(() => null);
    } finally { await fs.unlink(file).catch(() => null); }
  }
  const to = isLinux() ? "{ wl-copy 2>/dev/null || xclip -selection clipboard; }" : "pbcopy";
  return exec("sh", ["-c", `printf %s "$1" | ${to}`, "_", text]).catch(() => null);
}

// A folder in the system's file manager: Finder, File Explorer, or the desktop's (xdg-open).
export function openFolder(dir) {
  if (isWindows()) return exec("explorer", [dir.replace(/\//g, "\\")]).catch(() => null);
  return exec(isLinux() ? "xdg-open" : "open", [dir]).catch(() => null);
}

// VS Code: macOS by its app name; elsewhere its `code` launcher (on Windows a .cmd, so through cmd).
export async function openInVsCode(target) {
  // Windows: code is a .cmd launcher; started by its full path (from `where`) rather than through `cmd /c`, which
  // would read &, ^ and % in the path as its own.
  if (isWindows()) {
    const where = await exec("where", ["code"]).catch(() => null);
    const launcher = (where?.stdout ?? "").split(/\r?\n/).map((l) => l.trim()).find((l) => /\.cmd$/i.test(l));
    const win = target.replace(/\//g, "\\");
    return (launcher ? exec(launcher, [win]) : exec("cmd", ["/c", "code", win])).catch(() => null);
  }
  return exec(isLinux() ? "code" : "open", isLinux() ? [target] : ["-a", "Visual Studio Code", target]).catch(() => null);
}
