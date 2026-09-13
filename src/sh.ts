import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { accessSync, constants } from "node:fs";

const cache = new Map<string, string | null>();

/** Resolve a command via a login shell so Homebrew's PATH is included. */
export function which(cmd: string): string | null {
  if (cache.has(cmd)) return cache.get(cmd)!;
  const r = spawnSync("/bin/bash", ["-lc", `command -v ${cmd} 2>/dev/null`], {
    encoding: "utf8",
  });
  const out = (r.stdout || "").trim().split("\n")[0] || null;
  cache.set(cmd, out);
  return out;
}

/** Absolute path to a binary, or the bare name as a fallback. */
export function bin(cmd: string): string {
  return which(cmd) || cmd;
}

/** Run a binary, inheriting stdio unless quiet. Returns exit code. */
export function run(
  cmd: string,
  args: string[],
  opts: SpawnSyncOptions = {},
): number {
  const r = spawnSync(cmd, args, {
    stdio: "inherit",
    ...opts,
  });
  return r.status ?? 1;
}

export interface CaptureResult {
  code: number;
  out: string;
  err: string;
}

export function capture(cmd: string, args: string[]): CaptureResult {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  return {
    code: r.status ?? 1,
    out: (r.stdout || "").trim(),
    err: (r.stderr || "").trim(),
  };
}

/** Run a script in a login bash (PATH includes Homebrew). Inherits stdio. */
export function bash(script: string): number {
  const r = spawnSync("/bin/bash", ["-lc", script], { stdio: "inherit" });
  return r.status ?? 1;
}

export function bashCapture(script: string): CaptureResult {
  const r = spawnSync("/bin/bash", ["-lc", script], { encoding: "utf8" });
  return {
    code: r.status ?? 1,
    out: (r.stdout || "").trim(),
    err: (r.stderr || "").trim(),
  };
}

/**
 * Current env minus Claude Code's session markers, for long-lived daemons
 * (the tmux server) that must not pass them on to new Claude sessions.
 */
export function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith("CLAUDE") || k === "AI_AGENT") continue;
    env[k] = v;
  }
  return env;
}

/**
 * Absolute path to the real `claude` binary. Deliberately avoids shell
 * functions/aliases (the zsh wrapper that routes `claude` through spremote).
 */
export function findClaude(): string | null {
  const home = process.env.HOME || "";
  const candidates = [
    `${home}/.local/bin/claude`,
    `${home}/.claude/local/claude`,
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
  const fromPath = spawnSync("/bin/sh", ["-c", "command -v claude 2>/dev/null"], {
    encoding: "utf8",
    env: process.env,
  });
  const p = (fromPath.stdout || "").trim().split("\n")[0];
  if (p) candidates.unshift(p);
  const viaLogin = which("claude");
  if (viaLogin) candidates.push(viaLogin);
  for (const c of candidates) {
    try {
      accessSync(c, constants.X_OK);
      return c;
    } catch {
      /* next */
    }
  }
  return null;
}
