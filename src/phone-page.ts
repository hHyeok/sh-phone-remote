/**
 * The page the phone gets at "/": the ttyd terminal in an iframe plus a
 * native input bar underneath.
 *
 * Why: xterm.js (ttyd's client) doesn't handle mobile IME composition for
 * Korean/Japanese/Chinese — each keystroke arrives as a bare jamo. A plain
 * <textarea> composes fine, so text is typed there and injected into the
 * pane with `tmux send-keys -l`. The key row covers what a phone keyboard
 * lacks (Esc, Tab, arrows, Ctrl-C) and tmux window switching.
 */
export function phonePage(): string {
  return `<!doctype html><html><head><meta charset=utf-8>
<meta name=viewport content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<title>sh-phone-remote</title><style>
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#000;color:#eee;font-family:-apple-system,system-ui,sans-serif;overflow:hidden}
body{display:flex;flex-direction:column;height:100dvh}
iframe{flex:1;border:0;width:100%;min-height:0;background:#000}
.bar{flex:none;background:#151515;border-top:1px solid #2a2a2a;padding:6px 8px calc(6px + env(safe-area-inset-bottom))}
.keys{display:flex;gap:6px;overflow-x:auto;padding-bottom:6px;-webkit-overflow-scrolling:touch;scrollbar-width:none}
.keys::-webkit-scrollbar{display:none}
.keys button{flex:none;padding:8px 12px;font-size:13px;border-radius:8px;border:1px solid #333;background:#222;color:#ddd}
.keys button:active{background:#3b82f6}
.row{display:flex;gap:6px;align-items:flex-end}
textarea{flex:1;resize:none;font-size:16px;line-height:1.3;padding:10px 12px;border-radius:10px;border:1px solid #333;background:#1e1e1e;color:#eee;max-height:6em;font-family:inherit}
.row button{flex:none;padding:10px 14px;font-size:15px;border-radius:10px;border:0;color:#fff;font-weight:600}
#send{background:#3b82f6}
#type{background:#333}
</style></head><body>
<iframe id=t src="/?term=1" allow="clipboard-read; clipboard-write"></iframe>
<div class=bar>
<div class=keys>
<button data-s="up">▲ Scroll</button>
<button data-s="down">▼ Scroll</button>
<button data-s="bottom">⤓ Live</button>
<button data-k="Escape">Esc</button>
<button data-k="Tab">Tab</button>
<button data-k="Up">↑</button>
<button data-k="Down">↓</button>
<button data-k="Left">←</button>
<button data-k="Right">→</button>
<button data-k="C-c">Ctrl-C</button>
<button data-k="BSpace">⌫</button>
<button data-w="prev">◀ win</button>
<button data-w="next">win ▶</button>
</div>
<div class=row>
<textarea id=in rows=1 placeholder="Type here (IME-safe), then Send" autocapitalize=off autocorrect=off spellcheck=false></textarea>
<button id=type title="type without Enter">Type</button>
<button id=send>Send ↵</button>
</div></div>
<script>
const ta=document.getElementById('in');
const post=b=>fetch('/__type',{method:'POST',headers:{'Content-Type':'application/json','X-SPR':'1'},body:JSON.stringify(b)}).catch(()=>{});
const sendText=enter=>{const text=ta.value;if(!text&&!enter)return;post({text,enter});ta.value='';ta.style.height='auto';ta.focus();};
document.getElementById('send').onclick=()=>sendText(true);
document.getElementById('type').onclick=()=>sendText(false);
ta.addEventListener('input',()=>{ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,96)+'px';});
for(const b of document.querySelectorAll('.keys button')){
  b.addEventListener('click',e=>{e.preventDefault();const d=b.dataset;post(d.k?{key:d.k}:d.s?{scroll:d.s}:{window:d.w});});
  b.addEventListener('mousedown',e=>e.preventDefault());
}
</script></body></html>`;
}
