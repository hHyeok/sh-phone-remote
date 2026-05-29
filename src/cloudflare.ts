import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { bin, which } from "./sh.js";
import { STATE_DIR, ensureStateDir } from "./config.js";

const PID_FILE = path.join(STATE_DIR, "cloudflared.pid");
const LOG_FILE = path.join(STATE_DIR, "cloudflared.log");
const URL_FILE = path.join(STATE_DIR, "tunnel-url.txt");
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;

export function cloudflaredAvailable(): boolean {
  return which("cloudflared") !== null;
}

export function tunnelPid(): number | null {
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

/** Start a Cloudflare quick tunnel to the local ttyd port (detached). */
export function startTunnel(port: number): number {
  ensureStateDir();
  fs.writeFileSync(LOG_FILE, ""); // fresh log so we parse THIS run's URL
  if (fs.existsSync(URL_FILE)) fs.unlinkSync(URL_FILE);

  const out = fs.openSync(LOG_FILE, "a");
  const child = spawn(
    bin("cloudflared"),
    ["tunnel", "--url", `http://127.0.0.1:${port}`],
    { detached: true, stdio: ["ignore", out, out] },
  );
  child.unref();
  if (!child.pid) throw new Error("failed to spawn cloudflared");
  fs.writeFileSync(PID_FILE, String(child.pid));
  return child.pid;
}

/** The public tunnel URL, read from cache or parsed from the log. */
export function readTunnelUrl(): string | null {
  if (fs.existsSync(URL_FILE)) {
    const cached = fs.readFileSync(URL_FILE, "utf8").trim();
    if (cached) return cached;
  }
  if (!fs.existsSync(LOG_FILE)) return null;
  const match = fs.readFileSync(LOG_FILE, "utf8").match(URL_RE);
  if (match) {
    fs.writeFileSync(URL_FILE, match[0]);
    return match[0];
  }
  return null;
}

export async function waitForTunnelUrl(timeoutMs = 20000): Promise<string | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const url = readTunnelUrl();
    if (url) return url;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

export function stopTunnel(): boolean {
  const pid = tunnelPid();
  if (pid) {
    try {
      process.kill(pid);
    } catch {
      /* already gone */
    }
  }
  if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE);
  if (fs.existsSync(URL_FILE)) fs.unlinkSync(URL_FILE);
  return pid !== null;
}
