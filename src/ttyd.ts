import { spawn } from "node:child_process";
import fs from "node:fs";
import { bin } from "./sh.js";
import { LOG_FILE, PID_FILE, ensureStateDir, type Settings } from "./config.js";
import { internalPort } from "./proxy.js";

/** Returns the running ttyd pid, or null if not running. */
export function ttydPid(): number | null {
  if (!fs.existsSync(PID_FILE)) return null;
  const pid = Number(fs.readFileSync(PID_FILE, "utf8").trim());
  if (!pid) return null;
  try {
    process.kill(pid, 0);
    return pid;
  } catch {
    return null;
  }
}

export interface StartTtydOptions {
  settings: Settings;
  /** Absolute path to this CLI's entry (dist/cli.js) for the attach command. */
  cliPath: string;
}

/**
 * Start ttyd detached on an internal loopback port with no auth — the proxy
 * fronts it and handles login. (ttyd's own Basic auth breaks WebSocket auth on
 * mobile browsers, which don't send the auth header on the WS handshake.)
 */
export function startTtyd({ settings, cliPath }: StartTtydOptions): number {
  ensureStateDir();
  const args = [
    "--port", String(internalPort(settings)),
    "--interface", "lo0",
    "--writable",
    "--terminal-type", "xterm-256color",
    "-t", `fontSize=${settings.fontSize}`,
    "-t", "titleFixed=Claude Code",
  ];
  // The command ttyd runs per connection: this CLI's hidden attach handler.
  args.push(process.execPath, cliPath, "__attach");

  const out = fs.openSync(LOG_FILE, "a");
  const child = spawn(bin("ttyd"), args, {
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  if (!child.pid) throw new Error("failed to spawn ttyd");
  fs.writeFileSync(PID_FILE, String(child.pid));
  return child.pid;
}

export function stopTtyd(): boolean {
  const pid = ttydPid();
  if (pid) {
    try {
      process.kill(pid);
    } catch {
      /* already gone */
    }
  }
  if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  return pid !== null;
}
