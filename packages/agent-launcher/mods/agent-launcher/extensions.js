// Extensions: other mods that add to agent-launcher without it knowing about them (EXTENSIONS.md). A mod is one
// when its folder has either of:
//   agent-launcher.json        { "asks": { "<question>": { "props": {...}, "width": n, "height": n } } }: a profile
//                              whose herdr.json has "<question>": true (askTicket) is started through that mod's
//                              dialog, opened with those props plus { template, args }
//   bin/agent-launcher-hook    run by bin/claude-space as `prepare` before Claude starts, and by the bin as
//                              `describe SPACE SPACES` and `remove SPACE SPACES [--force]` when a space is deleted
import { appHome, spaces, panes, terminals, exec } from "herdr";
import * as fs from "fs/promises";
import { mkdir, writeFile, unlink } from "fs/promises";
import { isWindows, json, bashPath } from "./lib.js";

const SELF = "agent-launcher";
const modsDir = () => `${appHome()}/mods`;

// The installed extensions, in folder order: [{ mod, asks, hook }].
export async function extensions() {
  const out = [];
  for (const mod of (await fs.readdir(modsDir()).catch(() => [])).sort()) {
    if (mod === SELF || mod.startsWith(".")) continue;
    const manifest = await json(`${modsDir()}/${mod}/agent-launcher.json`);
    const hookFile = `${modsDir()}/${mod}/bin/agent-launcher-hook`;
    const hook = (await fs.exists(hookFile).catch(() => false)) ? hookFile : null;
    const asks = manifest.asks && typeof manifest.asks === "object" ? manifest.asks : {};
    if (hook || Object.keys(asks).length) out.push({ mod, asks, hook });
  }
  return out;
}

// Each question a profile can ask, and the extension that asks it: { askTicket: { mod, props, width, height } }.
export async function asks() {
  const out = {};
  for (const e of await extensions()) for (const [q, spec] of Object.entries(e.asks)) out[q] ??= { mod: e.mod, ...spec };
  return out;
}

// What a hook is told about a space: its folders now and the labels its terminals carry.
export function spaceInfo(s, ps = panes(), ts = terminals()) {
  const tabs = new Set((s.tabs ?? []).map((t) => t.id)), local = s.id.split("/").pop();
  const labels = {};
  for (const t of ts) if (t.labels?.["herdr.space"] === local) for (const [k, v] of Object.entries(t.labels)) if (v) labels[k] ??= v;
  return { id: s.id, name: s.name, machine: s.machine ?? null, cwds: ps.filter((p) => tabs.has(p.tab) && p.cwd).map((p) => p.cwd), labels };
}

const allInfo = () => { const ps = panes(), ts = terminals(); return spaces().map((s) => spaceInfo(s, ps, ts)); };

// The argv that runs a hook (Windows starts no script by its #! line).
export async function hookArgv(hook, ...args) {
  return isWindows() ? [await bashPath(), hook, ...args] : ["bash", hook, ...args];
}

// What deleting a space also removes, from every extension: [{ mod, hook, lines, dirty }], only those with something.
// The spaces' JSON goes to hooks in files (@<path>): every space's details on a command line can outgrow Windows'
// 32 767 characters, and JSON quoting through it is fragile.
async function asFile(text) {
  const dir = `${appHome()}/data/agent-launcher/tmp`, file = `${dir}/space-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.json`;
  await mkdir(dir, { recursive: true });
  await writeFile(file, text);
  return file;
}
const drop = (...files) => Promise.all(files.map((f) => unlink(f).catch(() => null)));

export async function describe(space) {
  const info = await asFile(JSON.stringify(spaceInfo(space))), all = await asFile(JSON.stringify(allInfo()));
  try { return await describeWith(info, all); } finally { await drop(info, all); }
}
async function describeWith(infoFile, allFile) {
  const info = `@${infoFile}`, all = `@${allFile}`;
  const out = [];
  for (const e of (await extensions()).filter((e) => e.hook)) {
    const [cmd, ...args] = await hookArgv(e.hook, "describe", info, all);
    const r = await exec(cmd, args, { timeout: 60000 }).catch((err) => ({ code: 1, stdout: String(err) }));
    const lines = (r.stdout ?? "").trim().split("\n").filter(Boolean);
    if (lines.length) out.push({ mod: e.mod, hook: e.hook, lines, dirty: r.code === 3 });
  }
  return out;
}

// The argv of one extension's removal for a space (for a tab that shows its progress), and running it unseen.
export async function removeArgv(hook, info, all, force) {
  return hookArgv(hook, "remove", info, all, ...(force ? ["--force"] : []));
}
export async function removeAll(found, info, all, force) {
  const results = [];
  for (const f of found) {
    const [cmd, ...args] = await removeArgv(f.hook, info, all, force);
    results.push({ mod: f.mod, ...(await exec(cmd, args, { timeout: 300000 }).catch((err) => ({ code: 1, stdout: String(err) }))) });
  }
  return results;
}
// For a removal after the space is closed: its details, kept in files (@<path>) until the removal has run (the bin's
// tab reads them when it starts; old ones are cleared with the next snapshot).
export async function snapshot(space) {
  const dir = `${appHome()}/data/agent-launcher/tmp`;
  for (const f of await fs.readdir(dir).catch(() => [])) {
    const at = parseInt(f.slice(6, 14), 36);
    if (f.startsWith("space-") && Date.now() - at > 86400000) await unlink(`${dir}/${f}`).catch(() => null);
  }
  return { info: `@${await asFile(JSON.stringify(spaceInfo(space)))}`, all: `@${await asFile(JSON.stringify(allInfo()))}` };
}
