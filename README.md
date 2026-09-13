# sh-phone-remote

Control your terminal — and your **Claude Code** sessions — from your phone's
browser. Works with any terminal (Warp, iTerm, Terminal.app…), not just one.

Your sessions run inside a dedicated `tmux` session. `ttyd` serves it as a web
terminal (on a private loopback port), a small **auth proxy** puts a password
login in front, and an **exposure backend** makes it reachable from your phone.
Your computer and your phone attach to the **same** session, so what you see on
your desktop is what you control on the phone.

The exposure backend is pluggable — pick whichever fits:

- **`tunnel`** (default) — a public HTTPS URL via Cloudflare. Works from
  anywhere (WAN), no router/port-forward, no account needed.
- **`lan`** — plain local-network access; same Wi-Fi only.

```
   your terminal ──attach──┐
                           ├── tmux session "main" ──► Claude Code windows
   phone ──proxy──►ttyd────┘        (dedicated socket, won't touch your tmux)
            ▲ (password login, cookie)
        tunnel | lan   (exposure backend)
```

The proxy uses a **cookie login** rather than HTTP Basic auth on purpose:
mobile browsers don't send Basic-auth credentials on the WebSocket handshake,
so ttyd's own auth fails on phones behind a tunnel. Cookies are sent on
same-origin WebSocket upgrades, so the login works everywhere.

## Install

```bash
pnpm add -g sh-phone-remote
spremote up          # install deps + start, in one shot
```

`spremote up` installs what's missing (tmux, ttyd, and the backend for your
mode via Homebrew), generates a random login password, starts the web
terminal, and prints the phone URL. In the default **tunnel** mode it prints a
public `https://….trycloudflare.com` URL — open it on your phone (from
anywhere); you'll get a password login page. Enter the password shown by
`spremote start`.

On the same Wi-Fi and don't want a public URL? `spremote up --lan` serves at
`http://<computer-ip>:<port>` instead.

## Commands

| Command | What it does |
|---|---|
| `spremote up` | Install (if needed) + start — the one-shot |
| `spremote start` | Start the web terminal, print the phone URL + login |
| `spremote stop` | Stop the web terminal (tmux keeps running) |
| `spremote status` | Show what's running, windows, and the phone URL |
| `spremote attach` | **In your terminal:** attach to the shared session |
| `spremote new [dir] [name]` | Open a new Claude Code window in `dir` |
| `spremote claude [args…]` | Run Claude Code **here**, inside the shared session (see below) |
| `spremote ensure` | Quiet, idempotent `start`; prints only the phone URL — for hooks |
| `spremote reload` | Restart ttyd + proxy with current settings; tmux and tunnel URL stay |
| `spremote doctor` | Check dependencies and settings |
| `spremote kill` | Stop everything and kill the tmux server |

Inside the session, normal tmux keys work: `Ctrl-b c` (new window),
`Ctrl-b n/p` (switch), `Ctrl-b " / %` (split). Mouse/touch is on, so the phone
can tap windows/panes and scroll.

## Every Claude session in the tunnel, automatically

Only what runs *inside* the shared tmux session is visible on the phone. Two
pieces make that the default, with one tunnel shared by every session:

**1. `spremote claude` + a shell wrapper.** `spremote claude [args…]` makes
sure everything is running, opens a window in the current directory running
`claude` with your args, and attaches your terminal to *that* window. Each
terminal gets its own grouped tmux session (own current window, cleaned up
when the terminal detaches), so several terminals and the phone can each look
at a different window. Route the plain `claude` command through it in
`~/.zshrc`:

```zsh
claude() {
  if [[ -n "$TMUX" || -n "$SPR_NO_TMUX" ]] || ! command -v spremote >/dev/null 2>&1; then
    command claude "$@"        # already in tmux, opted out, or spremote missing
  else
    spremote claude "$@"
  fi
}
```

`SPR_NO_TMUX=1 claude` runs it outside tmux when you want your terminal's
native features (e.g. Warp blocks) instead.

**2. A Claude Code `SessionStart` hook.** Sessions started some other way
(an IDE, `spremote attach` + `claude`) still get the tunnel: `spremote ensure`
is idempotent and fast when things are already up (~70 ms), and its one-line
output (URL + login) lands in the session context. In
`~/.claude/settings.json`:

```json
{
  "hooks": {
    "SessionStart": [{
      "matcher": "startup|resume|clear",
      "hooks": [{
        "type": "command",
        "command": "SPR=\"$(command -v spremote 2>/dev/null || echo \"$HOME/Library/pnpm/spremote\")\"; [ -x \"$SPR\" ] && \"$SPR\" ensure || true",
        "timeout": 30
      }]
    }]
  }
}
```

The tmux server is started with Claude's `CLAUDE*` environment variables
scrubbed, so a server brought up by the hook doesn't leak them into the
Claude sessions that later run in its windows.

## Options

Flags on `up` / `start` / `install`:

- `-p, --port <port>` — web terminal port (default 7681)
- `-m, --mode <mode>` — `tunnel` (default) | `lan`
- `--lan` — shortcut for `--mode lan`
- `--work-dir <dir>` — directory new windows open in
- `--font-size <px>` — terminal font size on the phone (default 16; `spremote reload` to apply)

Environment overrides: `SPR_PORT`, `SPR_MODE` (`tunnel`|`lan`), `SPR_WORK_DIR`,
`SPR_FONT_SIZE`.
A persisted `config.json` lives in `~/.config/sh-phone-remote/`.

## The phone page

`/` serves the terminal in an iframe with a native input bar under it:

- **Text box + Send / Type.** xterm.js (ttyd's client) doesn't handle mobile
  IME composition — Korean/Japanese/Chinese arrive as broken-up jamo/kana.
  The box is a plain `<textarea>`, which composes fine; the proxy injects
  what you typed with `tmux send-keys -l` into the pane the phone is viewing.
  *Send* adds Enter, *Type* doesn't.
- **Touch-drag scrolling.** xterm.js ignores touch in tmux's alternate
  screen, so the page listens for drags inside the (same-origin) iframe and
  feeds them to xterm.js as wheel events — the same path a desktop mouse
  wheel takes, which tmux turns into copy-mode scrolling. Taps pass through.
- **Key row.** ▲/▼ Scroll and Live (copy-mode by button), Esc, Tab, arrows,
  Ctrl-C, Backspace, and
  ◀ win / win ▶ to switch tmux windows (= Claude sessions). You can also tap
  a window name in the tmux status bar.
- The phone lands on the window most recently opened by `spremote claude` /
  `spremote new`.

On the desktop, the tmux status bar (right side) shows the current phone URL.

## Security

A web terminal is full shell access to your machine, so the exposure backend
matters:

- **`tunnel`** (default) gives a **public** HTTPS URL. ttyd binds to a private
  loopback port and the auth proxy + Cloudflare front it, so there's no open
  router port — but the URL is on the public internet, gated by the password
  login. The quick-tunnel URL is random and changes each run, but treat the
  password as the real lock. For sensitive use, put a **named tunnel +
  Cloudflare Access** (email/OTP login) in front — ask and we can wire that up.
- **`lan`** serves at `http://<computer-ip>:<port>`; anyone on your Wi-Fi can
  reach the login page — trusted networks only.
- The password lives in `~/.config/sh-phone-remote/secrets.json` (chmod 600).
  Delete it and restart to rotate.

## Local development

```bash
git clone … && cd sh-phone-remote
pnpm install
pnpm build
pnpm link --global     # makes `spremote` available from your build
```

## Notes

- Uses a dedicated tmux socket, so it won't interfere with any tmux you run.
- Inside a tmux session, some terminal-native features (e.g. Warp blocks) are
  limited because tmux owns screen rendering — that's the tradeoff for making
  the session attachable from your phone.
- `stop` leaves tmux running so sessions survive. `kill` tears it all down.
