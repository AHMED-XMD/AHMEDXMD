'use strict'
/*
 * AHMED XMD — .uptime runtime card (TEST ONLY, owner order 2026-12-16).
 * Screenshot-style phone card as a short looping MP4 (gifPlayback):
 * WhatsApp cannot run a live-updating card inside a message, so the
 * seconds tick inside the video; the truly live version is the
 * /uptime web page linked in the caption. Every number is real —
 * a stat that cannot be measured shows "—", never a fake value.
 */
const { spawn } = require('child_process')

const W = 640
const H = 1000
const LIME = '#C6FF3E'
const esc = (s) => String(s == null ? '—' : s).replace(/[<>&"]/g, '')

function fmtUp(sec) {
  sec = Math.max(0, Math.floor(sec || 0))
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  const p = (n) => String(n).padStart(2, '0')
  return d > 0 ? `${d}d ${p(h)}h ${p(m)}m ${p(s)}s` : `${p(h)}h ${p(m)}m ${p(s)}s`
}

function tile(x, y, label, value, unit) {
  return `<g>
    <rect x="${x}" y="${y}" width="252" height="118" rx="22" fill="#14161a" stroke="#262a30"/>
    <text x="${x + 24}" y="${y + 40}" font-family="DejaVu Sans, sans-serif" font-size="19" letter-spacing="3" fill="#8a919c">${esc(label)}</text>
    <text x="${x + 24}" y="${y + 92}" font-family="DejaVu Sans, sans-serif" font-size="42" font-weight="bold" fill="#f2f4f6">${esc(value)}<tspan font-size="22" fill="#8a919c"> ${esc(unit || '')}</tspan></text>
  </g>`
}
function bar(y, label, pct, right) {
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct))
  return `<g>
    <text x="64" y="${y}" font-family="DejaVu Sans, sans-serif" font-size="19" letter-spacing="3" fill="#8a919c">${esc(label)}</text>
    <text x="576" y="${y}" text-anchor="end" font-family="DejaVu Sans, sans-serif" font-size="21" font-weight="bold" fill="#f2f4f6">${esc(right)}</text>
    <rect x="64" y="${y + 14}" width="512" height="12" rx="6" fill="#22262c"/>
    <rect x="64" y="${y + 14}" width="${Math.round(512 * p / 100)}" height="12" rx="6" fill="${LIME}"/>
  </g>`
}

// stats: {upSec, pingMs, heapMb, cpuPct, commands, serverUpSec,
//         diskPct, ramPct, ramText, diskText, clock}
function cardSvg(st, tick) {
  const up = fmtUp((st.upSec || 0) + tick)
  const dotOp = tick % 2 === 0 ? '1' : '0.25'
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#000"/>
  <rect x="5" y="5" width="${W - 10}" height="${H - 10}" rx="72" fill="#000" stroke="#17191c" stroke-width="10"/>
  <rect x="12" y="12" width="${W - 24}" height="${H - 24}" rx="66" fill="none" stroke="rgba(198,255,62,.5)" stroke-width="2"/>
  <rect x="250" y="42" width="140" height="30" rx="15" fill="#000"/>
  <circle cx="320" cy="168" r="62" fill="none" stroke="${LIME}" stroke-width="4"/>
  <circle cx="320" cy="168" r="5" fill="${LIME}"/>
  <line x1="320" y1="168" x2="320" y2="128" stroke="#f2f4f6" stroke-width="6" stroke-linecap="round"/>
  <line x1="320" y1="168" x2="${320 + Math.round(34 * Math.sin(tick * Math.PI / 3))}" y2="${168 - Math.round(34 * Math.cos(tick * Math.PI / 3))}" stroke="${LIME}" stroke-width="5" stroke-linecap="round"/>
  <text x="320" y="282" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="21" letter-spacing="7" fill="#8a919c">BOT RUNTIME</text>
  <text x="320" y="330" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="46" font-weight="bold" fill="#f2f4f6">AHMED XMD</text>
  <text x="320" y="372" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="19" letter-spacing="5" fill="#8a919c">UPTIME · LIVE</text>
  <text x="320" y="448" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="64" font-weight="bold" fill="${LIME}">${esc(up)}</text>
  ${tile(64, 486, 'PING', st.pingMs == null ? '—' : st.pingMs, 'ms')}
  ${tile(324, 486, 'HEAP', st.heapMb == null ? '—' : st.heapMb, 'MB')}
  ${tile(64, 620, 'CPU / LOAD', st.cpuPct == null ? '—' : st.cpuPct + '%', '')}
  ${tile(324, 620, 'COMMANDS', st.commands == null ? '—' : st.commands, '')}
  ${bar(792, 'RAM', st.ramPct, st.ramText)}
  ${bar(862, 'DISK', st.diskPct, st.diskText)}
  <circle cx="196" cy="934" r="7" fill="${LIME}" opacity="${dotOp}"/>
  <text x="214" y="942" font-family="DejaVu Sans, sans-serif" font-size="21" letter-spacing="3" fill="#c9ced6">LIVE · ${esc(st.clock || '')}</text>
  <text x="320" y="972" text-anchor="middle" font-family="DejaVu Sans, sans-serif" font-size="17" letter-spacing="4" fill="#8a919c">⚡ DEVELOPED BY AHMED</text>
</svg>`
}

async function framePng(st, tick) {
  const sharp = require('sharp')
  return sharp(Buffer.from(cardSvg(st, tick))).png().toBuffer()
}
async function cardImage(st) {
  const sharp = require('sharp')
  return sharp(Buffer.from(cardSvg(st, 0))).jpeg({ quality: 88 }).toBuffer()
}

// 6 frames, 1 fps — seconds visibly tick, WhatsApp loops it as a GIF.
async function cardVideo(st) {
  const frames = []
  for (let i = 0; i < 6; i++) frames.push(await framePng(st, i))
  let ffmpegPath = 'ffmpeg'
  try { ffmpegPath = require('@ffmpeg-installer/ffmpeg').path || ffmpegPath } catch (e) {}
  const fs = require('fs')
  const os = require('os')
  const path = require('path')
  const tmp = path.join(os.tmpdir(), 'xmd-uptime-' + process.pid + '-' + Date.now() + '.mp4')
  return new Promise((resolve, reject) => {
    const ff = spawn(ffmpegPath, [
      '-y', '-f', 'image2pipe', '-framerate', '1', '-i', '-',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '12',
      '-preset', 'veryfast', '-crf', '27', '-movflags', '+faststart',
      tmp,
    ])
    const chunks = []
    const timer = setTimeout(() => { try { ff.kill('SIGKILL') } catch (e) {} ; reject(new Error('ffmpeg timeout')) }, 30000)
    ff.stdout.on('data', (c) => chunks.push(c))
    ff.stderr.on('data', () => {})
    ff.on('error', (e) => { clearTimeout(timer); reject(e) })
    ff.on('close', (code) => {
      clearTimeout(timer)
      let buf = Buffer.alloc(0)
      try { buf = fs.readFileSync(tmp) } catch (e) {}
      try { fs.unlinkSync(tmp) } catch (e) {}
      if (code === 0 && buf.length > 10000) resolve(buf)
      else reject(new Error('ffmpeg exit ' + code))
    })
    for (const f of frames) ff.stdin.write(f)
    ff.stdin.end()
  })
}

module.exports = { cardSvg, cardImage, cardVideo, fmtUp }

// Real server stats (shared by /uptime-stats page and .uptime card).
function gatherStats(extra) {
  const os = require('os')
  const fs = require('fs')
  const m = process.memoryUsage()
  const total = os.totalmem()
  const used = total - os.freemem()
  let diskPct = null
  let diskText = '—'
  try {
    const s = fs.statfsSync('/')
    const dTotal = s.blocks * s.bsize
    const dUsed = dTotal - s.bfree * s.bsize
    if (dTotal > 0) {
      diskPct = Math.round((dUsed / dTotal) * 1000) / 10
      diskText = diskPct + '% ' + Math.round(dUsed / 1048576) + '/' + Math.round(dTotal / 1048576) + 'MB'
    }
  } catch (e) {}
  const cpus = Math.max(1, os.cpus().length)
  return {
    processUptimeSec: Math.floor(process.uptime()),
    serverUptimeSec: Math.floor(os.uptime()),
    heapMb: Math.round(m.heapUsed / 1048576),
    rssMb: Math.round(m.rss / 1048576),
    cpuPct: Math.round((os.loadavg()[0] / cpus) * 1000) / 10,
    ramPct: Math.round((used / total) * 1000) / 10,
    ramText: Math.round((used / total) * 1000) / 10 + '% ' + Math.round(used / 1048576) + '/' + Math.round(total / 1048576) + 'MB',
    diskPct,
    diskText,
    ...(extra || {}),
  }
}
module.exports.gatherStats = gatherStats
