import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { STATE_DIR, ensureStateDir, type Settings } from "./config.js";
import type { Secrets } from "./secrets.js";
import { phonePage } from "./phone-page.js";
import { bin } from "./sh.js";

const PID_FILE = path.join(STATE_DIR, "proxy.pid");
const LOG_FILE = path.join(STATE_DIR, "proxy.log");
const COOKIE = "spr";

/** ttyd runs here (loopback, no auth); the proxy is the public face. */
export function internalPort(settings: Settings): number {
  return settings.port + 1;
}

function sessionToken(pass: string): string {
  return crypto.createHash("sha256").update(`spr:${pass}`).digest("hex");
}

function isAuthed(req: http.IncomingMessage, token: string): boolean {
  const cookie = req.headers.cookie || "";
  return cookie.split(/;\s*/).some((p) => p === `${COOKIE}=${token}`);
}

const ALLOWED_KEYS = new Set([
  "Escape", "Tab", "Enter", "Up", "Down", "Left", "Right", "BSpace",
  "PageUp", "PageDown", "Home", "End", "C-c", "C-d", "C-z", "C-l", "C-u",
]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Inject input into the pane the phone is looking at (or main's). */
async function injectInput(settings: Settings, body: {
  text?: string; enter?: boolean; key?: string; window?: string; scroll?: string;
}): Promise<boolean> {
  const tmux = (...args: string[]) =>
    spawnSync(bin("tmux"), ["-L", settings.socket, ...args], { stdio: "ignore" }).status === 0;
  const target = tmux("has-session", "-t", "phone") ? "phone" : settings.session;

  if (body.window === "next") return tmux("next-window", "-t", target);
  if (body.window === "prev") return tmux("previous-window", "-t", target);
  // Scrollback: tmux copy-mode. -e leaves copy-mode again once scrolled back
  // to the bottom, so "down" past the end returns to the live view.
  if (body.scroll === "up") {
    tmux("copy-mode", "-e", "-t", target);
    return tmux("send-keys", "-X", "-t", target, "halfpage-up");
  }
  if (body.scroll === "down") {
    tmux("send-keys", "-X", "-t", target, "halfpage-down"); // no-op if not in copy-mode
    return true;
  }
  if (body.scroll === "bottom") {
    tmux("send-keys", "-X", "-t", target, "cancel");
    return true;
  }
  if (body.key !== undefined) {
    return ALLOWED_KEYS.has(body.key) && tmux("send-keys", "-t", target, body.key);
  }
  let ok = true;
  if (body.text) ok = tmux("send-keys", "-t", target, "-l", "--", body.text);
  // A short gap so text and Enter don't land in one read: TUIs (Claude Code
  // included) treat a chunk containing a newline as a paste, not a submit.
  if (ok && body.text && body.enter) await sleep(80);
  if (ok && body.enter) ok = tmux("send-keys", "-t", target, "Enter");
  return ok;
}

function loginPage(error = false): string {
  return `<!doctype html><html><head><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1">
<title>sh-phone-remote</title><style>
body{font-family:-apple-system,system-ui,sans-serif;background:#1e1e1e;color:#eee;
display:flex;height:100vh;margin:0;align-items:center;justify-content:center}
form{display:flex;flex-direction:column;gap:12px;width:min(300px,80vw)}
h3{margin:0 0 4px;text-align:center}
input{padding:14px;font-size:16px;border-radius:10px;border:1px solid #444;background:#2a2a2a;color:#eee}
button{padding:14px;font-size:16px;border-radius:10px;border:0;background:#3b82f6;color:#fff;font-weight:600}
.e{color:#f87171;font-size:14px;text-align:center}
</style></head><body><form method=POST action="/__login">
<h3>sh-phone-remote</h3>
${error ? '<div class="e">Wrong password</div>' : ""}
<input type=password name=p placeholder="Password" autofocus autocomplete="current-password">
<button>Enter</button></form></body></html>`;
}

/** Run the auth proxy in the foreground (invoked via the hidden __proxy cmd). */
export function runProxy(settings: Settings, secrets: Secrets): void {
  const token = sessionToken(secrets.pass);
  const internal = internalPort(settings);
  const secure = settings.mode !== "lan";

  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/__login") {
      let body = "";
      req.on("data", (d) => {
        body += d;
        if (body.length > 4096) req.destroy();
      });
      req.on("end", () => {
        const ok = new URLSearchParams(body).get("p") === secrets.pass;
        if (ok) {
          res.writeHead(302, {
            "Set-Cookie": `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${secure ? "; Secure" : ""}`,
            Location: "/",
          });
          res.end();
        } else {
          res.writeHead(401, { "Content-Type": "text/html" });
          res.end(loginPage(true));
        }
      });
      return;
    }

    if (!isAuthed(req, token)) {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(loginPage());
      return;
    }

    // The phone shell page. ttyd itself is loaded in its iframe via "/?term=1".
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(phonePage(settings.fontSize));
      return;
    }

    if (req.method === "POST" && req.url === "/__type") {
      if (req.headers["x-spr"] !== "1") {
        res.writeHead(403);
        res.end();
        return;
      }
      let body = "";
      req.on("data", (d) => {
        body += d;
        if (body.length > 65536) req.destroy();
      });
      req.on("end", async () => {
        let ok = false;
        try {
          ok = await injectInput(settings, JSON.parse(body));
        } catch {
          /* bad json */
        }
        res.writeHead(ok ? 204 : 400);
        res.end();
      });
      return;
    }

    const proxyReq = http.request(
      {
        host: "127.0.0.1",
        port: internal,
        method: req.method,
        path: req.url,
        headers: req.headers,
      },
      (pRes) => {
        res.writeHead(pRes.statusCode || 502, pRes.headers);
        pRes.pipe(res);
      },
    );
    proxyReq.on("error", () => {
      res.writeHead(502);
      res.end("bad gateway");
    });
    req.pipe(proxyReq);
  });

  // WebSocket upgrades: browsers send cookies here reliably (unlike Basic auth).
  server.on("upgrade", (req, socket, head) => {
    if (!isAuthed(req, token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const upstream = net.connect(internal, "127.0.0.1", () => {
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        raw += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      }
      raw += "\r\n";
      upstream.write(raw);
      if (head && head.length) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });

  const host = settings.mode === "lan" ? "0.0.0.0" : "127.0.0.1";
  server.listen(settings.port, host);
}

export function proxyPid(): number | null {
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

export function startProxy(cliPath: string): number {
  ensureStateDir();
  const out = fs.openSync(LOG_FILE, "a");
  const child = spawn(process.execPath, [cliPath, "__proxy"], {
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  if (!child.pid) throw new Error("failed to spawn proxy");
  fs.writeFileSync(PID_FILE, String(child.pid));
  return child.pid;
}

export function stopProxy(): boolean {
  const pid = proxyPid();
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
