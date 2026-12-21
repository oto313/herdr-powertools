// The home space: one space with a Claude chat in Herdr's own folder (settings "home": { name, folder }; default
// "Herdr" in the app home, where Herdr's AGENTS.md explains mods, layouts and keys), for changing and steering Herdr,
// and the place where background jobs show their progress (a "Removing …" tab of the bin). "home": false turns it off.
//
// It is found by its chat's terminal, labelled agent-launcher.home (space-profiles.home before the split) by `claude-space --home`; a mod can't learn a new
// space's id from space.new. The sidebar keeps it: created when missing, first in its list (spaces.js ordered()).
import { spaces, terminals, run, notify, appHome, home as homeDir } from "herdr";
import { settings, path, scriptArgv } from "./lib.js";

const LABELS = ["agent-launcher.home", "space-profiles.home"];
let creating = 0;   // when space.new was last asked for, so a slow start isn't answered with a second space

export async function homeOptions() {
  const h = (await settings()).home;
  if (h === false) return null;
  return { name: (h && typeof h.name === "string" && h.name) || "Herdr", folder: path((h && h.folder) || appHome()) };
}

// The home space's id, or null.
export function homeSpace() {
  const t = terminals().find((t) => LABELS.some((l) => t.labels?.[l]));
  const id = t?.labels?.["herdr.space"];
  return id && spaces().some((s) => s.id === id) ? id : null;
}

// Create the home space when it is missing (and wanted). The space appears without being shown. `auto`: the
// service's check, which only makes one when settings "home" asks for it (an object, or true); the palette's
// "Herdr chat" makes one whenever it is missing.
export async function ensureHome(auto = false) {
  if (homeSpace() || Date.now() - creating < 30000) return;
  const h = (await settings()).home;
  if (auto && !(h === true || (h && typeof h === "object"))) return;
  const o = await homeOptions();
  if (!o || homeSpace()) return;
  creating = Date.now();
  run("space.new", { name: o.name, folder: o.folder, argv: await scriptArgv("claude-space", "--home"), focus: false });
}

// Show the home space (the palette's "Herdr chat"), creating it first when missing.
export async function showHome(cx) {
  const id = homeSpace();
  if (id) return run("space.select", { id });
  await ensureHome();
  for (let i = 0; i < 40 && !homeSpace(); i++) await cx.sleep(250);
  if (homeSpace()) run("space.select", { id: homeSpace() });
}

// A job whose progress is worth watching: a tab in the home space (not shown; a notification points there), else
// in the shown space.
export function progressTab(name, argv) {
  const id = homeSpace();
  if (!id) return run("tab.new", { name, folder: homeDir(), argv });
  run("tab.new", { space: id, name, folder: homeDir(), argv, focus: false });
  notify({ title: name, body: `Its progress is in the ${spaces().find((s) => s.id === id)?.name ?? "home"} space.`, level: "info" });
}
