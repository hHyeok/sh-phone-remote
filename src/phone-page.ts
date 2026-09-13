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
export function phonePage(fontSize: number): string {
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
#type,#undo{background:#333}
#send.err{background:#dc2626}
</style></head><body>
<iframe id=t src="/?term=1" allow="clipboard-read; clipboard-write"></iframe>
<div class=bar>
<div class=keys>
<button data-s="up">▲ Scroll</button>
<button data-s="down">▼ Scroll</button>
<button data-s="bottom">⤓ Live</button>
<button data-k="Enter">Enter</button>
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
<button id=undo title="put the last sent text back">↺</button>
<button id=type title="type without Enter">Type</button>
<button id=send>Send ↵</button>
</div></div>
<script>
const ta=document.getElementById('in');
const sendBtn=document.getElementById('send');
const post=b=>fetch('/__type',{method:'POST',headers:{'Content-Type':'application/json','X-SPR':'1'},body:JSON.stringify(b)}).then(r=>r.ok).catch(()=>false);
let last='';
const restore=t=>{ta.value=t;ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,96)+'px';ta.focus();};
const sendText=async enter=>{
  const text=ta.value;if(!text&&!enter)return;
  if(text){last=text;try{localStorage.setItem('spr-last',text)}catch(e){}}
  ta.value='';ta.style.height='auto';ta.focus();
  const ok=await post({text,enter});
  if(!ok){restore(text);sendBtn.classList.add('err');setTimeout(()=>sendBtn.classList.remove('err'),1500);}
};
try{last=localStorage.getItem('spr-last')||''}catch(e){}
sendBtn.onclick=()=>sendText(true);
document.getElementById('type').onclick=()=>sendText(false);
document.getElementById('undo').onclick=()=>{if(last)restore(last);};
ta.addEventListener('input',()=>{ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,96)+'px';});
// Touch-drag scrolling. xterm.js ignores touch in tmux's alt screen, but it
// does turn *wheel* events into mouse-wheel reports that tmux scrolls on
// (same path as a desktop mouse wheel). The iframe is same-origin, so we
// listen for touches inside it and synthesize wheel events at the touch
// point. Taps still go through (focus, status-bar window taps); only a
// drag is swallowed, so the phone keyboard doesn't pop up mid-scroll.
const LINES_PER_WHEEL=5; // tmux default: WheelUpPane scrolls 5 lines
const FALLBACK_ROW_H=${Math.round(fontSize * 1.2)}; // xterm line height ≈ 1.2 × font size
(function touchScroll(){
  const f=document.getElementById('t');
  const hook=()=>{
    const w=f.contentWindow,d=f.contentDocument;
    const el=d&&d.querySelector('.xterm');
    if(!w||!el){setTimeout(hook,300);return;}
    let y0=0,acc=0,drag=false,x=0,y=0;
    // The tmux status line is the terminal's bottom row. Taps there switch
    // windows, which is far too easy to do by accident while scrolling —
    // swallow everything in that row (the ◀ win / win ▶ buttons remain).
    const screen=()=>d.querySelector('.xterm-screen')||el;
    const inStatus=cy=>{const r=screen().getBoundingClientRect();const rh=rowH();const rows=Math.max(1,Math.round(r.height/rh));return cy>r.bottom-(r.height/rows)-2;};
    const block=e=>{const p=e.touches&&e.touches[0]||e;if(inStatus(p.clientY)){e.preventDefault();e.stopPropagation();}};
    for(const ev of ['mousedown','mouseup','click','contextmenu'])d.addEventListener(ev,block,{capture:true});
    // Cell height: xterm's hidden measure element (works for canvas/webgl renderers too).
    const rowH=()=>{const r=d.querySelector('.xterm-char-measure-element')||d.querySelector('.xterm-rows > div');const h=r&&r.getBoundingClientRect().height;return h>4?h:FALLBACK_ROW_H;};
    d.addEventListener('touchstart',e=>{if(e.touches.length!==1)return;const t=e.touches[0];y0=t.clientY;x=t.clientX;y=y0;acc=0;drag=false;if(inStatus(t.clientY)){e.preventDefault();e.stopPropagation();drag=true;}},{capture:true,passive:false});
    d.addEventListener('touchmove',e=>{
      if(e.touches.length!==1)return;
      const t=e.touches[0];const dy=y-t.clientY;y=t.clientY;
      if(!drag&&Math.abs(t.clientY-y0)<8)return;
      drag=true;e.preventDefault();e.stopPropagation();
      acc+=dy;const step=rowH()*LINES_PER_WHEEL;
      while(Math.abs(acc)>=step){
        const dir=Math.sign(acc);acc-=dir*step;
        // Report the wheel at the screen centre, never where the finger is:
        // a wheel over tmux's status line means "switch window".
        const r=screen().getBoundingClientRect();
        el.dispatchEvent(new w.WheelEvent('wheel',{deltaY:dir*step,deltaMode:0,clientX:r.left+r.width/2,clientY:r.top+r.height/2,bubbles:true,cancelable:true}));
      }
    },{capture:true,passive:false});
    const end=e=>{if(drag){e.preventDefault();e.stopPropagation();}drag=false;};
    d.addEventListener('touchend',end,{capture:true,passive:false});
    d.addEventListener('touchcancel',end,{capture:true,passive:false});
  };
  f.addEventListener('load',hook);if(f.contentDocument&&f.contentDocument.readyState==='complete')hook();
})();
for(const b of document.querySelectorAll('.keys button')){
  b.addEventListener('click',e=>{e.preventDefault();const d=b.dataset;post(d.k?{key:d.k}:d.s?{scroll:d.s}:{window:d.w});});
  b.addEventListener('mousedown',e=>e.preventDefault());
}
</script></body></html>`;
}
