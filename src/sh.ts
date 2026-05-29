import { spawnSync, type SpawnSyncOptions } from "node:child_process";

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
