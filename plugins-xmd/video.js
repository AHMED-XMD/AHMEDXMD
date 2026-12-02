// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/video.js
// ============================================================
'use strict'

/*
 * .video — YouTube video downloader with quality buttons.
 * (Owner order 2026-12-02: user types .video <name or link>,
 * the bot finds the video and sends the 3 resolutions —
 * 360p / 720p / 1080p — as BUTTONS; the user taps one and the
 * bot brings that quality.)
 *
 * Flow:
 *  1. .video <name>     → X CASPER YouTube Music search API,
 *     top result. (yt-search is broken on Heroku dynos —
 *     YouTube answers with oversized headers, "Header
 *     overflow", proven on a one-off dyno 2026-12-02; it is
 *     kept only as a last-resort fallback.)
 *     .video <yt link>  → that video.
 *     Both send an interactive card (native-flow buttons, the
 *     carouselx.js construction) with the thumbnail and 3
 *     quick-reply buttons whose ids are ".video <quality>
 *     <videoId>", so a tap re-enters this command through the
 *     normal dispatch (main.js maps the button response to the
 *     message body). A hydrated template was tried first: the
 *     relay succeeded but the message never rendered on the
 *     owner's phone (2026-12-02), so that format is not used.
 *  2. .video <quality> <videoId> → resolve a direct file via
 *     the X CASPER apiz "yt" downloader (live-tested 2026-12-02:
 *     formats 360/720/1080 all returned working links) and send
 *     the video. Files too big for WhatsApp's video player are
 *     sent as a DOCUMENT instead (owner order 2026-12-02), and
 *     only truly huge files fall back to a download link, so
 *     the dyno never chokes.
 *
 * Every failure ends in a clean English card — never throws,
 * never shows a raw error (owner NO-ERROR rule).
 */

const yts = require('yt-search')
const { generateWAMessageFromContent, generateWAMessageContent, proto } = require('@whiskeysockets/baileys')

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

// Send the quality-picker card (thumbnail + 3 buttons). Falls
// back to a plain text card when the template cannot be built,
// so the user always gets a working way to pick a quality.
async function sendQualityCard(sock, msg, ctx, videoId, info) {
  const prefix = ctx.prefix || '.'
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`
  const title = (info.title || 'YouTube Video').slice(0, 72)
  const lines = [
    `*Title:* ${title}`,
    ...(info.subtitle ? [`${info.subtitle}`] : []),
    ...(info.duration ? [`*Duration:* ${info.duration}`] : []),
    ...(info.author ? [`*Channel:* ${info.author}`] : []),
    '',
    'Choose a quality below 👇',
  ]
  try {
    // Interactive (native flow) buttons — the modern WhatsApp
    // construction. The first version used a hydrated template:
    // the relay succeeded (logs proved it, twice) but the
    // message never rendered on the owner's phone (2026-12-02),
    // so the legacy template format is abandoned here.
    let headerImage = null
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
        const content = await withTimeout(
          generateWAMessageContent({ image: imgBuf }, { upload: sock.waUploadToServer }),
          10000,
          'prepare media'
        )
        if (content && content.imageMessage) headerImage = content.imageMessage
      } catch (e) {
        console.error('[video] thumbnail skipped:', e.message)
      }
    }
    const waMsg = generateWAMessageFromContent(
      ctx.jid,
      {
        viewOnceMessage: {
          message: {
            messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
            interactiveMessage: proto.Message.InteractiveMessage.fromObject({
              body: { text: box('VIDEO', lines) },
              footer: { text: 'AHMED XMD' },
              header: headerImage
                ? { title: '', subtitle: '', imageMessage: headerImage, hasMediaAttachment: true }
                : { title: '', subtitle: '', hasMediaAttachment: false },
              nativeFlowMessage: {
                buttons: QUALITIES.map((q) => ({
                  name: 'quick_reply',
                  buttonParamsJson: JSON.stringify({
                    display_text: `📺 ${q}p`,
                    id: `${prefix}video ${q} ${videoId}`,
                  }),
                })),
                messageParamsJson: '{}',
              },
            }),
          },
        },
      },
      { quoted: msg }
    )
    await withTimeout(
      sock.relayMessage(ctx.jid, waMsg.message, {
        messageId: waMsg.key.id,
        additionalNodes: [
          {
            tag: 'biz',
            attrs: {},
            content: [
              {
                tag: 'interactive',
                attrs: { type: 'native_flow', v: '1' },
                content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }],
              },
            ],
          },
        ],
      }),
      15000,
      'relay card'
    )
    console.log('[video] quality card sent (interactive) for', videoId)
    prewarm(videoId)
    return true
  } catch (e) {
    console.error('[video] interactive card failed, falling back:', e.message)
  }
  await ctx.reply(
    box('VIDEO', [
      `*Title:* ${title}`,
      ...(info.duration ? [`*Duration:* ${info.duration}`] : []),
      '',
      'Reply with one of these:',
      `${prefix}video 360 ${videoId}`,
      `${prefix}video 720 ${videoId}`,
      `${prefix}video 1080 ${videoId}`,
      '',
      `🔗 ${watchUrl}`,
    ])
  )
  return false
}

// The X CASPER resolver generates a video's file on the FIRST
// request for it — that first generation can take longer than
// 90s (the owner's first tap died exactly there, 2026-12-02),
// while later requests for the same video answer in seconds.
// So: resolved links are cached, the card pre-warms 360/720 in
// the background, and a tap retries once before giving up.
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

function prewarm(videoId) {
  for (const q of [360, 720]) {
    resolveFile(videoId, q).catch(() => {})
  }
}

async function downloadAndSend(sock, msg, ctx, quality, videoId) {
  const userKey = String(ctx.sender || ctx.jid || '')
  if (activeUsers.has(userKey)) {
    return ctx.reply(box('PLEASE WAIT', ['Your previous video is still downloading.']))
  }
  if (activeGlobal >= MAX_GLOBAL) {
    return ctx.reply(box('BUSY', ['Too many downloads right now.', 'Please try again in a moment.']))
  }
  activeUsers.add(userKey)
  activeGlobal++
  try {
    await ctx.reply(box('DOWNLOADING', [`Fetching your video in *${quality}p*…`, 'This can take a little while.']))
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

    const info = await videoInfo(videoId)
    const caption = box('VIDEO', [
      `*Title:* ${(info.title || 'YouTube Video').slice(0, 72)}`,
      `*Quality:* ${quality}p`,
    ])
    const fileName = `${(info.title || 'video').replace(/[\\/:*?"<>|]/g, '').slice(0, 40) || 'video'}.mp4`
    if (size > MAX_DOC_BYTES) {
      return ctx.reply(box('VIDEO READY', [
        `*Title:* ${(info.title || 'YouTube Video').slice(0, 72)}`,
        `*Quality:* ${quality}p`,
        'This file is too large to send inside WhatsApp.',
        'Download it here:',
        file,
      ]))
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
      return
    }
    await sock.sendMessage(
      ctx.jid,
      { video: { url: file }, caption, mimetype: 'video/mp4', fileName },
      { quoted: msg }
    )
    console.log('[video] sent', `${quality}p`, 'for', videoId)
  } catch (e) {
    console.error('[video] download failed:', e.message)
    await ctx.reply(box('ERROR', [
      `Could not fetch that video in ${quality}p right now.`,
      'Please try another quality, or try again in a moment.',
    ]))
  } finally {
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
      desc: 'download a YouTube video — pick 360p, 720p or 1080p',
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
              'You will get 3 quality buttons:',
              '360p • 720p • 1080p',
            ]))
          }

          // Button tap / typed form: .video <quality> <videoId>
          const pick = text.match(/^(\d{3,4})\s+([A-Za-z0-9_-]{11})$/)
          if (pick && QUALITIES.includes(parseInt(pick[1], 10))) {
            return downloadAndSend(sock, msg, ctx, parseInt(pick[1], 10), pick[2])
          }

          // Link form.
          const directId = extractVideoId(text)
          if (directId) {
            const info = await videoInfo(directId)
            return sendQualityCard(sock, msg, ctx, directId, info)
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
          return sendQualityCard(sock, msg, ctx, hit.videoId, hit)
        } catch (e) {
          console.error('[video] handler failed:', e.message)
          return ctx.reply(box('ERROR', ['Something went wrong while finding that video.', 'Please try again in a moment.']))
        }
      },
    },
  ],
}
