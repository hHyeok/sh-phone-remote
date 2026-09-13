import { spawnSync } from "node:child_process";
import { bin, capture, cleanEnv } from "./sh.js";
import fs from "node:fs";
import { LAST_WINDOW_FILE, TMUX_CONF, ensureStateDir, writeTmuxConf, type Settings } from "./config.js";

function tmuxArgs(s: Settings, args: string[]): string[] {
  return ["-L", s.socket, ...args];
}

export function tmuxAvailable(): boolean {
  return bin("tmux") !== "tmux" || capture("tmux", ["-V"]).code === 0;
}

export function hasSession(s: Settings, name: string): boolean {
  return (
    spawnSync(bin("tmux"), tmuxArgs(s, ["has-session", "-t", name]), {
      stdio: "ignore",
    }).status === 0
  );
}

/**
 * Ensure the shared session exists (starts the server with our config).
 *
 * The tmux *server* inherits the environment of whoever starts it and hands
 * it to every window. When that's a Claude Code hook, CLAUDE_* vars would leak
 * into every new Claude session, so the server is started with a scrubbed env.
 */
export function ensureSession(s: Settings): void {
  if (hasSession(s, s.session)) return;
  writeTmuxConf();
  spawnSync(
    bin("tmux"),
    ["-L", s.socket, "-f", TMUX_CONF, "new-session", "-d", "-s", s.session, "-c", s.workDir],
    { stdio: "ignore", env: cleanEnv() },
  );
}

export interface WindowInfo {
  id: string;
  index: string;
  name: string;
  active: boolean;
}

export function listWindows(s: Settings): WindowInfo[] {
  const r = capture(
    bin("tmux"),
    tmuxArgs(s, ["list-windows", "-t", s.session, "-F", "#{window_id}\t#{window_index}\t#{window_name}\t#{window_active}"]),
  );
  if (r.code !== 0 || !r.out) return [];
  return r.out.split("\n").map((line) => {
    const [id, index, name, active] = line.split("\t");
    return { id, index, name, active: active === "1" };
  });
}

/** Publish the phone URL to the status bar of desktop clients. */
export function setStatusUrl(s: Settings, url: string | null): void {
  if (!hasSession(s, s.session)) return;
  spawnSync(
    bin("tmux"),
    tmuxArgs(s, ["set-option", "-g", "@spr_url", url ? ` phone: ${url} ` : ""]),
    { stdio: "ignore" },
  );
}

/** Remember the window a Claude session was last opened in (for the phone). */
export function rememberWindow(windowId: string): void {
  ensureStateDir();
  fs.writeFileSync(LAST_WINDOW_FILE, windowId);
}

/**
 * The window the phone should land on: the most recently opened Claude
 * window if it still exists, else the last window in the session.
 */
export function phoneTargetWindow(s: Settings): string | null {
  const windows = listWindows(s);
  if (windows.length === 0) return null;
  if (fs.existsSync(LAST_WINDOW_FILE)) {
    const last = fs.readFileSync(LAST_WINDOW_FILE, "utf8").trim();
    if (windows.some((w) => w.id === last)) return last;
  }
  return windows[windows.length - 1].id;
}

/** Open a window in the shared session. Returns its tmux window id (e.g. "@3"). */
export function newWindow(s: Settings, dir: string, name: string, command: string): string | null {
  ensureSession(s);
  const r = capture(
    bin("tmux"),
    tmuxArgs(s, [
      "new-window", "-t", s.session, "-n", name, "-c", dir,
      "-P", "-F", "#{window_id}",
      command,
    ]),
  );
  return r.code === 0 && r.out ? r.out : null;
}

/** Attach the current TTY to the main session (for your local terminal). */
export function attachMain(s: Settings): number {
  ensureSession(s);
  return (
    spawnSync(bin("tmux"), tmuxArgs(s, ["attach", "-t", s.session]), {
      stdio: "inherit",
    }).status ?? 1
  );
}

/**
 * Attach this terminal to one window, without stealing the "current window"
 * from other terminals or the phone.
 *
 * Every terminal gets its own session *grouped* with main (same windows, own
 * cursor), which is destroyed when the terminal detaches. The windows survive
 * in main.
 */
export function attachToWindow(s: Settings, windowId: string): number {
  ensureSession(s);
  const name = `t${process.pid}`;
  // One tmux invocation: create the grouped session and attach, point it at
  // the window, then arm destroy-unattached (must come *after* attaching, or
  // the still-detached session would be destroyed on the spot).
  const r = spawnSync(
    bin("tmux"),
    tmuxArgs(s, [
      "new-session", "-s", name, "-t", s.session, ";",
      "select-window", "-t", `${name}:${windowId}`, ";",
      "set-option", "-t", name, "destroy-unattached", "on",
    ]),
    { stdio: "inherit" },
  );
  // Belt and braces: if the terminal died without a clean detach.
  spawnSync(bin("tmux"), tmuxArgs(s, ["kill-session", "-t", name]), { stdio: "ignore" });
  return r.status ?? 1;
}

/**
 * Attach as the phone: a session grouped with main (shares windows, but can
 * view a different one and resizes independently). Used by ttyd.
 */
export function attachPhone(s: Settings): number {
  ensureSession(s);
  const target = phoneTargetWindow(s);
  const jump = target ? [";", "select-window", "-t", `phone:${target}`] : [];
  // Existing phone session: point it at the target first, then attach.
  // Fresh one: create+attach, then select (the session doesn't exist before).
  const args = hasSession(s, "phone")
    ? [...(target ? ["select-window", "-t", `phone:${target}`, ";"] : []), "attach", "-t", "phone"]
    : ["new-session", "-s", "phone", "-t", s.session, ...jump];
  return (
    spawnSync(bin("tmux"), tmuxArgs(s, args), { stdio: "inherit" }).status ?? 1
  );
}

export function killServer(s: Settings): void {
  spawnSync(bin("tmux"), tmuxArgs(s, ["kill-server"]), { stdio: "ignore" });
}
