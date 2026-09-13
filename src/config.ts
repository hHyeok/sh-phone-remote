import os from "node:os";
import path from "node:path";
import fs from "node:fs";

export type Mode = "tunnel" | "lan";

export interface Settings {
  /** Web-terminal port. */
  port: number;
  /**
   * tunnel = Cloudflare public HTTPS URL (WAN, no router setup),
   * lan    = local network only.
   */
  mode: Mode;
  /** Dedicated tmux socket so we never touch your normal tmux. */
  socket: string;
  /** Shared session that both your phone and your terminal attach to. */
  session: string;
  /** Working directory new Claude Code windows open in. */
  workDir: string;
  /** Terminal font size on the phone (px). */
  fontSize: number;
}

export const STATE_DIR = path.join(
  process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
  "sh-phone-remote",
);
export const SECRETS_FILE = path.join(STATE_DIR, "secrets.json");
export const CONFIG_FILE = path.join(STATE_DIR, "config.json");
export const TMUX_CONF = path.join(STATE_DIR, "tmux.conf");
export const PID_FILE = path.join(STATE_DIR, "ttyd.pid");
export const LOG_FILE = path.join(STATE_DIR, "ttyd.log");
/** Window id of the most recently opened Claude window (phone lands here). */
export const LAST_WINDOW_FILE = path.join(STATE_DIR, "last-window");

export const DEFAULTS: Settings = {
  port: 7681,
  mode: "tunnel",
  socket: "sphoneremote",
  session: "main",
  workDir: os.homedir(),
  fontSize: 16,
};

export function ensureStateDir(): void {
  fs.mkdirSync(STATE_DIR, { recursive: true });
}

function pruneUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined),
  ) as Partial<T>;
}

/** Resolve settings: defaults < config.json < env (SPR_*) < CLI flags. */
export function loadSettings(overrides: Partial<Settings> = {}): Settings {
  let fileCfg: Partial<Settings> = {};
  if (fs.existsSync(CONFIG_FILE)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    } catch {
      /* ignore malformed config */
    }
  }

  const env: Partial<Settings> = {};
  if (process.env.SPR_PORT) env.port = Number(process.env.SPR_PORT);
  if (process.env.SPR_MODE === "tunnel" || process.env.SPR_MODE === "lan") {
    env.mode = process.env.SPR_MODE;
  }
  if (process.env.SPR_WORK_DIR) env.workDir = process.env.SPR_WORK_DIR;
  if (process.env.SPR_FONT_SIZE) env.fontSize = Number(process.env.SPR_FONT_SIZE);

  return {
    ...DEFAULTS,
    ...pruneUndefined(fileCfg),
    ...pruneUndefined(env),
    ...pruneUndefined(overrides),
  };
}

export const TUNNEL_URL_FILE = path.join(STATE_DIR, "tunnel-url.txt");

export const TMUX_CONF_CONTENT = `# Mobile-friendly tmux config (loaded only on the sh-phone-remote socket).
set -g mouse on                 # touch: scroll + tap to switch pane/window
# No window switching from wheel/drag over the status line — far too easy
# to trigger by accident on a phone. Use the win buttons / Ctrl-b n.
unbind -T root WheelUpStatus
unbind -T root WheelDownStatus
setw -g aggressive-resize on    # size per current window, so the phone
                                # doesn't shrink the view on your computer
set -g history-limit 50000
set -g base-index 1
setw -g pane-base-index 1
set -g renumber-windows on
set -sg escape-time 10
set -g default-terminal "tmux-256color"

set -g status-interval 5
set -g status-style "bg=colour236,fg=colour250"
set -g status-left "#[bold] #S "
set -g status-left-length 20
# Desktop clients see the phone URL in the status bar (the phone itself doesn't).
# @spr_url is set by 'spremote start/ensure/claude' once the tunnel URL is known.
set -g status-right "#{?#{==:#{client_session},phone},,#{@spr_url} }%H:%M "
set -g status-right-length 90
set -g window-status-current-style "bg=colour33,fg=white,bold"
set -g window-status-format " #I:#W "
set -g window-status-current-format " #I:#W "
`;

export function writeTmuxConf(): void {
  ensureStateDir();
  fs.writeFileSync(TMUX_CONF, TMUX_CONF_CONTENT);
}
