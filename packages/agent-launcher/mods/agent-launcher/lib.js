// What agent-launcher's views share: the settings, and running the bin/ scripts and the system's opener and
// clipboard on macOS, Linux and Windows.
import { appHome, home, exec, hc, readTextFile, panes, terminals, window } from "herdr";
import * as fs from "fs/promises";

export const isWindows = () => window()?.platform === "windows";
const isLinux = () => window()?.platform === "linux";

// Forward slashes, "~" expanded, no trailing slash: Windows hands out C:\… paths, the code compares C:/….
export const path = (p) => (p ?? "").trim().replace(/\\/g, "/").replace(/^~(?=\/|$)/, home().replace(/\\/g, "/")).replace(/\/$/, "");
export const json = async (f) => { try { return JSON.parse((await readTextFile(f)) ?? "null") ?? {}; } catch { return {}; } };
export const settings = () => json(`${appHome()}/data/agent-launcher/settings.json`);
export const bin = (name) => `${appHome()}/mods/agent-launcher/bin/${name}`;

// Windows runs no script by its #! line: bash goes first, Git for Windows' unless settings "bash" names another.
export async function bashPath() {
  return (await settings()).bash || "C:/Program Files/Git/bin/bash.exe";
}
export async function scriptArgv(name, ...args) {
  return isWindows() ? [await bashPath(), bin(name), ...args] : [bin(name), ...args];
}
export async function runScript(name, args, options) {
  const [command, ...rest] = await scriptArgv(name, ...args);
  return exec(command, rest, options);
}
export async function shellArgv(command) {
  return isWindows() ? [await bashPath(), "-c", command] : ["sh", "-c", command];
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

// Ends a process: SIGTERM on macOS and Linux. Windows has no signals: taskkill ends it, and its children with it.
export function endProcess(pid) {
  return isWindows() ? exec("taskkill", ["/PID", String(pid), "/T", "/F"]) : exec("kill", ["-TERM", String(pid)]);
}

// Ends the claude the launcher (bin/claude-space, process pid) runs: its child on macOS and Linux. On Windows
// Git's bash.exe starts another bash, which starts claude.exe, so it is the claude.exe anywhere below pid, ended
// with its children (MCP servers). Code 1 when there is none.
export function endLauncherClaude(pid) {
  if (!isWindows()) return exec("pkill", ["-TERM", "-P", String(pid)]);
  const ps = `$all = @(Get-CimInstance Win32_Process); $seen = [Collections.Generic.HashSet[uint32]]::new()
$todo = [Collections.Generic.Queue[uint32]]::new(); $todo.Enqueue(${Number(pid)}); $hit = $false
while ($todo.Count) { $p = $todo.Dequeue(); if (-not $seen.Add($p)) { continue }
  foreach ($c in $all) { if ($c.ParentProcessId -ne $p -or $c.ProcessId -eq $p) { continue }
    if ($c.Name -eq 'claude.exe') { taskkill /PID $c.ProcessId /T /F | Out-Null; $hit = $true } else { $todo.Enqueue($c.ProcessId) } } }
if (-not $hit) { exit 1 }`;
  return exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", ps]);
}

// rundll32 hands the URL to the default browser without cmd re-reading its & and ? characters.
export const openUrl = (url) => url && (isWindows() ? exec("rundll32", ["url.dll,FileProtocolHandler", url])
  : exec(isLinux() ? "xdg-open" : "open", [url])).catch(() => null);

export function copyText(text) {
  if (isWindows()) return exec("powershell", ["-NoProfile", "-Command", `Set-Clipboard -Value '${text.replace(/'/g, "''")}'`]).catch(() => null);
  const to = isLinux() ? "{ wl-copy 2>/dev/null || xclip -selection clipboard; }" : "pbcopy";
  return exec("sh", ["-c", `printf %s "$1" | ${to}`, "_", text]).catch(() => null);
}
