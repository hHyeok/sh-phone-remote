import { which, bash } from "./sh.js";
import { log } from "./log.js";

export function hasBrew(): boolean {
  return which("brew") !== null;
}

export function installBrew(): void {
  log.step("Installing Homebrew");
  bash(
    '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
  );
}

/** Install tmux + ttyd via Homebrew if missing. */
export function ensureCoreTools(): void {
  if (!which("tmux")) {
    log.step("Installing tmux");
    bash("brew install tmux");
  } else {
    log.ok("tmux present");
  }
  if (!which("ttyd")) {
    log.step("Installing ttyd");
    bash("brew install ttyd");
  } else {
    log.ok("ttyd present");
  }
}

export function ensureCloudflared(): void {
  if (which("cloudflared")) {
    log.ok("cloudflared present");
    return;
  }
  log.step("Installing cloudflared");
  bash("brew install cloudflared");
}
