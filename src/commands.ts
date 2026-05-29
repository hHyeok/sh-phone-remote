import { log } from "./log.js";
import { bashCapture, which } from "./sh.js";
import { ensureStateDir, writeTmuxConf, type Settings } from "./config.js";
import { ensureSecrets } from "./secrets.js";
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
  ensureSession,
  hasSession,
  killServer,
  listWindows,
  newWindow,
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

export async function cmdStart(s: Settings, cliPath: string): Promise<void> {
  if (!which("tmux") || !which("ttyd")) {
    log.err("tmux/ttyd not found. Run:  spremote install");
    process.exitCode = 1;
    return;
  }

  ensureSession(s);
  log.ok(`tmux session '${s.session}' ready (socket: ${s.socket})`);

  const secrets = ensureSecrets();

  const existingTtyd = ttydPid();
  if (existingTtyd) {
    log.ok(`ttyd already running (pid ${existingTtyd})`);
  } else {
    const pid = startTtyd({ settings: s, cliPath });
    log.ok(`ttyd started (pid ${pid}) on internal port ${internalPort(s)}`);
  }

  const existingProxy = proxyPid();
  if (existingProxy) {
    log.ok(`auth proxy already running (pid ${existingProxy})`);
  } else {
    const pid = startProxy(cliPath);
    log.ok(`auth proxy started (pid ${pid}) on port ${s.port} [mode: ${s.mode}]`);
  }

  if (s.mode === "tunnel") {
    if (!cloudflaredAvailable()) {
      log.err("cloudflared not found. Run 'spremote install' or use --lan.");
      process.exitCode = 1;
      return;
    }
    if (!tunnelPid()) {
      startTunnel(s.port);
      log.step("Opening Cloudflare tunnel…");
      await waitForTunnelUrl();
    }
  }

  printAccess(s);
  log.plain();
  log.bold(`Login password:  ${secrets.pass}`);
  if (s.mode === "tunnel") {
    log.dim("Public URL — the password is the gate. The URL changes on restart.");
  }
  log.dim("In your terminal, attach with:  spremote attach");
  log.dim("Open a new Claude Code window:  spremote new [dir]");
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
  newWindow(s, abs, windowName, "claude; exec $SHELL");
  log.ok(`Opened Claude Code window '${windowName}' in ${abs}`);
  log.dim("It shows up on your phone and in 'spremote attach' automatically.");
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
