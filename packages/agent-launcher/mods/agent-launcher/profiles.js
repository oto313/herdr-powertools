// Profiles, <folder>/<name>/ (AGENTS.md, settings.json, skills/, herdr.json, mcp.json), read and changed for the
// dialog's Profiles view, and listed in Herdr's + menu through programs.json.
//
// The folders: settings "profileDirs" (in order; the first that has a name wins), else <workspace>/profiles. Each
// folder's workspace (its mcp.json, a space's default start folder) is the folder above it when it is called
// "profiles", else the folder itself. bin/claude-space finds them the same way.
//
// herdr.json fields the dialog edits (others are kept as they are):
//   askTicket   the new-space menu asks for a ticket key (an extension asks it: ticket-workspaces)
//   worktree    a ticket gets its own worktree (true: <folder>/worktrees, or a path)
//   chrome      Claude in Chrome on by default
//   strictMcp   only the servers named in "mcp" (and the profile's own mcp.json), not the person's others
//   mcp         server names from <workspace>/mcp.json
//   folder      where the space starts (default: the workspace)
import { appHome, exec, readTextFile, writeTextFile, home } from "herdr";
import * as fs from "fs/promises";
import { settings, path, json, scriptArgv, shellArgv } from "./lib.js";

export const NAME = /^[a-z0-9][a-z0-9._-]{0,39}$/;
// Our entries in programs.json all start with this; nothing else there is touched.
const PREFIX = "agent-launcher-";
// The badges: icons/profile-0.svg … profile-5.svg, the Claude glyph with a coloured dot (the idea from herdr-claude-profiles).
export const BADGES = 6;
export const badge = (i) => `mods/agent-launcher/icons/profile-${i % BADGES}.svg`;

export async function workspace() { return path((await settings()).workspace) || null; }

const sourceWorkspace = (root) => (root.split("/").pop() === "profiles" ? root.slice(0, root.lastIndexOf("/")) : root);

// The folders profiles are taken from: [{ root, workspace, configured }]. `configured`: from "profileDirs".
export async function sources() {
  const s = await settings();
  const dirs = Array.isArray(s.profileDirs) ? s.profileDirs.filter((d) => typeof d === "string" && d.trim()).map(path) : [];
  if (dirs.length) return dirs.map((root) => ({ root, workspace: sourceWorkspace(root), configured: true }));
  const ws = path(s.workspace);
  return ws ? [{ root: `${ws}/profiles`, workspace: ws, configured: false }] : [];
}

// Sets settings "profileDirs" (an empty list goes back to <workspace>/profiles). Other settings are kept.
export async function setSources(dirs) {
  const file = `${appHome()}/data/agent-launcher/settings.json`, before = await readTextFile(file);
  let doc = {};
  try { doc = before ? JSON.parse(before) : {}; } catch { throw new Error("agent-launcher's settings.json isn't valid JSON: fix it by hand first"); }
  const home = path("~");
  const list = [...new Set(dirs.map(path))].map((d) => (d.startsWith(home + "/") ? "~" + d.slice(home.length) : d));
  if (list.length) doc.profileDirs = list; else delete doc.profileDirs;
  await writeTextFile(file, JSON.stringify(doc, null, 2) + "\n", before ?? null);
}

// [{ name, dir, root, workspace, herdr, hasAgents, hasSettings, skills, ownMcp }]: folder order, then by name; a name
// already found in an earlier folder is left out (marked in `shadowed` of the one that wins).
export async function list() {
  const out = [], seen = new Map();
  for (const src of await sources()) {
    const names = (await fs.readdir(src.root, { withFileTypes: true }).catch(() => []))
      .filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort();
    for (const name of names) {
      const dir = `${src.root}/${name}`;
      if (seen.has(name)) { seen.get(name).shadowed.push(dir); continue; }
      const has = (f) => fs.exists(`${dir}/${f}`).catch(() => false);
      const skills = (await fs.readdir(`${dir}/skills`, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).length;
      const p = { name, dir, root: src.root, workspace: src.workspace, herdr: await json(`${dir}/herdr.json`), hasAgents: await has("AGENTS.md"),
        hasSettings: await has("settings.json"), skills, ownMcp: Object.keys((await json(`${dir}/mcp.json`)).mcpServers ?? {}), shadowed: [] };
      seen.set(name, p);
      out.push(p);
    }
  }
  return out;
}

// A profile by name, as bin/claude-space finds it, or null.
export async function find(name) { return name ? (await list()).find((p) => p.name === name) ?? null : null; }

// The MCP servers a profile can name: its workspace's mcp.json's.
export async function servers(ws) {
  return ws ? Object.keys((await json(`${ws}/mcp.json`)).mcpServers ?? {}).sort() : [];
}

// Writes herdr.json with `changes` merged in (null or undefined removes a field), only over what was read.
export async function saveHerdr(dir, changes) {
  const file = `${dir}/herdr.json`, before = await readTextFile(file);
  let doc = {};
  try { doc = before ? JSON.parse(before) : {}; } catch { throw new Error("herdr.json isn't valid JSON: fix it by hand first"); }
  for (const [k, v] of Object.entries(changes)) { if (v === null || v === undefined || v === "") delete doc[k]; else doc[k] = v; }
  await writeTextFile(file, JSON.stringify(doc, null, 2) + "\n", before ?? null);
}

// File operations through a shell: sh on macOS and Linux, Git for Windows' bash on Windows (whose own PATH has no
// mkdir, cp, mv or rm). `script` gets `args` as $1, $2, …
const run = async (script, args) => {
  const [cmd, ...pre] = await shellArgv(script);
  const r = await exec(cmd, [...pre, "agent-launcher", ...args]).catch((e) => ({ code: 1, stderr: String(e) }));
  if (r.code !== 0) throw new Error((r.stderr ?? "").trim() || `${script.split(" ")[0]} failed`);
};

// A new profile in folder `root`: its folder with herdr.json and a starter AGENTS.md, or a copy of `from`.
export async function create(name, root, from = null) {
  if (!root) throw new Error("No profile folder: add one under Profile folders");
  if (!NAME.test(name)) throw new Error("Use lowercase letters, digits, - . _ (a folder name)");
  if ((await list()).some((p) => p.name === name)) throw new Error(`${name} already exists`);
  await run('mkdir -p "$1"', [root]);
  const dir = `${root}/${name}`;
  if (await fs.exists(dir).catch(() => false)) throw new Error(`${name} already exists`);
  if (from) return run('cp -R "$1" "$2"', [from, dir]);
  await run('mkdir -p "$1"', [dir]);
  await writeTextFile(`${dir}/herdr.json`, JSON.stringify({ askTicket: false, worktree: false, strictMcp: false, chrome: false }, null, 2) + "\n", null);
  await writeTextFile(`${dir}/AGENTS.md`, `# ${name}\n\nInstructions for Claude in spaces started from the ${name} profile.\n`, null);
}

export async function rename(dir, name) {
  if (!NAME.test(name)) throw new Error("Use lowercase letters, digits, - . _ (a folder name)");
  const to = `${dir.slice(0, dir.lastIndexOf("/"))}/${name}`;
  if (to === dir) return dir;
  if (await fs.exists(to).catch(() => false)) throw new Error(`${name} already exists`);
  await run('mv "$1" "$2"', [dir, to]);
  return to;
}

// The folder goes to the Trash where there is one (macOS), else is deleted. It is in the workspace's git checkout,
// so a committed profile can also come back from git.
export async function remove(dir) {
  const trash = `${path(home())}/.Trash`;
  if (await fs.exists(trash).catch(() => false)) return run('mv "$1" "$2"', [dir, `${trash}/${dir.split("/").pop()}-${Date.now()}`]);
  return run('rm -rf "$1"', [dir]);
}

// Herdr's + menu: one programs.json entry per profile, "Claude · <name>", starting claude-space --profile <name>.
// Herdr's own Claude Code entry is left alone. Writes only when something changed.
export async function syncPrograms(profiles) {
  const file = `${appHome()}/programs.json`, before = await readTextFile(file);
  let doc;
  try { doc = before ? JSON.parse(before) : {}; } catch { throw new Error("programs.json isn't valid JSON, so the + menu wasn't updated"); }
  const programs = { ...(doc.programs ?? {}) };
  for (const k of Object.keys(programs)) if (k.startsWith(PREFIX)) delete programs[k];
  const launcher = await scriptArgv("claude-space");
  profiles.forEach((p, i) => {
    programs[PREFIX + p.name] = { name: `Claude · ${p.name}`, icon: badge(i), tint: false, tile: "#1c1d21", color: "#ffffff",
      run: [...launcher, "--profile", p.name] };
  });
  const next = JSON.stringify({ ...doc, programs }, null, 2) + "\n";
  if (next !== before) await writeTextFile(file, next, before ?? null);
}
