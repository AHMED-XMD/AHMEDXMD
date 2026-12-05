// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/video.js
// ============================================================
'use strict'

/*
 * .video — YouTube video downloader (auto 360p, no picker).
 * (Owner order 2026-12-05: NO quality choice any more. The
 * user types .video <name or link>, the bot sends the
 * thumbnail + title, then automatically fetches and sends
 * the video in 360p — 720p/1080p are never offered. Before
 * this, the flow sent a quality-picker card with 360/720/1080
 * buttons, owner order 2026-12-02.)
 *
 * Flow:
 *  1. .video <name>     → X CASPER YouTube Music search API,
 *     top result. (yt-search is broken on Heroku dynos —
 *     YouTube answers with oversized headers, "Header
 *     overflow", proven on a one-off dyno 2026-12-02; it is
 *     kept only as a last-resort fallback.)
 *     .video <yt link>  → that video.
 *     Both first send a plain thumbnail message (the video's
 *     thumbnail image with the title info as its caption —
 *     no buttons), then the download starts on its own.
 *  2. The fetch resolves a direct file via the X CASPER apiz
 *     "yt" downloader (live-tested 2026-12-02: formats
 *     360/720/1080 all returned working links), starting at
 *     360p; if 360p cannot be produced, the next lowest
 *     quality (720p, then 1080p) is tried before giving up.
 *     While the file is fetched, the user's command message
 *     carries a ⏳ loader reaction (removed on every exit)
 *     and one short "Downloading…" line replaces the old
 *     banner card (owner order 2026-12-05). Files too big
 *     for WhatsApp's video player are sent as a DOCUMENT
 *     instead (owner order 2026-12-02), and only truly huge
 *     files fall back to a download link, so the dyno never
 *     chokes.
 *  3. A typed/leftover ".video <quality> <videoId>" (from an
 *     old picker card still sitting in a chat) is treated as
 *     a plain request for that video — the quality is
 *     ignored and the auto 360p flow runs.
 *
 * Every failure ends in a clean English card — never throws,
 * never shows a raw error (owner NO-ERROR rule).
 */

const yts = require('yt-search')

const API = 'https://apiz.xcasper.space/api/downloaders/yt'
const UA = 'AHMEDXMD/1.0'
const QUALITIES = [360, 720, 1080]
const MAX_VIDEO_BYTES = 64 * 1024 * 1024 // up to this → send as a playable video
const MAX_DOC_BYTES = 500 * 1024 * 1024 // above video size → document; above this → link
const MAX_GLOBAL = 2

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `${BANNER}\n\n┌──── *${tt(title)}* ────┐\n${lines.map((l) => `│ ${l}`).join('\n')}\n└──────────────────────┘\n\n${FOOTER}`
}

let activeGlobal = 0
const activeUsers = new Set()

// Race a promise against a hard timeout — Baileys media
// preparation has no timeout of its own and can hang forever
// on a slow thumbnail, which is exactly how this command
// froze on the owner's first live test (2026-12-02: reaction
// arrived, then nothing). Every network step in this file is
// wrapped so the user ALWAYS gets an answer.
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ])
}

function extractVideoId(text) {
  const m = String(text || '').match(/(?:youtube\.com\/(?:watch\?[^#]*v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/)
  return m ? m[1] : null
}

async function fetchJson(url, timeoutMs) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data || data.success === false) {
    throw new Error((data && (data.error || data.message)) || `HTTP ${res.status}`)
  }
  return data
}

const YTM = 'https://ytm.xcasper.space'

// Search YouTube Music via the X CASPER API (the same service
// that powers .song). Returns the top hit or null.
async function searchYtm(query) {
  const res = await fetch(`${YTM}/api/search?q=${encodeURIComponent(query)}`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(30000),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data || data.success === false) return null
  const top = data.topResult || (Array.isArray(data.results) ? data.results[0] : null)
  if (!top || !top.videoId) return null
  return {
    videoId: top.videoId,
    title: top.title || '',
    thumbnail: top.thumbnail || `https://i.ytimg.com/vi/${top.videoId}/hqdefault.jpg`,
    subtitle: top.subtitle || '',
  }
}

async function videoInfo(videoId) {
  try {
    const info = await yts({ videoId })
    if (info && info.title) {
      return { title: info.title, thumbnail: info.thumbnail || info.image || '', duration: info.duration ? info.duration.timestamp : '', author: info.author ? info.author.name : '' }
    }
  } catch {}
  // yt-search is unreliable on the dyno — ask the YTM API by id.
  try {
    const hit = await searchYtm(videoId)
    if (hit && hit.videoId === videoId) {
      return { title: hit.title, thumbnail: hit.thumbnail, subtitle: hit.subtitle, duration: '', author: '' }
    }
  } catch {}
  return { title: '', thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, duration: '', author: '' }
}

// Send the thumbnail message: the video's thumbnail image
// with the title info as its caption — NO buttons, no quality
// choice (owner order 2026-12-05). Falls back to a plain text
// card when the thumbnail cannot be fetched or sent, so the
// user always sees what was found before the download starts.
// Never throws.
async function sendInfoMessage(sock, msg, ctx, videoId, info) {
  const lines = [
    `*Title:* ${(info.title || 'YouTube Video').slice(0, 72)}`,
    ...(info.subtitle ? [`${info.subtitle}`] : []),
    ...(info.duration ? [`*Duration:* ${info.duration}`] : []),
    ...(info.author ? [`*Channel:* ${info.author}`] : []),
  ]
  if (info.thumbnail) {
    try {
      // Download the thumbnail ourselves first (hard timeout),
      // then hand Baileys a Buffer — its own URL fetch has no
      // timeout and can hang the whole command.
      const imgRes = await withTimeout(
        fetch(info.thumbnail, { signal: AbortSignal.timeout(8000) }),
        9000,
        'thumbnail fetch'
      )
      const imgBuf = Buffer.from(await imgRes.arrayBuffer())
      await withTimeout(
        sock.sendMessage(ctx.jid, { image: imgBuf, caption: box('VIDEO', lines) }, { quoted: msg }),
        20000,
        'send thumbnail'
      )
      console.log('[video] thumbnail message sent for', videoId)
      return
    } catch (e) {
      console.error('[video] thumbnail message failed, text fallback:', e.message)
    }
  }
  try {
    await ctx.reply(box('VIDEO', lines))
  } catch {}
}

// The X CASPER resolver generates a video's file on the FIRST
// request for it — that first generation can take longer than
// 90s (the owner's first tap died exactly there, 2026-12-02),
// while later requests for the same video answer in seconds.
// So: resolved links are cached, and a fetch retries once
// before the quality is given up on.
const fileCache = new Map() // `${videoId}|${quality}` -> { file, at }
const FILE_TTL = 10 * 60 * 1000

async function resolveFile(videoId, quality) {
  const key = `${videoId}|${quality}`
  const hit = fileCache.get(key)
  if (hit && Date.now() - hit.at < FILE_TTL) return hit.file
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`
  const apiUrl = `${API}?url=${encodeURIComponent(watchUrl)}&format=${quality}`
  let lastErr = null
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const t = Date.now()
      const data = await fetchJson(apiUrl, attempt === 1 ? 120000 : 90000)
      const file = data && data.data && data.data.file
      if (!file) throw new Error('no file in API reply')
      console.log(`[video] resolved ${quality}p for ${videoId} in ${((Date.now() - t) / 1000).toFixed(1)}s (attempt ${attempt})`)
      fileCache.set(key, { file, at: Date.now() })
      if (fileCache.size > 50) fileCache.delete(fileCache.keys().next().value)
      return file
    } catch (e) {
      lastErr = e
      console.error(`[video] resolve attempt ${attempt} failed for ${videoId} ${quality}p:`, e.message)
      if (attempt === 1) await new Promise((r) => setTimeout(r, 2000))
    }
  }
  throw lastErr || new Error('resolve failed')
}

// One fetch + send attempt at a single quality. Returns true
// once the video / document / link has been sent; throws on
// failure so the caller can fall back to the next quality.
async function attemptSend(sock, msg, ctx, quality, videoId, info) {
  const file = await resolveFile(videoId, quality)

  // Size routing (owner order 2026-12-02): normal files go as
  // a playable video; files too big for WhatsApp's video
  // player go as a document; only truly huge files fall back
  // to the direct download link.
  let size = 0
  try {
    const head = await fetch(file, { method: 'HEAD', signal: AbortSignal.timeout(15000) })
    size = parseInt(head.headers.get('content-length') || '0', 10) || 0
  } catch {}

  const meta = info && info.title ? info : await videoInfo(videoId)
  const caption = box('VIDEO', [
    `*Title:* ${(meta.title || 'YouTube Video').slice(0, 72)}`,
    `*Quality:* ${quality}p`,
  ])
  const fileName = `${(meta.title || 'video').replace(/[\\/:*?"<>|]/g, '').slice(0, 40) || 'video'}.mp4`
  if (size > MAX_DOC_BYTES) {
    await ctx.reply(box('VIDEO READY', [
      `*Title:* ${(meta.title || 'YouTube Video').slice(0, 72)}`,
      `*Quality:* ${quality}p`,
      'This file is too large to send inside WhatsApp.',
      'Download it here:',
      file,
    ]))
    return true
  }
  if (size > MAX_VIDEO_BYTES) {
    await ctx.reply(box('SENDING AS DOCUMENT', [
      `*Quality:* ${quality}p`,
      'This video is large, so it is being sent as a document.',
    ]))
    await sock.sendMessage(
      ctx.jid,
      { document: { url: file }, caption, mimetype: 'video/mp4', fileName },
      { quoted: msg }
    )
    return true
  }
  await sock.sendMessage(
    ctx.jid,
    { video: { url: file }, caption, mimetype: 'video/mp4', fileName },
    { quoted: msg }
  )
  console.log('[video] sent', `${quality}p`, 'for', videoId)
  return true
}

// The whole .video flow once the video is known (owner order
// 2026-12-05): ⏳ loader on the user's command message →
// thumbnail message → one short downloading line → the video
// itself, automatically in 360p. If 360p cannot be resolved,
// the next lowest quality is tried (720p, then 1080p); only
// when every quality fails does the user get the clean ERROR
// card. The loader is removed in the finally on EVERY exit
// path, so it is visible only while the video is actually
// coming. Same sendMessage react shape as main.js
// commandReaction, and failure-proof — a reaction error never
// breaks the flow.
async function runVideoFlow(sock, msg, ctx, videoId, info) {
  const userKey = String(ctx.sender || ctx.jid || '')
  if (activeUsers.has(userKey)) {
    return ctx.reply(box('PLEASE WAIT', ['Your previous video is still downloading.']))
  }
  if (activeGlobal >= MAX_GLOBAL) {
    return ctx.reply(box('BUSY', ['Too many downloads right now.', 'Please try again in a moment.']))
  }
  activeUsers.add(userKey)
  activeGlobal++
  const reactKey = msg && msg.key && msg.key.id && msg.key.remoteJid ? { ...msg.key } : null
  const setLoader = async (text) => {
    if (!reactKey) return
    try {
      await sock.sendMessage(reactKey.remoteJid, { react: { text, key: reactKey } })
    } catch {}
  }
  await setLoader('⏳')
  try {
    const meta = info && (info.title || info.thumbnail) ? info : await videoInfo(videoId)
    await sendInfoMessage(sock, msg, ctx, videoId, meta)
    try {
      await ctx.reply(`⏳ *Downloading…* fetching your video in *360p*, please wait.`)
    } catch {}
    let sent = false
    for (const quality of QUALITIES) {
      try {
        sent = await attemptSend(sock, msg, ctx, quality, videoId, meta)
        break
      } catch (e) {
        console.error(`[video] ${quality}p attempt failed for ${videoId}:`, e.message)
      }
    }
    if (!sent) {
      await ctx.reply(box('ERROR', [
        'Could not fetch that video right now.',
        'Please try again in a moment.',
      ]))
    }
  } catch (e) {
    console.error('[video] download failed:', e.message)
    try {
      await ctx.reply(box('ERROR', [
        'Could not fetch that video right now.',
        'Please try again in a moment.',
      ]))
    } catch {}
  } finally {
    await setLoader('')
    activeUsers.delete(userKey)
    activeGlobal--
  }
}

module.exports = {
  commands: [
    {
      pattern: 'video',
      aliases: ['ytv', 'ytvideo'],
      fromMe: false,
      desc: 'download a YouTube video — sent automatically in 360p',
      usage: '.video <name or YouTube link>',
      type: 'download',
      handler: async (sock, msg, args, ctx) => {
        try {
          const text = String(args || '').trim()
          if (!text) {
            return ctx.reply(box('VIDEO', [
              'Usage: *.video <name or YouTube link>*',
              '',
              'Example: .video shape of you',
              'Example: .video https://youtu.be/…',
              '',
              'The video is sent automatically in 360p.',
            ]))
          }

          // Leftover typed form from the old picker cards:
          // .video <quality> <videoId> — the quality choice is
          // gone (owner order 2026-12-05); treat it as a plain
          // request for that video and run the auto 360p flow.
          const pick = text.match(/^(\d{3,4})\s+([A-Za-z0-9_-]{11})$/)
          if (pick) {
            return runVideoFlow(sock, msg, ctx, pick[2], null)
          }

          // Link form.
          const directId = extractVideoId(text)
          if (directId) {
            const info = await videoInfo(directId)
            return runVideoFlow(sock, msg, ctx, directId, info)
          }

          // Name form: search via the YTM API (reliable from
          // the dyno); yt-search only as a last resort.
          console.log('[video] search:', text)
          let hit = null
          try { hit = await searchYtm(text) } catch (e) { console.error('[video] ytm search failed:', e.message) }
          console.log('[video] search hit:', hit ? hit.videoId : 'none')
          if (!hit) {
            try {
              const res = await yts(text)
              const v = (res && res.videos && res.videos[0]) || null
              if (v && v.videoId) {
                hit = {
                  videoId: v.videoId,
                  title: v.title || '',
                  thumbnail: v.thumbnail || v.image || '',
                  subtitle: '',
                  duration: v.timestamp || '',
                  author: v.author ? v.author.name : '',
                }
              }
            } catch {}
          }
          if (!hit) {
            return ctx.reply(box('NOT FOUND', ['No video found for that name.', 'Try a different name or send the link.']))
          }
          return runVideoFlow(sock, msg, ctx, hit.videoId, hit)
        } catch (e) {
          console.error('[video] handler failed:', e.message)
          return ctx.reply(box('ERROR', ['Something went wrong while finding that video.', 'Please try again in a moment.']))
        }
      },
    },
  ],
}
