'use strict'

/*
 * AHMED XMD — play2 song downloader plugin.
 * .play2 downloads YouTube audio (MP3) via the X CASPER YouTube
 * Music API (https://ytm.xcasper.space) — free, no key. Search and
 * the info card come from yt-search; the API streams the full MP3.
 * Production shape (ChatGPT recheck 2026-11-26): stream to a temp
 * file with the size cap enforced while streaming, validate the
 * MP3 signature, one controlled retry, an alternative result is
 * only used when its title matches, 1 download per user / 2
 * globally, temp file always cleaned up. Every failure ends in an
 * honest reply — this handler never throws.
 */

const axios = require('axios')
const yts = require('yt-search')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { pipeline } = require('stream/promises')
const { Transform } = require('stream')

const CASPER_BASE = 'https://ytm.xcasper.space'
const UA = { 'User-Agent': 'AHMEDXMD/1.0' }
const MAX_BYTES = 20 * 1024 * 1024 // 20 MB cap
const MIN_BYTES = 50 * 1024 // anything smaller is not a real song
const MAX_SECONDS = 15 * 60 // 15 minute track cap
const MAX_GLOBAL = 2

let activeGlobal = 0
const activeUsers = new Set()

// AHMED XMD styled box (same house style as the other plugins-xmd).
function xmdBox(title, lines) {
  return `╭━━〔 *AHMED XMD* 〕━━╮\n│ ${title}\n│\n${lines.map((l) => `│ ${l}`).join('\n')}\n╰━━━━━━━━━━━━━━╯`
}

// House typography (same bold-sans as the menu in core.js).
function boldSans(str) {
  return [...String(str)]
    .map((ch) => {
      const c = ch.codePointAt(0)
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d5d4 + c - 65)
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d5ee + c - 97)
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ec + c - 48)
      return ch
    })
    .join('')
}

// Serif-bold (the menu's section headers, e.g. 𝐒𝐘𝐒𝐓𝐄𝐌 𝐈𝐍𝐅𝐎).
const SC_MAP = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function boldSerif(str) {
  return [...String(str)]
    .map((ch) => {
      const c = ch.codePointAt(0)
      if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) return SC_MAP[String.fromCharCode(c).toUpperCase()]
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ce + c - 48)
      return ch
    })
    .join('')
}

// Menu-style card: banner box + section box + footer (core.js menu).
function menuCard(botName, section, rows) {
  const title = `✨ ${boldSans(String(botName || 'AHMED XMD').toUpperCase())} ✨`
  const titleLen = [...title].length
  const bannerMid =
    '┃' + ' '.repeat(6) + title + ' '.repeat(Math.max(0, 28 - 6 - titleLen)) + '┃'
  return [
    '┏━━━━━━━━━━━━━━━━━━━━━━━━┓',
    bannerMid,
    '┗━━━━━━━━━━━━━━━━━━━━━━━━┛',
    '',
    `┌──── *${boldSerif(section)}* ────┐`,
    ...rows,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
    '',
    '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !',
  ].join('\n')
}

function extractVideoId(url) {
  return String(url || '').match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i)?.[1] || null
}

function safeFileName(name) {
  return String(name || 'song').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80) || 'song'
}

// A real MP3 starts with an ID3 tag or an MPEG audio frame sync.
function looksLikeMp3(buf) {
  if (!buf || buf.length < 3) return false
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true // "ID3"
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true // frame sync
  return false
}

// Stream the MP3 to a temp file, enforcing the cap on actual bytes.
async function downloadFromCasper(videoId, filePath) {
  const res = await axios.get(`${CASPER_BASE}/api/download/${videoId}`, {
    responseType: 'stream',
    timeout: 120000,
    maxRedirects: 5,
    headers: UA,
    validateStatus: (s) => s === 200,
  })
  let received = 0
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      received += chunk.length
      if (received > MAX_BYTES) return cb(new Error('audio too large'))
      cb(null, chunk)
    },
  })
  await pipeline(res.data, counter, fs.createWriteStream(filePath))
  if (received < MIN_BYTES) throw new Error(`audio too small (${received} bytes)`)
  const head = Buffer.alloc(3)
  const fd = fs.openSync(filePath, 'r')
  try {
    fs.readSync(fd, head, 0, 3, 0)
  } finally {
    fs.closeSync(fd)
  }
  if (!looksLikeMp3(head)) throw new Error('response was not an MP3')
  return received
}

// Casper search: first video result { id, title } or null.
async function casperSearchTop(query) {
  const res = await axios.get(`${CASPER_BASE}/api/search`, {
    params: { q: query },
    timeout: 30000,
    headers: UA,
  })
  const results = res?.data?.results || []
  const hit = results.find((r) => r && r.type === 'video' && r.id)
  return hit ? { id: hit.id, title: hit.title || '' } : null
}

// Loose title match: same song, allowing punctuation/extra words.
function titlesMatch(a, b) {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const na = norm(a)
  const nb = norm(b)
  if (!na || !nb) return false
  if (na === nb || na.includes(nb) || nb.includes(na)) return true
  const wa = new Set(na.split(' '))
  const wb = new Set(nb.split(' '))
  const shared = [...wa].filter((w) => wb.has(w)).length
  return shared >= Math.min(wa.size, wb.size) * 0.6 && shared >= 2
}

module.exports = {
  commands: [
    {
      pattern: 'play2',
      aliases: [],
      fromMe: false,
      desc: 'download YouTube audio (MP3) — .play2 <name or YouTube link>',
      usage: '.play2 <song name or YouTube link>',
      type: 'download',
      handler: async (sock, msg, args, ctx) => {
        const userKey = String(ctx.sender || msg?.key?.participant || ctx.jid || '')
        let filePath = null
        let counted = false
        try {
          const text = (args || '').trim()
          if (!text) {
            return ctx.reply(xmdBox('🎵 *PLAY2*', ['Usage: .play2 <song name or YouTube link>']))
          }

          if (activeUsers.has(userKey)) {
            return ctx.reply(xmdBox('⏳ *PLEASE WAIT*', ['Your previous download is still running.']))
          }
          if (activeGlobal >= MAX_GLOBAL) {
            return ctx.reply(xmdBox('⏳ *BUSY*', ['Too many downloads right now.', 'Please try again in a moment.']))
          }

          const isUrl = text.includes('youtube.com') || text.includes('youtu.be')
          let video = null
          let videoId = null

          if (isUrl) {
            videoId = extractVideoId(text)
            video = { url: text, title: text }
            try {
              if (videoId) {
                const info = await yts({ videoId })
                if (info?.title) {
                  video = {
                    url: text,
                    title: info.title,
                    thumbnail: info.thumbnail,
                    timestamp: info.timestamp,
                    seconds: info.seconds,
                    author: info.author,
                  }
                }
              }
            } catch {}
          } else {
            // Search via the Casper YTM API — yt-search dies on
            // Heroku dynos ("Parse Error: Header overflow", proven
            // in the .play2 log 2026-12-03).
            const sres = await axios.get(`${CASPER_BASE}/api/search`, {
              params: { q: text },
              timeout: 30000,
              headers: UA,
            }).catch(() => null)
            const top = sres?.data?.topResult
            const hit = (top && top.videoId)
              ? { id: top.videoId, title: top.title, thumbnail: top.thumbnail, author: top.subtitle }
              : (() => { const r = (sres?.data?.results || []).find((x) => x && x.type === 'video' && x.id); return r ? { id: r.id, title: r.title } : null })()
            if (!hit) {
              return ctx.reply(xmdBox('❌ *NOT FOUND*', ['No results found for that name.']))
            }
            video = { url: `https://youtu.be/${hit.id}`, title: hit.title || text, thumbnail: hit.thumbnail || null, author: hit.author || '' }
            videoId = hit.id
          }

          if (!videoId) {
            return ctx.reply(xmdBox('❌ *ERROR*', ['Could not read the video ID for that song.']))
          }

          const seconds = video.seconds || video.duration?.seconds || 0
          if (seconds && seconds > MAX_SECONDS) {
            return ctx.reply(xmdBox('❌ *TOO LONG*', ['This track is longer than 15 minutes.', 'Please pick a shorter one.']))
          }

          // Info card in the full menu style (owner's order).
          const artist = video.author?.name || video.author || ''
          const caption = menuCard(ctx.session?.settings?.botName, 'PLAY2', [
            `│ 🎧 *Title:* ${video.title || text}`,
            ...(artist ? [`│ 👤 *Artist:* ${artist}`] : []),
            `│ ⏱️ *Duration:* ${video.timestamp || video.duration?.timestamp || 'Unknown'}`,
            '│ ⏳ *Status:* Downloading...',
          ])
          if (video.thumbnail) {
            await sock.sendMessage(ctx.jid, { image: { url: video.thumbnail }, caption }, { quoted: msg })
          } else {
            await ctx.reply(caption)
          }

          activeUsers.add(userKey)
          activeGlobal++
          counted = true

          filePath = path.join(os.tmpdir(), `xmd-play2-${videoId}-${Date.now()}.mp3`)

          // Download; one retry on the same id for transient failures,
          // then a title-matched alternative result only.
          let ok = false
          try {
            await downloadFromCasper(videoId, filePath)
            ok = true
          } catch (e1) {
            console.error('[PLAY2] download failed:', e1?.message || e1)
            try {
              await downloadFromCasper(videoId, filePath)
              ok = true
            } catch (e2) {
              console.error('[PLAY2] retry failed:', e2?.message || e2)
              try {
                const alt = await casperSearchTop(video.title || text)
                if (alt && alt.id !== videoId && titlesMatch(alt.title, video.title || text)) {
                  await downloadFromCasper(alt.id, filePath)
                  ok = true
                }
              } catch (e3) {
                console.error('[PLAY2] fallback failed:', e3?.message || e3)
              }
            }
          }

          if (!ok) {
            return ctx.reply(
              xmdBox('❌ *DOWNLOAD FAILED*', [
                "Sorry, I couldn't download this song right now.",
                'The audio service may be temporarily unavailable.',
                'Please try again in a few minutes.',
              ])
            )
          }

          // NOTE: rc14's getStream cannot take a bare fs.ReadStream
          // (throws reading 'toString') — send a Buffer instead.
          const audioBuf = fs.readFileSync(filePath)
          await sock.sendMessage(
            ctx.jid,
            {
              audio: audioBuf,
              mimetype: 'audio/mpeg',
              fileName: `${safeFileName(video.title)}.mp3`,
              ptt: false,
            },
            { quoted: msg }
          )
        } catch (err) {
          console.error('[PLAY2] handler error:', err?.message || err)
          try {
            await ctx.reply(
              xmdBox('❌ *DOWNLOAD FAILED*', [
                "Sorry, I couldn't download this song right now.",
                'Please try again in a few minutes.',
              ])
            )
          } catch {}
        } finally {
          if (counted) {
            activeUsers.delete(userKey)
            activeGlobal = Math.max(0, activeGlobal - 1)
          }
          if (filePath) {
            try {
              fs.unlinkSync(filePath)
            } catch {}
          }
        }
      },
    },
  ],
}
