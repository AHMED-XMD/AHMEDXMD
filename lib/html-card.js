'use strict'
/*
 * AHMED XMD — WhatsApp in-chat HTML card (TEST ONLY, owner order
 * 2026-12-16: "un ke bot ka WhatsApp mein HTML JavaScript preview ata
 * hai, hamare mein text link ata hai").
 *
 * How it works (the Zynex-MD trick): WhatsApp Android has a native
 * sandboxed WebView for Meta AI rich responses. A bot can send that
 * same envelope — botForwardedMessage > richResponseMessage >
 * unifiedResponse.data = base64 JSON with a
 * GenAIaeacdsnwHtmlPrimitive whose payload is a full HTML document.
 * WhatsApp Android renders it INSIDE the chat bubble and runs its
 * JavaScript (setInterval ticking works). No document, no link.
 *
 * Honest limits:
 * - Android only. iOS / WhatsApp Web / Desktop do not render it
 *   (they show the preview title text), so callers keep a fallback.
 * - The card is offline/air-gapped: no fetch/XHR/WebSocket, no
 *   external images/fonts, links do not open. Everything (CSS, JS,
 *   data) must be inlined. Uptime/clock tick locally from the
 *   embedded start values; ping/heap/CPU are the real values at
 *   send time and do not refresh from the server.
 * - Undocumented format: a WhatsApp update can break it any time.
 * - Keep payload small (router silently drops ~1.4 MB stanzas).
 */
const { randomUUID, randomBytes } = require('crypto')

// Zaileys htmlApp() shape (verified working on current WhatsApp
// Android, docs crawled 2026-12-16): the card MUST be marked as a
// forwarded Meta AI bot message or the client refuses to render it
// and shows the "update WhatsApp" placeholder instead (Ahmed's test
// 2026-12-16 with the clean envelope: forwardingScore 0 /
// isForwarded false / forwardOrigin CHAT / Meta AI botJid).
const META_AI_BOT_JID = '0@bot'

function buildHtmlCardMessage({ title, html, quoted }) {
  const responseId = randomUUID()
  // Normal WhatsApp stanza id (hex), not the UUID — the UUID only
  // lives inside unifiedResponse.response_id.
  const messageId =
    '3EB0' + randomBytes(18).toString('hex').toUpperCase()
  const data = Buffer.from(
    JSON.stringify({
      response_id: responseId,
      sections: [
        {
          view_model: {
            primitive: {
              __typename: 'GenAIaeacdsnwHtmlPrimitive',
              payload: html,
              trusted_sources: [],
            },
            __typename: 'GenAISingleLayoutViewModel',
          },
        },
      ],
    })
  ).toString('base64')
  const contextInfo = {
    forwardingScore: 1,
    isForwarded: true,
    forwardOrigin: 4, // META_AI
    forwardedAiBotMessageInfo: { botJid: META_AI_BOT_JID },
  }
  if (quoted && quoted.key && quoted.message) {
    contextInfo.stanzaId = quoted.key.id
    contextInfo.participant = quoted.key.participant || quoted.key.remoteJid
    contextInfo.quotedMessage = quoted.message
  }
  const message = {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
      botMetadata: { messageDisclaimerText: title || 'AHMED XMD' },
    },
    botForwardedMessage: {
      message: {
        richResponseMessage: {
          messageType: 1,
          submessages: [],
          unifiedResponse: { data },
          contextInfo,
        },
      },
    },
  }
  return { message, messageId }
}

async function sendHtmlCard(sock, jid, { title, html, quoted }) {
  const { message, messageId } = buildHtmlCardMessage({ title, html, quoted })
  await sock.relayMessage(jid, message, { messageId })
  const key = { remoteJid: jid, fromMe: true, id: messageId }
  // Download-prompt bypass: on some accounts WhatsApp first shows
  // "can't verify the security of this media / Download" instead of
  // the card. An immediate identical edit makes it render straight
  // away. Best-effort: if the edit relay fails, the card itself is
  // already sent.
  try {
    await new Promise((r) => setTimeout(r, 350))
    await sock.relayMessage(
      jid,
      {
        protocolMessage: {
          key,
          type: 14, // MESSAGE_EDIT
          editedMessage: message,
          timestampMs: Date.now(),
        },
      },
      { messageId: randomUUID().replace(/-/g, '').slice(0, 32).toUpperCase() }
    )
  } catch (e) {}
  return key
}

const esc = (s) =>
  String(s == null ? '—' : s).replace(/[<>&"']/g, '')

// Asal AHMED XMD logo (assets/logo-card.jpg, site logo-dp se
// optimized 192px ~6KB) — card offline hai, is liye data URI inline.
// Ek dafa read + cache, har command par disk nahi parhta.
let LOGO_URI = ''
try {
  LOGO_URI =
    'data:image/jpeg;base64,' +
    require('fs')
      .readFileSync(require('path').join(__dirname, '..', 'assets', 'logo-card.jpg'))
      .toString('base64')
} catch (e) {}

// Zynex-style full runtime card (Ahmed order 2026-12-16: "us ka
// pyara hai, kro" — status bar, choti patti, 6 tiles, neeche
// memory+date patti, home indicator). Background plain khali kala,
// lime glow sirf logo/frame par. Har number asal (gatherStats),
// status-bar icons sirf phone chrome hain; battery fill device ki
// asal battery se (navigator.getBattery, mile to).
function uptimeCardHtml(st) {
  const upSec = Math.max(0, Math.floor(st.upSec || 0))
  const hostSec = Math.max(0, Math.floor(st.serverUptimeSec || 0))
  const num = (v) => (v == null || isNaN(+v) ? null : +v)
  const p2 = (n) => String(n).padStart(2, '0')
  const fmtDur = (sec) => {
    sec = Math.max(0, Math.floor(sec || 0))
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600)
    const m = Math.floor((sec % 3600) / 60), s = sec % 60
    return (d > 0 ? d + 'd ' : '') + p2(h) + 'h ' + p2(m) + 'm ' + p2(s) + 's'
  }
  const tile = (label, value, unit, delay, small) => {
    const n = num(value)
    const shown =
      n == null
        ? esc(value == null ? '—' : value)
        : `<span class="cnt" data-to="${n}" data-dec="${String(value).includes('.') ? 1 : 0}">0</span>`
    return `<div class="tile" style="animation-delay:${delay}ms"><div class="l">${label}</div><div class="v${small ? ' sm' : ''}">${shown} <small>${esc(unit || '')}</small></div></div>`
  }
  const bar = (label, pct, text, delay) => {
    const p = pct == null ? 0 : Math.max(0, Math.min(100, pct))
    return `<div class="barwrap" style="animation-delay:${delay}ms"><div class="barhead"><span>${label}</span><b>${esc(text)}</b></div><div class="bar"><i data-w="${p}"></i></div></div>`
  }
  const cpu = st.cpuPct == null ? null : String(st.cpuPct).replace('%', '')
  const disk = st.diskPct == null ? null : String(st.diskPct).replace('%', '')
  const strip =
    `HEAP <b>${st.heapMb == null ? '—' : esc(st.heapMb) + 'MB'}</b>` +
    `<span class="sep"></span>HOST UP <b>${fmtDur(hostSec)}</b>` +
    `<span class="sep"></span>CMDS <b>${st.commands == null ? '—' : esc(st.commands)}</b>` +
    `<span class="sep"></span>PING <b>${st.pingMs == null ? '—' : esc(st.pingMs) + 'ms'}</b>`
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html{background:transparent}
body{background:transparent;color:#fff;font-family:-apple-system,system-ui,"SF Pro Display",Roboto,sans-serif;padding:6px;overflow:hidden}
.phone{position:relative;background:#000;border:5px solid #17191c;border-radius:54px;padding:14px 20px 16px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(198,255,62,.5),inset 0 0 0 2px #23262b;animation:rise .6s cubic-bezier(.2,.9,.25,1) both}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes pop{0%{transform:scale(1)}35%{transform:scale(1.04)}100%{transform:scale(1)}}
@keyframes tilein{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes pulse{0%,100%{opacity:1}50%{opacity:.45}}
@keyframes breathe{0%,100%{box-shadow:0 0 18px rgba(198,255,62,.45),0 0 44px rgba(198,255,62,.16)}50%{box-shadow:0 0 26px rgba(198,255,62,.7),0 0 60px rgba(198,255,62,.28)}}
.status{display:flex;align-items:center;justify-content:space-between;padding:2px 6px 0}
.stime{font-size:14px;font-weight:700;letter-spacing:.5px;min-width:52px;font-variant-numeric:tabular-nums}
.notch{position:relative;width:104px;height:28px;background:#000;border:1px solid #1c1c1e;border-radius:20px;flex:0 0 auto}
.notch:after{content:"";position:absolute;right:11px;top:50%;width:8px;height:8px;margin-top:-4px;border-radius:50%;background:#1c1c1e;box-shadow:inset 0 0 2px #000}
.sicons{display:flex;align-items:center;gap:6px;min-width:52px;justify-content:flex-end;color:#C6FF3E}
.logowrap{width:100px;height:100px;margin:20px auto 0}
.logo{width:100px;height:100px;border-radius:50%;display:block;border:2px solid #C6FF3E;animation:breathe 2.6s ease-in-out infinite}
.sub{text-align:center;letter-spacing:6px;color:#8e8e93;font-size:12px;margin-top:16px}
h1{text-align:center;font-size:30px;font-weight:800;margin-top:6px;letter-spacing:.5px}
h1 .x{color:#C6FF3E}
.uplabel{text-align:center;letter-spacing:4px;color:#8e8e93;font-size:11px;margin-top:14px}
.up{text-align:center;font-size:38px;font-weight:800;color:#C6FF3E;margin-top:4px;font-variant-numeric:tabular-nums;text-shadow:0 0 18px rgba(198,255,62,.35)}
.up.tick{animation:pop .3s ease}
.strip{margin-top:14px;border:1px solid #2e4d14;background:rgba(198,255,62,.06);border-radius:999px;padding:7px 10px;display:flex;align-items:center;justify-content:center;gap:7px;font-size:9.5px;letter-spacing:.6px;color:#aeaeb2;white-space:nowrap;overflow:hidden;animation:tilein .55s cubic-bezier(.2,.9,.25,1) both}
.strip b{color:#C6FF3E;font-variant-numeric:tabular-nums}
.strip .sep{width:3px;height:3px;border-radius:50%;background:#48484a;flex:0 0 auto}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}
.tile{background:#141416;border:1px solid #232326;border-radius:18px;padding:12px 14px;animation:tilein .55s cubic-bezier(.2,.9,.25,1) both}
.tile .l{letter-spacing:2px;color:#8e8e93;font-size:10px}
.tile .v{font-size:24px;font-weight:700;margin-top:6px;font-variant-numeric:tabular-nums}
.tile .v.sm{font-size:19px;padding-top:3px}
.tile .v small{font-size:13px;color:#8e8e93}
.barwrap{margin-top:15px;animation:tilein .55s cubic-bezier(.2,.9,.25,1) both}
.barhead{display:flex;justify-content:space-between;letter-spacing:2px;color:#8e8e93;font-size:10px}
.barhead b{color:#fff;letter-spacing:0;font-size:12px}
.bar{height:8px;background:#2c2c2e;border-radius:5px;margin-top:7px;overflow:hidden}
.bar i{display:block;height:100%;width:0;border-radius:5px;background:#C6FF3E;transition:width 1.1s cubic-bezier(.2,.9,.25,1)}
.live{text-align:center;margin-top:16px;letter-spacing:2px;color:#aeaeb2;font-size:12px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#C6FF3E;margin-right:8px;animation:pulse 1.4s infinite}
.pills{display:flex;justify-content:center;gap:8px;margin-top:14px;flex-wrap:wrap}
.pill{border:1px solid #2e4d14;background:rgba(198,255,62,.07);color:#C6FF3E;border-radius:999px;padding:6px 13px;font-size:11.5px;font-weight:700;letter-spacing:.4px;font-variant-numeric:tabular-nums;animation:tilein .55s cubic-bezier(.2,.9,.25,1) both}
.foot{text-align:center;letter-spacing:3px;color:#8e8e93;font-size:10px;margin-top:14px}
.foot b{color:#C6FF3E}
.home{width:134px;height:5px;border-radius:3px;background:#48484a;margin:14px auto 2px}
</style></head><body>
<div class="phone">
<div class="status"><div class="stime" id="stime">--:--</div><div class="notch"></div><div class="sicons">
<svg width="17" height="11" viewBox="0 0 17 11" fill="currentColor"><rect x="0" y="7" width="3" height="4" rx="1"/><rect x="4.5" y="5" width="3" height="6" rx="1"/><rect x="9" y="2.5" width="3" height="8.5" rx="1"/><rect x="13.5" y="0" width="3" height="11" rx="1" opacity=".35"/></svg>
<svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M1.5 4.2a10 10 0 0 1 13 0"/><path d="M4 7a6.4 6.4 0 0 1 8 0"/><circle cx="8" cy="10" r="1.15" fill="currentColor" stroke="none"/></svg>
<svg width="25" height="12" viewBox="0 0 25 12"><rect x=".7" y=".7" width="20" height="10.6" rx="3.2" fill="none" stroke="currentColor" opacity=".45"/><rect id="batt" x="2.4" y="2.4" width="15" height="7.2" rx="1.8" fill="currentColor"/><path d="M23 4v4a2.2 2.2 0 0 0 0-4z" fill="currentColor" opacity=".45"/></svg>
</div></div>
<div class="logowrap"><img class="logo" src="${LOGO_URI}" alt="AHMED XMD"></div>
<div class="sub">BOT RUNTIME</div>
<h1>AHMED <span class="x">XMD</span></h1>
<div class="uplabel">UPTIME · LIVE</div>
<div class="up" id="up">—</div>
<div class="strip">${strip}</div>
<div class="grid">
${tile('PING', st.pingMs, 'ms', 120)}
${tile('HEAP', st.heapMb, 'MB', 200)}
${tile('CPU / LOAD', cpu, '%', 280)}
${tile('COMMANDS', st.commands, '', 360)}
${tile('HOST UP', fmtDur(hostSec), '', 440, true)}
${tile('DISK', disk, '%', 520)}
</div>
${bar('RAM', st.ramPct, st.ramText, 600)}
${bar('DISK', st.diskPct, st.diskText, 680)}
<div class="live"><span class="dot"></span>LIVE · <span id="clock">—</span></div>
<div class="pills"><div class="pill">🧠 ${st.rssMb == null ? '—' : esc(st.rssMb) + ' MB'}</div><div class="pill">📅 <span id="date">—</span></div></div>
<div class="foot">⚡ DEVELOPED BY <b>AHMED</b></div>
<div class="home"></div>
</div>
<script>
var baseUp=${upSec},baseAt=Date.now(),lastSec=-1;
function pad(n){return String(n).padStart(2,'0')}
function fmt(sec){sec=Math.max(0,Math.floor(sec));var d=Math.floor(sec/86400),h=Math.floor(sec%86400/3600),m=Math.floor(sec%3600/60),s=sec%60;return (d>0?d+'d ':'')+pad(h)+'h '+pad(m)+'m '+pad(s)+'s'}
function tick(){var now=new Date();var el=document.getElementById('up');var sec=baseUp+(Date.now()-baseAt)/1000;el.textContent=fmt(sec);
document.getElementById('stime').textContent=pad(now.getHours())+':'+pad(now.getMinutes());
document.getElementById('clock').textContent=now.toLocaleTimeString('en-GB');
document.getElementById('date').textContent=pad(now.getDate())+'/'+pad(now.getMonth()+1)+'/'+now.getFullYear()+', '+now.toLocaleTimeString('en-GB');
var s=Math.floor(sec);if(s!==lastSec){lastSec=s;el.classList.remove('tick');void el.offsetWidth;el.classList.add('tick')}}
tick();setInterval(tick,250);
document.querySelectorAll('.cnt').forEach(function(el){var to=parseFloat(el.dataset.to),dec=+el.dataset.dec,t0=performance.now();function step(t){var k=Math.min(1,(t-t0)/1100);k=1-Math.pow(1-k,3);el.textContent=(to*k).toFixed(dec);if(k<1)requestAnimationFrame(step)}requestAnimationFrame(step)});
requestAnimationFrame(function(){document.querySelectorAll('.bar i').forEach(function(el){el.style.width=el.dataset.w+'%'})});
if(navigator.getBattery){navigator.getBattery().then(function(b){function set(){document.getElementById('batt').setAttribute('width',Math.max(1.5,16.6*b.level))}set();b.addEventListener('levelchange',set)}).catch(function(){})}
</script></body></html>`
}

// Premium pair/login section card. HONEST LIMIT (measured, Zaileys
// htmlApp docs 2026-12-16): the in-chat card is offline — input and
// buttons work LOCALLY (keyboard opens, clicks/touch run JS), but
// fetch/XHR/WebSocket are blocked and nothing can be sent back to
// the bot. So the pair code is generated server-side BEFORE the
// card is sent and embedded here; the button only reveals it and
// switches screens locally. Never put a fake submit in the card.
function pairCardHtml({ number, code }) {
  const num = esc(number)
  const cd = esc(code)
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent}
body{background:#050607;color:#f2f4f6;font-family:system-ui,-apple-system,Roboto,sans-serif;padding:10px}
.phone{position:relative;overflow:hidden;background:linear-gradient(160deg,#0d0f10,#070809 55%,#0a0d07);border:3px solid #1e3a12;border-radius:44px;padding:22px 20px 20px;animation:in .5s ease both}
.phone:before{content:"";position:absolute;inset:-40%;background:radial-gradient(circle at 50% 0,rgba(198,255,62,.16),transparent 45%);animation:glow 3s ease-in-out infinite;pointer-events:none}
@keyframes in{from{opacity:0;transform:translateY(14px) scale(.98)}to{opacity:1;transform:none}}
@keyframes glow{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes pulse{0%,100%{box-shadow:0 0 0 0 rgba(198,255,62,.45)}50%{box-shadow:0 0 0 14px rgba(198,255,62,0)}}
@keyframes shimmer{from{background-position:-200% 0}to{background-position:200% 0}}
.notch{width:120px;height:24px;background:#000;border-radius:12px;margin:0 auto 18px;position:relative}
.ring{width:92px;height:92px;margin:0 auto;border:4px solid #C6FF3E;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:40px;animation:pulse 1.8s infinite;position:relative}
.sub{text-align:center;letter-spacing:6px;color:#8a919c;font-size:11px;margin-top:16px}
h1{text-align:center;font-size:29px;margin-top:6px}
.tag{text-align:center;color:#aeb6c0;font-size:13px;margin-top:8px;line-height:1.5}
label{display:block;letter-spacing:2px;color:#8a919c;font-size:10px;margin:20px 2px 8px}
input{width:100%;background:#121418;border:1px solid #2a2f36;border-radius:16px;color:#f2f4f6;font-size:19px;font-weight:700;letter-spacing:1px;padding:15px 16px;outline:none}
input:focus{border-color:#C6FF3E}
.btn{width:100%;margin-top:14px;border:0;border-radius:16px;padding:16px;font-size:16px;font-weight:800;letter-spacing:1px;color:#10130a;background:linear-gradient(100deg,#C6FF3E,#e6ff9a,#C6FF3E);background-size:200% 100%;animation:shimmer 2.4s linear infinite;cursor:pointer}
.btn:active{transform:scale(.98)}
.btn.ghost{background:#14161a;color:#f2f4f6;border:1px solid #2a2f36;animation:none}
.codewrap{display:none;margin-top:18px;background:#0c1206;border:1px dashed #4a6b1e;border-radius:20px;padding:18px;text-align:center;animation:in .45s ease both}
.codewrap.show{display:block}
.codelabel{letter-spacing:3px;color:#8a919c;font-size:10px}
.code{font-size:34px;font-weight:900;letter-spacing:4px;color:#C6FF3E;margin-top:8px;font-variant-numeric:tabular-nums;word-break:break-all}
.note{color:#aeb6c0;font-size:12px;line-height:1.6;margin-top:10px}
.steps{display:none;margin-top:16px;background:#111318;border:1px solid #262a30;border-radius:20px;padding:16px 18px;animation:in .45s ease both}
.steps.show{display:block}
.steps div{display:flex;gap:12px;align-items:flex-start;padding:7px 0;color:#d7dce3;font-size:14px;line-height:1.45}
.steps b{flex:0 0 24px;height:24px;border-radius:50%;background:#C6FF3E;color:#10130a;display:flex;align-items:center;justify-content:center;font-size:13px}
.live{text-align:center;margin-top:18px;letter-spacing:2px;color:#c9ced6;font-size:12px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#C6FF3E;margin-right:8px;animation:pulse 1.4s infinite}
.foot{text-align:center;letter-spacing:3px;color:#8a919c;font-size:10px;margin-top:12px}
</style></head><body>
<div class="phone">
<div class="notch"></div>
<div class="ring">🔐</div>
<div class="sub">PAIR LOGIN</div>
<h1>AHMED XMD</h1>
<div class="tag">Apna number pair karo aur bot live karo.<br>Code tayyar hai, button dabao.</div>
<label>WHATSAPP NUMBER</label>
<input id="num" inputmode="tel" autocomplete="off" value="+${num}">
<button class="btn" id="reveal" type="button">PAIR CODE DIKHAO</button>
<div class="codewrap" id="codewrap">
<div class="codelabel">YOUR PAIRING CODE</div>
<div class="code" id="code">${cd}</div>
<div class="note">Code jaldi enter karo. Neeche wala plain code long-press karke copy bhi ho sakta hai.</div>
<button class="btn ghost" id="copy" type="button">COPY CODE</button>
</div>
<button class="btn ghost" id="stepsBtn" type="button">PAIR KAISE KARUN?</button>
<div class="steps" id="steps">
<div><b>1</b><span>WhatsApp kholo, <b style="all:unset;font-weight:800">Settings</b> mein jao</span></div>
<div><b>2</b><span>Linked Devices, phir Link a Device</span></div>
<div><b>3</b><span>“Link with phone number instead” dabao</span></div>
<div><b>4</b><span>Upar wala code enter karo, bot live ho jaye ga</span></div>
</div>
<div class="live"><span class="dot"></span>READY · <span id="clock">—</span></div>
<div class="foot">⚡ DEVELOPED BY AHMED</div>
</div>
<script>
function tick(){document.getElementById('clock').textContent=new Date().toLocaleTimeString('en-GB')}
tick();setInterval(tick,1000);
document.getElementById('reveal').addEventListener('click',function(){
  var w=document.getElementById('codewrap');w.classList.add('show');
  this.textContent='CODE TAYYAR HAI ✓';
  document.getElementById('steps').classList.add('show');
});
document.getElementById('stepsBtn').addEventListener('click',function(){
  document.getElementById('steps').classList.toggle('show');
});
document.getElementById('copy').addEventListener('click',function(){
  var btn=this,code=document.getElementById('code').textContent.trim();
  function done(ok){btn.textContent=ok?'COPIED ✓':'LONG-PRESS CODE BELOW';setTimeout(function(){btn.textContent='COPY CODE'},2200)}
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(code).then(function(){done(true)},function(){done(false)});
  }else{done(false)}
});
</script></body></html>`
}

module.exports = { buildHtmlCardMessage, sendHtmlCard, uptimeCardHtml, pairCardHtml, LOGO_URI }
