import { spawnSync } from "node:child_process";
import { bin, capture, cleanEnv } from "./sh.js";
import { TMUX_CONF, writeTmuxConf, type Settings } from "./config.js";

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
  index: string;
  name: string;
  active: boolean;
}

export function listWindows(s: Settings): WindowInfo[] {
  const r = capture(
    bin("tmux"),
    tmuxArgs(s, ["list-windows", "-t", s.session, "-F", "#{window_index}\t#{window_name}\t#{window_active}"]),
  );
  if (r.code !== 0 || !r.out) return [];
  return r.out.split("\n").map((line) => {
    const [index, name, active] = line.split("\t");
    return { index, name, active: active === "1" };
  });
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
  const args = hasSession(s, "phone")
    ? ["attach", "-t", "phone"]
    : ["new-session", "-s", "phone", "-t", s.session];
  return (
    spawnSync(bin("tmux"), tmuxArgs(s, args), { stdio: "inherit" }).status ?? 1
  );
}

export function killServer(s: Settings): void {
  spawnSync(bin("tmux"), tmuxArgs(s, ["kill-server"]), { stdio: "ignore" });
}
