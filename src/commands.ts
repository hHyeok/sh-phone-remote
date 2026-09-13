import { log } from "./log.js";
import { bashCapture, findClaude, run, which } from "./sh.js";
import { ensureStateDir, writeTmuxConf, type Settings } from "./config.js";
import { ensureSecrets, type Secrets } from "./secrets.js";
import {
  ensureCloudflared,
  ensureCoreTools,
  hasBrew,
  installBrew,
} from "./deps.js";
import { startTtyd, stopTtyd, ttydPid } from "./ttyd.js";
import {
  internalPort,
  proxyPid,
  runProxy,
  startProxy,
  stopProxy,
} from "./proxy.js";
import {
  attachMain,
  attachPhone,
  attachToWindow,
  ensureSession,
  hasSession,
  killServer,
  listWindows,
  newWindow,
  rememberWindow,
  setStatusUrl,
} from "./tmux.js";
import {
  cloudflaredAvailable,
  readTunnelUrl,
  startTunnel,
  stopTunnel,
  tunnelPid,
  waitForTunnelUrl,
} from "./cloudflare.js";

function localIp(): string {
  const r = bashCapture(
    "ipconfig getifaddr en0 || ipconfig getifaddr en1 || true",
  );
  return r.out || "<this-computer-ip>";
}

function printAccess(s: Settings): void {
  log.plain();
  if (s.mode === "tunnel") {
    const url = readTunnelUrl();
    if (url) {
      log.bold("Open this on your phone (anywhere — it's a public URL):");
      log.plain(`   ${url}`);
    } else {
      log.warn("Tunnel URL not ready yet. Check:  spremote status");
    }
  } else {
    log.bold("Open this on your phone (same Wi-Fi):");
    log.plain(`   http://${localIp()}:${s.port}`);
  }
}

export function cmdInstall(s: Settings): void {
  ensureStateDir();
  if (!hasBrew()) installBrew();
  ensureCoreTools();

  if (s.mode === "tunnel") ensureCloudflared();

  writeTmuxConf();
  const secrets = ensureSecrets();
  log.ok(`Web-terminal login ready (user: ${secrets.user})`);
  log.plain();
  log.ok("Install complete.  Next:  spremote start   (or spremote up)");
}

export interface RunningInfo {
  secrets: Secrets;
  /** Phone URL (tunnel URL, or the LAN address). Null if the tunnel isn't ready. */
  url: string | null;
}

/**
 * Make sure everything is up: tmux session, ttyd, auth proxy, tunnel.
 * Idempotent — anything already running is left alone, so it's safe to call
 * from every terminal / every Claude Code session start.
 */
export async function ensureRunning(
  s: Settings,
  cliPath: string,
  opts: { quiet?: boolean; tunnelTimeoutMs?: number } = {},
): Promise<RunningInfo | null> {
  const say = opts.quiet ? () => {} : log.ok;

  if (!which("tmux") || !which("ttyd")) {
    log.err("tmux/ttyd not found. Run:  spremote install");
    process.exitCode = 1;
    return null;
  }

  ensureSession(s);
  say(`tmux session '${s.session}' ready (socket: ${s.socket})`);

  const secrets = ensureSecrets();

  const existingTtyd = ttydPid();
  if (existingTtyd) {
    say(`ttyd already running (pid ${existingTtyd})`);
  } else {
    const pid = startTtyd({ settings: s, cliPath });
    say(`ttyd started (pid ${pid}) on internal port ${internalPort(s)}`);
  }

  const existingProxy = proxyPid();
  if (existingProxy) {
    say(`auth proxy already running (pid ${existingProxy})`);
  } else {
    const pid = startProxy(cliPath);
    say(`auth proxy started (pid ${pid}) on port ${s.port} [mode: ${s.mode}]`);
  }

  let url: string | null = `http://${localIp()}:${s.port}`;
  if (s.mode === "tunnel") {
    if (!cloudflaredAvailable()) {
      log.err("cloudflared not found. Run 'spremote install' or use --lan.");
      process.exitCode = 1;
      return null;
    }
    if (!tunnelPid()) {
      startTunnel(s.port);
      if (!opts.quiet) log.step("Opening Cloudflare tunnel…");
      url = await waitForTunnelUrl(opts.tunnelTimeoutMs);
    } else {
      url = readTunnelUrl();
    }
  }

  setStatusUrl(s, url);
  return { secrets, url };
}

export async function cmdStart(s: Settings, cliPath: string): Promise<void> {
  const info = await ensureRunning(s, cliPath);
  if (!info) return;

  printAccess(s);
  log.plain();
  log.bold(`Login password:  ${info.secrets.pass}`);
  if (s.mode === "tunnel") {
    log.dim("Public URL — the password is the gate. The URL changes on restart.");
  }
  log.dim("In your terminal, attach with:  spremote attach");
  log.dim("Open a new Claude Code window:  spremote new [dir]");
}

/**
 * Quiet, idempotent start for hooks: prints just the phone URL (and login)
 * on one line. Meant for Claude Code's SessionStart hook, whose stdout lands
 * in the session context.
 */
export async function cmdEnsure(s: Settings, cliPath: string): Promise<void> {
  const info = await ensureRunning(s, cliPath, { quiet: true });
  if (!info) return;
  if (info.url) {
    log.plain(
      `sh-phone-remote: phone URL ${info.url}  (login ${info.secrets.user} / ${info.secrets.pass})`,
    );
  } else {
    log.plain("sh-phone-remote: tunnel starting — URL not ready yet, run 'spremote status'.");
  }
}

/** Restart ttyd + proxy (picks up new settings/code); tmux and tunnel stay. */
export function cmdReload(s: Settings, cliPath: string): void {
  stopTtyd();
  stopProxy();
  const t = startTtyd({ settings: s, cliPath });
  const p = startProxy(cliPath);
  log.ok(`restarted ttyd (pid ${t}) and proxy (pid ${p}); tunnel URL unchanged`);
}

export function cmdStop(s: Settings): void {
  if (stopTtyd()) log.ok("Stopped ttyd.");
  else log.dim("ttyd was not running.");

  if (stopProxy()) log.ok("Stopped auth proxy.");

  if (s.mode === "tunnel" && stopTunnel()) log.ok("Closed Cloudflare tunnel.");

  log.plain();
  log.dim(`tmux session '${s.session}' still running — your sessions persist.`);
  log.dim("Kill it too with:  spremote kill");
}

export function cmdStatus(s: Settings): void {
  log.bold("services");
  const pp = proxyPid();
  log.plain(
    pp
      ? `  proxy: running (pid ${pp}) on port ${s.port} [mode: ${s.mode}]`
      : "  proxy: not running",
  );
  const tp = ttydPid();
  log.plain(
    tp
      ? `  ttyd:  running (pid ${tp}) on internal port ${internalPort(s)}`
      : "  ttyd:  not running",
  );

  log.plain();
  log.bold(`tmux windows (${s.session})`);
  if (!hasSession(s, s.session)) {
    log.plain("  (no session yet — run 'spremote start')");
  } else {
    for (const w of listWindows(s)) {
      log.plain(`  ${w.active ? "*" : " "} ${w.index}: ${w.name}`);
    }
  }

  log.plain();
  log.bold("phone access");
  if (s.mode === "tunnel") {
    const url = readTunnelUrl();
    log.plain(
      tunnelPid() ? `  ${url ?? "(URL not ready yet)"}` : "  tunnel not running",
    );
  } else {
    log.plain(`  http://${localIp()}:${s.port}`);
  }
}

export function cmdAttach(s: Settings): void {
  process.exit(attachMain(s));
}

export function cmdNew(s: Settings, dir: string, name?: string): void {
  const abs = bashCapture(`cd ${JSON.stringify(dir)} && pwd`).out || dir;
  const windowName = name || abs.split("/").filter(Boolean).pop() || "claude";
  const wid = newWindow(s, abs, windowName, claudeCommand([]));
  if (wid) rememberWindow(wid);
  log.ok(`Opened Claude Code window '${windowName}' in ${abs}`);
  log.dim("It shows up on your phone and in 'spremote attach' automatically.");
}

function shQuote(a: string): string {
  return `'${a.replace(/'/g, `'\\''`)}'`;
}

/** Shell line a window runs: claude (absolute path), then drop to a shell. */
function claudeCommand(args: string[]): string {
  const claude = findClaude();
  if (!claude) {
    log.err("claude not found. Install Claude Code first.");
    process.exit(1);
  }
  return [claude, ...args].map(shQuote).join(" ") + "; exec $SHELL";
}

/**
 * `spremote claude [claude args…]` — run Claude Code in the current directory
 * *inside* the phone-visible session: ensure everything is up, open a window
 * here, and attach this terminal to it. Inside tmux already, just run claude.
 */
export async function cmdClaude(s: Settings, cliPath: string, args: string[]): Promise<void> {
  const cwd = process.cwd();

  if (process.env.TMUX) {
    // Already in a tmux window (ours or not): don't nest, run in place.
    const claude = findClaude();
    if (!claude) {
      log.err("claude not found. Install Claude Code first.");
      process.exitCode = 1;
      return;
    }
    process.exit(run(claude, args, { cwd }));
  }

  const info = await ensureRunning(s, cliPath, { quiet: true });
  if (!info) return;
  if (info.url) {
    log.dim(`phone: ${info.url}   login: ${info.secrets.user} / ${info.secrets.pass}`);
  } else {
    log.dim("phone: tunnel still starting — check 'spremote status'");
  }

  const name = cwd.split("/").filter(Boolean).pop() || "claude";
  const wid = newWindow(s, cwd, name, claudeCommand(args));
  if (!wid) {
    log.err("failed to open a tmux window");
    process.exitCode = 1;
    return;
  }
  rememberWindow(wid);
  const code = attachToWindow(s, wid);
  if (info.url) log.dim(`phone: ${info.url}   login: ${info.secrets.user} / ${info.secrets.pass}`);
  process.exit(code);
}

export async function cmdUp(s: Settings, cliPath: string): Promise<void> {
  cmdInstall(s);
  log.plain();
  await cmdStart(s, cliPath);
}

export function cmdKill(s: Settings): void {
  stopTtyd();
  stopProxy();
  stopTunnel();
  killServer(s);
  log.ok("Killed tmux server and stopped everything.");
}

export function cmdDoctor(s: Settings): void {
  const report = (label: string, ok: boolean, detail = "") =>
    log.plain(`  ${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);

  log.bold("dependencies");
  report("brew", hasBrew(), which("brew") ?? "");
  report("tmux", !!which("tmux"), which("tmux") ?? "missing");
  report("ttyd", !!which("ttyd"), which("ttyd") ?? "missing");
  report("cloudflared", cloudflaredAvailable(), which("cloudflared") ?? "missing");

  log.plain();
  log.bold("settings");
  log.plain(`  port=${s.port} mode=${s.mode} socket=${s.socket} session=${s.session}`);
  log.plain(`  workDir=${s.workDir}`);
}

/** Hidden handler ttyd invokes per connection. */
export function cmdAttachPhone(s: Settings): void {
  process.exit(attachPhone(s));
}

/** Hidden: run the auth proxy in the foreground (spawned detached by start). */
export function cmdProxy(s: Settings): void {
  runProxy(s, ensureSecrets());
}
