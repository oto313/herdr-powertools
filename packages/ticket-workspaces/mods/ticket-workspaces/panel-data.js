// Ticket data for a ticket space (space-templates): its Jira card (bin/ticket-info) and its repos' pull
// requests and CI (bin/ticket-prs), kept in shared("ticket.data")[spaceId] = {key, card, prs, at, error}
// so the status chip, the panel and the Spaces sidebar all show the same thing.
import { terminals, shared, setShared } from "herdr";
import * as fs from "fs/promises";
import { worktreeDirs, runScript, openUrl, copyText } from "./lib.js";


// The Jira key of a space: the claude.ticket label its Claude terminal carries.
export const ticketOf = (spaceId) =>
  terminals().find((t) => t.labels?.["herdr.space"] === spaceId && t.labels?.["claude.ticket"])?.labels["claude.ticket"] ?? null;

// The space's Claude terminal (the one claude-space labelled), for sending it text.
export const agentOf = (spaceId) => {
  const mine = terminals().filter((t) => t.labels?.["herdr.space"] === spaceId && t.labels?.["claude.ticket"]);
  return (mine.find((t) => t.program?.agent) ?? mine[0])?.address ?? null;
};

// The ticket's workspace: <worktrees>/<KEY>-<slug>.
export async function workspaceOf(key) {
  for (const d of await worktreeDirs()) {
    const hit = (await fs.readdir(d).catch(() => [])).find((n) => n === key || n.startsWith(`${key}-`));
    if (hit) return `${d}/${hit}`;
  }
  return null;
}

const parse = (r) => { try { return r.code === 0 ? JSON.parse(r.stdout) : null; } catch { return null; } };
const loading = new Set();

// Fetches a space's ticket and PRs and stores them; resolves when done. Card or PRs failing keeps the last good one.
export async function load(spaceId, key) {
  if (!key || loading.has(spaceId)) return;
  loading.add(spaceId);
  try {
    const ws = await workspaceOf(key);
    const [card, prs] = await Promise.all([
      runScript("ticket-info", [key], { timeout: 30000 }).catch((e) => ({ code: 1, stderr: String(e) })),
      ws ? runScript("ticket-prs", [ws], { timeout: 90000 }).catch((e) => ({ code: 1, stderr: String(e) })) : { code: 0, stdout: "[]" },
    ]);
    const prev = (shared("ticket.data") ?? {})[spaceId];
    const same = prev?.key === key;
    const entry = {
      key, workspace: ws, at: Date.now(),
      card: parse(card) ?? (same ? prev.card : null),
      prs: parse(prs) ?? (same ? prev.prs : null),
      error: [card.code ? (card.stderr || "Jira fetch failed").trim() : "", prs.code ? (prs.stderr || "PR lookup failed").trim() : ""].filter(Boolean).join(" · ") || null,
    };
    setShared("ticket.data", { ...(shared("ticket.data") ?? {}), [spaceId]: entry });
  } finally {
    loading.delete(spaceId);
  }
}
export const isLoading = (spaceId) => loading.has(spaceId);

// The worst CI over a space's PRs (failure > pending > success), and counts, for badges.
export function summary(entry) {
  const prs = (entry?.prs ?? []).filter((r) => r.pr && r.pr.state === "OPEN");
  const ci = prs.some((r) => r.pr.ci === "failure") ? "failure" : prs.some((r) => r.pr.ci === "pending") ? "pending"
    : prs.some((r) => r.pr.ci === "success") ? "success" : "none";
  return {
    open: prs.length, ci,
    conflict: prs.some((r) => r.pr.conflict),
    changes: prs.some((r) => r.pr.review === "CHANGES"),
    approved: prs.length > 0 && prs.every((r) => r.pr.review === "APPROVED"),
  };
}

export const ciColor = (ci, t) => ({ failure: t.blocked, pending: t.working, success: t.ansi2 }[ci] ?? t.dim);

export { openUrl, copyText as copy };
