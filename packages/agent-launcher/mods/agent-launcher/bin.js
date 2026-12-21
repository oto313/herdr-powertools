// The bin: spaces put away instead of closed. A binned space keeps its tabs and shells, but the Claude chats the
// launcher started in it are stopped (service.js) and resume on Restore. It is closed for good when deleted from the
// bin, or after settings "bin.days" days there (default 5, 0: never). Deleting also runs each extension's cleanup
// (its bin/agent-launcher-hook: a ticket workspace, say). Kept in shared state ("space.bin": space id -> { at, dirty? }).
// Herdr has no way to hide a space: a binned one stays in the sidebar; the palette's "Bin…" lists them.
import { shared, setShared, spaces, run, openOverlay, notify } from "herdr";

export const BIN_DAYS = 5;
export const binned = () => shared("space.bin") ?? {};

// Put a space in the bin. The shown space gives way to the next one outside it.
export function toBin(id) {
  if (!id) return;
  const bin = { ...binned(), [id]: { at: Date.now() } };
  setShared("space.bin", bin);
  const sp = spaces();
  const name = sp.find((s) => s.id === id)?.name ?? "The space";
  if (sp.find((s) => s.id === id)?.active) {
    const next = sp.find((s) => s.id !== id && !bin[s.id]);
    if (next) run("space.select", { id: next.id });
  }
  notify({ title: `${name} is in the bin`, body: "Its chats are paused. Restore it from the palette's Bin…", level: "info" });
}

export function restore(id) {
  const bin = { ...binned() };
  delete bin[id];
  setShared("space.bin", bin);
}

// The dialog that deletes a binned space, after showing what goes with it (bin-delete.js).
export function askDelete(id) {
  openOverlay({ mod: "agent-launcher", kind: "dialog", width: 520, height: 360, props: { role: "bin-delete", id } });
}

export const openBin = () => openOverlay({ mod: "agent-launcher", kind: "dialog", width: 440, height: 340, props: { role: "bin-list" } });

// "3d", "5h", "now": how long ago.
export function ago(at) {
  const m = Math.max(0, Date.now() - at) / 60000;
  return m < 1 ? "now" : m < 60 ? `${Math.floor(m)}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
}
