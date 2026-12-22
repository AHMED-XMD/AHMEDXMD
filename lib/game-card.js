'use strict'
/*
 * AHMED XMD — .game HTML card (TEST ONLY, owner order 2026-12-17:
 * "hum aisay HTML mein games nahi bana saktay?" -> ".game test bot
 * par banao"). Same Meta AI rich-response envelope as .uptime
 * (lib/html-card.js): WhatsApp Android renders the HTML/JS inside
 * the chat bubble. The card is offline/air-gapped, so all three
 * games (Snake, Tic Tac Toe vs bot, 2048) are fully self-contained:
 * touch buttons + swipe, scores kept in-card. Nothing is sent back
 * to the bot and no score is saved server-side — honest by design.
 * Android only; caller keeps a clean text fallback for iOS/Web.
 */
const { LOGO_URI } = require('./html-card')

function gameCardHtml() {
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
html{background:transparent}
body{background:transparent;color:#fff;font-family:-apple-system,system-ui,"SF Pro Display",Roboto,sans-serif;padding:6px;overflow:hidden}
.phone{position:relative;background:#000;border:5px solid #17191c;border-radius:54px;padding:14px 18px 16px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(198,255,62,.5),inset 0 0 0 2px #23262b;animation:rise .6s cubic-bezier(.2,.9,.25,1) both}
@keyframes rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes breathe{0%,100%{box-shadow:0 0 16px rgba(198,255,62,.45)}50%{box-shadow:0 0 26px rgba(198,255,62,.75)}}
@keyframes tilein{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes pop{0%{transform:scale(.6)}60%{transform:scale(1.12)}100%{transform:scale(1)}}
.status{display:flex;align-items:center;justify-content:space-between;padding:2px 6px 0}
.stime{font-size:14px;font-weight:700;min-width:52px;font-variant-numeric:tabular-nums}
.notch{width:104px;height:28px;background:#000;border:1px solid #1c1c1e;border-radius:20px}
.sicons{display:flex;align-items:center;gap:6px;min-width:52px;justify-content:flex-end;color:#C6FF3E}
.logo{width:74px;height:74px;border-radius:50%;display:block;margin:14px auto 0;border:2px solid #C6FF3E;animation:breathe 2.6s ease-in-out infinite}
.sub{text-align:center;letter-spacing:6px;color:#8e8e93;font-size:11px;margin-top:12px}
h1{text-align:center;font-size:28px;font-weight:800;margin-top:5px}
h1 .x{color:#C6FF3E}
.tag{text-align:center;color:#aeaeb2;font-size:12.5px;margin-top:7px}
.screen{display:none}
.screen.on{display:block;animation:tilein .4s ease both}
.gbtn{display:flex;align-items:center;gap:14px;width:100%;text-align:left;background:#141416;border:1px solid #232326;border-radius:20px;padding:15px 16px;margin-top:12px;color:#fff;cursor:pointer;animation:tilein .5s ease both}
.gbtn:active{transform:scale(.98);border-color:#C6FF3E}
.gbtn .ic{font-size:30px;width:52px;height:52px;flex:0 0 52px;border-radius:16px;background:rgba(198,255,62,.1);border:1px solid #2e4d14;display:flex;align-items:center;justify-content:center}
.gbtn b{font-size:17px;display:block}
.gbtn span{color:#8e8e93;font-size:12px;display:block;margin-top:2px}
.gbtn .go{margin-left:auto;color:#C6FF3E;font-size:20px;font-weight:800}
.topbar{display:flex;align-items:center;gap:10px;margin-top:14px}
.back{background:#141416;border:1px solid #2c2c2e;color:#C6FF3E;border-radius:999px;padding:8px 14px;font-size:13px;font-weight:700;cursor:pointer}
.gtitle{font-size:19px;font-weight:800}
.scorebar{display:flex;gap:10px;margin-top:12px}
.sbox{flex:1;background:#141416;border:1px solid #232326;border-radius:16px;padding:9px 12px;text-align:center}
.sbox .l{letter-spacing:2px;color:#8e8e93;font-size:9.5px}
.sbox .v{font-size:20px;font-weight:800;color:#C6FF3E;font-variant-numeric:tabular-nums}
.msg{text-align:center;min-height:22px;margin-top:10px;font-size:14px;font-weight:700;color:#C6FF3E}
canvas{display:block;margin:10px auto 0;background:#0a0c07;border:1px solid #2e4d14;border-radius:18px;touch-action:none;max-width:100%}
.dpad{display:grid;grid-template-columns:repeat(3,58px);grid-template-rows:repeat(3,52px);gap:7px;justify-content:center;margin-top:14px}
.dpad button{background:#141416;border:1px solid #2c2c2e;color:#C6FF3E;border-radius:16px;font-size:21px;font-weight:800;cursor:pointer;touch-action:none}
.dpad button:active{background:#C6FF3E;color:#10130a}
.dpad .sp{visibility:hidden}
.bigbtn{width:100%;margin-top:14px;border:0;border-radius:16px;padding:15px;font-size:15px;font-weight:800;letter-spacing:1px;color:#10130a;background:#C6FF3E;cursor:pointer}
.bigbtn:active{transform:scale(.98)}
.ttt{display:grid;grid-template-columns:repeat(3,1fr);gap:9px;margin-top:12px}
.ttt button{aspect-ratio:1;background:#141416;border:1px solid #232326;border-radius:18px;font-size:40px;font-weight:900;color:#fff;cursor:pointer}
.ttt button.x{color:#C6FF3E;animation:pop .25s ease}
.ttt button.o{color:#fff;animation:pop .25s ease}
.ttt button.win{border-color:#C6FF3E;background:rgba(198,255,62,.14)}
.g2048{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px;background:#0a0c07;border:1px solid #2e4d14;border-radius:18px;padding:10px;touch-action:none}
.g2048 div{aspect-ratio:1;border-radius:13px;background:#141416;display:flex;align-items:center;justify-content:center;font-size:21px;font-weight:900;color:#8e8e93}
.g2048 .n2{background:#1d2413;color:#e6ff9a}.g2048 .n4{background:#27350f;color:#e6ff9a}
.g2048 .n8{background:#3d5a10;color:#fff}.g2048 .n16{background:#557c0d;color:#fff}
.g2048 .n32{background:#74a80a;color:#10130a}.g2048 .n64{background:#93cc06;color:#10130a}
.g2048 .n128{background:#C6FF3E;color:#10130a;font-size:18px}.g2048 .n256{background:#d9ff70;color:#10130a;font-size:18px}
.g2048 .n512{background:#eaffa8;color:#10130a;font-size:18px}.g2048 .n1024{background:#fff;color:#10130a;font-size:15px}
.g2048 .n2048{background:#fff;color:#10130a;font-size:15px;box-shadow:0 0 18px rgba(198,255,62,.8)}
.foot{text-align:center;letter-spacing:3px;color:#8e8e93;font-size:10px;margin-top:16px}
.foot b{color:#C6FF3E}
.home{width:134px;height:5px;border-radius:3px;background:#48484a;margin:14px auto 2px}
</style></head><body>
<div class="phone">
<div class="status"><div class="stime" id="stime">--:--</div><div class="notch"></div><div class="sicons">
<svg width="17" height="11" viewBox="0 0 17 11" fill="currentColor"><rect x="0" y="7" width="3" height="4" rx="1"/><rect x="4.5" y="5" width="3" height="6" rx="1"/><rect x="9" y="2.5" width="3" height="8.5" rx="1"/><rect x="13.5" y="0" width="3" height="11" rx="1" opacity=".35"/></svg>
<svg width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M1.5 4.2a10 10 0 0 1 13 0"/><path d="M4 7a6.4 6.4 0 0 1 8 0"/><circle cx="8" cy="10" r="1.15" fill="currentColor" stroke="none"/></svg>
<svg width="25" height="12" viewBox="0 0 25 12"><rect x=".7" y=".7" width="20" height="10.6" rx="3.2" fill="none" stroke="currentColor" opacity=".45"/><rect id="batt" x="2.4" y="2.4" width="15" height="7.2" rx="1.8" fill="currentColor"/><path d="M23 4v4a2.2 2.2 0 0 0 0-4z" fill="currentColor" opacity=".45"/></svg>
</div></div>

<div class="screen on" id="scr-menu">
<img class="logo" src="${LOGO_URI}" alt="AHMED XMD">
<div class="sub">GAME ZONE</div>
<h1>AHMED <span class="x">XMD</span></h1>
<div class="tag">Game choose karo, yahin chat mein khelo 🎮</div>
<button class="gbtn" data-go="snake" style="animation-delay:80ms"><span class="ic">🐍</span><span><b>Snake</b><span>Khana khao, lamba hota jao</span></span><span class="go">›</span></button>
<button class="gbtn" data-go="ttt" style="animation-delay:160ms"><span class="ic">❌</span><span><b>Tic Tac Toe</b><span>Bot ke khilaf, tum X ho</span></span><span class="go">›</span></button>
<button class="gbtn" data-go="g2048" style="animation-delay:240ms"><span class="ic">🔢</span><span><b>2048</b><span>Numbers joro, 2048 banao</span></span><span class="go">›</span></button>
</div>

<div class="screen" id="scr-snake">
<div class="topbar"><button class="back" data-go="menu">‹ Games</button><div class="gtitle">🐍 Snake</div></div>
<div class="scorebar"><div class="sbox"><div class="l">SCORE</div><div class="v" id="sn-score">0</div></div><div class="sbox"><div class="l">BEST</div><div class="v" id="sn-best">0</div></div></div>
<canvas id="sn-cv" width="300" height="300"></canvas>
<div class="msg" id="sn-msg">Swipe ya buttons se chalao</div>
<div class="dpad" data-pad="snake">
<span class="sp"></span><button data-dir="up">▲</button><span class="sp"></span>
<button data-dir="left">◀</button><button data-dir="down">▼</button><button data-dir="right">▶</button>
</div>
<button class="bigbtn" id="sn-restart">▶ &nbsp;START / RESTART</button>
</div>

<div class="screen" id="scr-ttt">
<div class="topbar"><button class="back" data-go="menu">‹ Games</button><div class="gtitle">❌ Tic Tac Toe</div></div>
<div class="scorebar"><div class="sbox"><div class="l">YOU (X)</div><div class="v" id="tt-x">0</div></div><div class="sbox"><div class="l">DRAW</div><div class="v" id="tt-d">0</div></div><div class="sbox"><div class="l">BOT (O)</div><div class="v" id="tt-o">0</div></div></div>
<div class="ttt" id="tt-grid"></div>
<div class="msg" id="tt-msg">Tumhari baari hai, X lagao</div>
<button class="bigbtn" id="tt-restart">↻ &nbsp;NEW ROUND</button>
</div>

<div class="screen" id="scr-g2048">
<div class="topbar"><button class="back" data-go="menu">‹ Games</button><div class="gtitle">🔢 2048</div></div>
<div class="scorebar"><div class="sbox"><div class="l">SCORE</div><div class="v" id="g-score">0</div></div><div class="sbox"><div class="l">BEST</div><div class="v" id="g-best">0</div></div></div>
<div class="g2048" id="g-grid"></div>
<div class="msg" id="g-msg">Swipe ya buttons se numbers joro</div>
<div class="dpad" data-pad="g2048">
<span class="sp"></span><button data-dir="up">▲</button><span class="sp"></span>
<button data-dir="left">◀</button><button data-dir="down">▼</button><button data-dir="right">▶</button>
</div>
<button class="bigbtn" id="g-restart">↻ &nbsp;NEW GAME</button>
</div>

<div class="foot">⚡ DEVELOPED BY <b>AHMED</b></div>
<div class="home"></div>
</div>
<script>
function pad(n){return String(n).padStart(2,'0')}
function clock(){var d=new Date();document.getElementById('stime').textContent=pad(d.getHours())+':'+pad(d.getMinutes())}
clock();setInterval(clock,1000);
if(navigator.getBattery){navigator.getBattery().then(function(b){function set(){document.getElementById('batt').setAttribute('width',Math.max(1.5,16.6*b.level))}set();b.addEventListener('levelchange',set)}).catch(function(){})}
function store(k,v){try{if(v===undefined)return +localStorage.getItem(k)||0;localStorage.setItem(k,v)}catch(e){return 0}}
function show(name){document.querySelectorAll('.screen').forEach(function(s){s.classList.remove('on')});document.getElementById('scr-'+name).classList.add('on');if(name!=='snake')snStop()}
document.querySelectorAll('[data-go]').forEach(function(b){b.addEventListener('click',function(){show(b.dataset.go)})});
function swipe(el,fn){var x0=null,y0=null;el.addEventListener('touchstart',function(e){x0=e.touches[0].clientX;y0=e.touches[0].clientY},{passive:true});el.addEventListener('touchend',function(e){if(x0===null)return;var dx=e.changedTouches[0].clientX-x0,dy=e.changedTouches[0].clientY-y0;x0=null;if(Math.max(Math.abs(dx),Math.abs(dy))<24)return;fn(Math.abs(dx)>Math.abs(dy)?(dx>0?'right':'left'):(dy>0?'down':'up'))},{passive:true})}

/* ---------- SNAKE ---------- */
var sn={cv:null,ctx:null,timer:null,body:[],dir:{x:1,y:0},next:{x:1,y:0},food:{x:15,y:10},score:0,best:store('xmd_snake_best'),alive:false};
document.getElementById('sn-best').textContent=sn.best;
function snDraw(){var c=sn.ctx;c.fillStyle='#0a0c07';c.fillRect(0,0,300,300);c.strokeStyle='rgba(198,255,62,.06)';for(var i=1;i<20;i++){c.beginPath();c.moveTo(i*15,0);c.lineTo(i*15,300);c.stroke();c.beginPath();c.moveTo(0,i*15);c.lineTo(300,i*15);c.stroke()}
c.fillStyle='#ff4d6d';c.beginPath();c.arc(sn.food.x*15+7.5,sn.food.y*15+7.5,6,0,7);c.fill();
sn.body.forEach(function(p,i){c.fillStyle=i===0?'#C6FF3E':'rgba(198,255,62,'+(1-i/(sn.body.length+6))+')';c.beginPath();c.roundRect(p.x*15+1,p.y*15+1,13,13,4);c.fill()})}
function snFood(){do{sn.food={x:Math.floor(Math.random()*20),y:Math.floor(Math.random()*20)}}while(sn.body.some(function(p){return p.x===sn.food.x&&p.y===sn.food.y}))}
function snStep(){sn.dir=sn.next;var h={x:sn.body[0].x+sn.dir.x,y:sn.body[0].y+sn.dir.y};
if(h.x<0||h.y<0||h.x>19||h.y>19||sn.body.some(function(p){return p.x===h.x&&p.y===h.y})){sn.alive=false;snStop();if(sn.score>sn.best){sn.best=sn.score;store('xmd_snake_best',sn.best);document.getElementById('sn-best').textContent=sn.best}document.getElementById('sn-msg').textContent='💀 Game over! Score '+sn.score+' — dobara try karo';return}
sn.body.unshift(h);
if(h.x===sn.food.x&&h.y===sn.food.y){sn.score+=10;document.getElementById('sn-score').textContent=sn.score;snFood();clearInterval(sn.timer);sn.timer=setInterval(snStep,Math.max(70,150-sn.score))}else sn.body.pop();
snDraw()}
function snStop(){if(sn.timer){clearInterval(sn.timer);sn.timer=null}}
function snStart(){sn.cv=document.getElementById('sn-cv');sn.ctx=sn.cv.getContext('2d');sn.body=[{x:10,y:10},{x:9,y:10},{x:8,y:10}];sn.dir={x:1,y:0};sn.next={x:1,y:0};sn.score=0;sn.alive=true;document.getElementById('sn-score').textContent=0;document.getElementById('sn-msg').textContent='Swipe ya buttons se chalao';snFood();snDraw();snStop();sn.timer=setInterval(snStep,150)}
function snTurn(d){var m={up:{x:0,y:-1},down:{x:0,y:1},left:{x:-1,y:0},right:{x:1,y:0}}[d];if(!m||!sn.alive)return;if(m.x===-sn.dir.x&&m.y===-sn.dir.y)return;sn.next=m}
document.getElementById('sn-restart').addEventListener('click',snStart);
document.querySelector('[data-pad="snake"]').querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){if(!sn.alive)snStart();snTurn(b.dataset.dir)})});
swipe(document.getElementById('sn-cv'),function(d){if(!sn.alive)snStart();snTurn(d)});

/* ---------- TIC TAC TOE ---------- */
var tt={b:Array(9).fill(''),over:false,x:0,o:0,d:0};
var LINES=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function ttWinner(b){for(var i=0;i<8;i++){var L=LINES[i];if(b[L[0]]&&b[L[0]]===b[L[1]]&&b[L[1]]===b[L[2]])return{w:b[L[0]],line:L}}return b.every(function(v){return v})?{w:'draw'}:null}
function ttRender(winLine){var g=document.getElementById('tt-grid');g.innerHTML='';tt.b.forEach(function(v,i){var btn=document.createElement('button');btn.textContent=v==='X'?'✕':v==='O'?'○':'';btn.className=(v?v.toLowerCase():'')+(winLine&&winLine.indexOf(i)>-1?' win':'');btn.addEventListener('click',function(){ttPlay(i)});g.appendChild(btn)})}
function ttEnd(r){tt.over=true;if(r.w==='X'){tt.x++;document.getElementById('tt-msg').textContent='🎉 Tum jeet gaye!'}else if(r.w==='O'){tt.o++;document.getElementById('tt-msg').textContent='🤖 Bot jeet gaya, dobara try karo'}else{tt.d++;document.getElementById('tt-msg').textContent='🤝 Draw ho gaya'}
document.getElementById('tt-x').textContent=tt.x;document.getElementById('tt-o').textContent=tt.o;document.getElementById('tt-d').textContent=tt.d;ttRender(r.line)}
function ttBot(){var empty=tt.b.map(function(v,i){return v?'':i}).filter(function(v){return v!==''});if(!empty.length)return;
function find(p){for(var i=0;i<empty.length;i++){var c=tt.b.slice();c[empty[i]]=p;var r=ttWinner(c);if(r&&r.w===p)return empty[i]}return -1}
var mv=find('O');if(mv<0)mv=find('X');if(mv<0&&tt.b[4]==='')mv=4;if(mv<0)mv=empty[Math.floor(Math.random()*empty.length)];
tt.b[mv]='O';var r=ttWinner(tt.b);if(r)ttEnd(r);else{ttRender();document.getElementById('tt-msg').textContent='Tumhari baari hai, X lagao'}}
function ttPlay(i){if(tt.over||tt.b[i])return;tt.b[i]='X';var r=ttWinner(tt.b);if(r){ttEnd(r);return}ttRender();document.getElementById('tt-msg').textContent='🤖 Bot soch raha hai...';setTimeout(ttBot,420)}
function ttStart(){tt.b=Array(9).fill('');tt.over=false;ttRender();document.getElementById('tt-msg').textContent='Tumhari baari hai, X lagao'}
document.getElementById('tt-restart').addEventListener('click',ttStart);
ttStart();

/* ---------- 2048 ---------- */
var g={b:[],score:0,best:store('xmd_2048_best'),over:false,won:false};
document.getElementById('g-best').textContent=g.best;
function gAdd(){var e=[];g.b.forEach(function(v,i){if(!v)e.push(i)});if(!e.length)return;g.b[e[Math.floor(Math.random()*e.length)]]=Math.random()<0.9?2:4}
function gRender(){var el=document.getElementById('g-grid');el.innerHTML='';g.b.forEach(function(v){var d=document.createElement('div');d.textContent=v||'';d.className=v?'n'+Math.min(v,2048):'';el.appendChild(d)});document.getElementById('g-score').textContent=g.score;if(g.score>g.best){g.best=g.score;store('xmd_2048_best',g.best);document.getElementById('g-best').textContent=g.best}}
function gSlide(row){var a=row.filter(function(v){return v});for(var i=0;i<a.length-1;i++){if(a[i]===a[i+1]){a[i]*=2;g.score+=a[i];if(a[i]===2048)g.won=true;a.splice(i+1,1)}}while(a.length<4)a.push(0);return a}
function gMove(dir){if(g.over)return;var old=g.b.join(','),nb=Array(16).fill(0);
for(var i=0;i<4;i++){var line=[];for(var j=0;j<4;j++){var idx=dir==='left'?i*4+j:dir==='right'?i*4+(3-j):dir==='up'?j*4+i:(3-j)*4+i;line.push(g.b[idx])}
var slid=gSlide(line);for(var k=0;k<4;k++){var idx2=dir==='left'?i*4+k:dir==='right'?i*4+(3-k):dir==='up'?k*4+i:(3-k)*4+i;nb[idx2]=slid[k]}}
if(nb.join(',')===old)return;g.b=nb;gAdd();gRender();
var canMove=g.b.some(function(v){return !v});if(!canMove){outer:for(var r=0;r<4;r++)for(var c=0;c<4;c++){var v=g.b[r*4+c];if((c<3&&g.b[r*4+c+1]===v)||(r<3&&g.b[(r+1)*4+c]===v)){canMove=true;break outer}}}
if(g.won)document.getElementById('g-msg').textContent='🏆 2048 ban gaya! Khelte raho';
else if(!canMove){g.over=true;document.getElementById('g-msg').textContent='💀 Game over! Score '+g.score}
else document.getElementById('g-msg').textContent='Swipe ya buttons se numbers joro'}
function gStart(){g.b=Array(16).fill(0);g.score=0;g.over=false;g.won=false;gAdd();gAdd();gRender();document.getElementById('g-msg').textContent='Swipe ya buttons se numbers joro'}
document.getElementById('g-restart').addEventListener('click',gStart);
document.querySelector('[data-pad="g2048"]').querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){gMove(b.dataset.dir)})});
swipe(document.getElementById('g-grid'),gMove);
gStart();
</script></body></html>`
}

module.exports = { gameCardHtml }
