'use strict'

/*
 * AHMED XMD — extended media tools plugin (batch: mediax).
 * .take renames a sticker's pack (Ahmed's EXIF, or a custom name).
 * .tg pulls a Telegram sticker pack into the current chat through
 * the Bot API (token: TG_BOT_TOKEN env — never stored in code).
 * .url uploads replied media to Catbox and returns the direct link.
 * Every sticker sent here carries Ahmed's EXIF (lib/webpExif).
 */

const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const { injectStickerExif, STICKER_EXIF_META } = require('../lib/webpExif')
const toolsPlugin = require('./tools')

const videoToSticker = toolsPlugin._internals?.videoToSticker
const audioFilterToMp3 = toolsPlugin._internals?.audioFilterToMp3
const ffmpegConvert = toolsPlugin._internals?.ffmpegConvert
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const safe = (fn) => async (sock, msg, args, ctx) => {
  try {
    await fn(sock, msg, args, ctx)
  } catch {
    await ctx.reply('❌ Something went wrong — please try again.').catch(() => {})
  }
}

/**
 * Shared builder for the voice-effect commands: reply to an audio /
 * voice message → download → ffmpeg filter → send back as audio.
 */
function voiceEffect(pattern, filter, label) {
  return {
    pattern,
    fromMe: false,
    desc: `${label} voice effect (reply to an audio or voice message)`,
    usage: `.${pattern} — reply to an audio or voice message`,
    type: 'tools',
    handler: safe(async (sock, msg, args, ctx) => {
      const q = ctx.quoted()
      if (!q) return ctx.reply(`❌ *Use:* .${pattern} — reply to an audio or voice message`)
      const qm = ctx.unwrap(q)
      if (getContentType(qm) !== 'audioMessage') {
        return ctx.reply(`❌ *Use:* .${pattern} — reply to an *audio or voice* message`)
      }
      if (!audioFilterToMp3) return ctx.reply('❌ Audio tools are unavailable right now.')
      const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
      if (!buf) return ctx.reply('❌ Failed to download that audio.')
      const out = await audioFilterToMp3(buf, filter).catch(() => null)
      if (!out) return ctx.reply('❌ Could not apply that effect. Try a shorter audio.')
      await sock.sendMessage(
        ctx.jid,
        { audio: out, mimetype: 'audio/mpeg', fileName: `ahmed-xmd-${pattern}.mp3` },
        { quoted: msg }
      )
    }),
  }
}

/** "90" or "1:30" → seconds (null when unparsable). */
function parseTimeSec(s) {
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s)
  const m = /^(\d+):([0-5]?\d)$/.exec(s)
  if (m) return Number(m[1]) * 60 + Number(m[2])
  return null
}

/**
 * Shared builder for the video editors: reply to a VIDEO (or send
 * one with the command) → ffmpeg via tools' ffmpegConvert → video
 * back. buildArgs(args) returns { args } or { error }.
 */
function videoEdit(pattern, desc, usage, buildArgs) {
  return {
    pattern,
    fromMe: false,
    desc,
    usage,
    type: 'tools',
    handler: safe(async (sock, msg, args, ctx) => {
      const q = ctx.quoted()
      const target = q || msg
      const tm = ctx.unwrap(target)
      if (getContentType(tm) !== 'videoMessage') {
        return ctx.reply(`❌ *Use:* .${pattern} — reply to a *video*`)
      }
      const built = buildArgs((args || '').trim())
      if (built.error) return ctx.reply(built.error)
      const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
      if (!buf) return ctx.reply('❌ Failed to download that video.')
      if (!ffmpegConvert) return ctx.reply('❌ Video tools are unavailable right now.')
      const out = await ffmpegConvert(buf, built.args).catch(() => null)
      if (!out) return ctx.reply('❌ Could not process that video.')
      await sock.sendMessage(ctx.jid, { video: out }, { quoted: msg })
    }),
  }
}

function exifOrOriginal(buf, meta) {
  try {
    return injectStickerExif(buf, meta)
  } catch {
    return buf // never fail the send over EXIF
  }
}

async function fetchWithTimeout(url, options = {}, timeout = 30000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    return await fetch(url, { ...options, signal: ctrl.signal })
  } finally {
    clearTimeout(t)
  }
}

const TG_PACK_RE = /(?:https?:\/\/)?t\.me\/addstickers\/([A-Za-z0-9_]+)/i

module.exports = {
  commands: [
    {
      pattern: 'take',
      fromMe: false,
      desc: 'rename a sticker\u2019s pack — .take [name] (reply to a sticker)',
      usage: '.take [pack name] — reply to a sticker; no name = Ahmed\u2019s pack name',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .take [name] — reply to a sticker.')
        const qm = ctx.unwrap(q)
        if (getContentType(qm) !== 'stickerMessage') {
          return ctx.reply('❌ *Use:* .take [name] — reply to a *sticker*.')
        }
        const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that sticker.')
        const name = (args || '').trim() || STICKER_EXIF_META.packName
        const out = exifOrOriginal(buf, {
          packId: 'ahmedxmd.sticker.maker',
          packName: name,
          publisher: 'AHMED XMD',
          emojis: ['🔥'],
        })
        await sock.sendMessage(ctx.jid, { sticker: out }, { quoted: msg })
      },
    },
    {
      pattern: 'tg',
      fromMe: false,
      desc: 'send a Telegram sticker pack here. .tg <t.me/addstickers/... link>',
      usage: '.tg <pack link> — or reply to a message containing the pack link',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const token = process.env.TG_BOT_TOKEN
        if (!token) return ctx.reply('❌ Telegram is not configured on this bot')
        const m = TG_PACK_RE.exec(args || '') || TG_PACK_RE.exec(ctx.quotedText || '')
        if (!m) {
          return ctx.reply('❌ *Use:* .tg <t.me/addstickers/pack link> — or reply to a message containing the link')
        }
        const packName = m[1]
        const api = `https://api.telegram.org/bot${token}`
        await ctx.reply(`⏳ Fetching pack ${packName}…`)

        let stickers = null
        try {
          const res = await fetchWithTimeout(
            `${api}/getStickerSet?name=${encodeURIComponent(packName)}`
          )
          const data = await res.json()
          if (data?.ok && Array.isArray(data.result?.stickers)) stickers = data.result.stickers
        } catch {}
        if (!stickers) return ctx.reply('❌ Could not fetch that pack. Check the link and try again.')
        if (!stickers.length) return ctx.reply('❌ That pack is empty.')

        let sent = 0
        let skippedTgs = 0
        let failed = 0
        for (const st of stickers) {
          try {
            if (st.is_animated) {
              skippedTgs++ // .tgs (Lottie) cannot be converted
              continue
            }
            const infoRes = await fetchWithTimeout(
              `${api}/getFile?file_id=${encodeURIComponent(st.file_id)}`
            )
            const info = await infoRes.json()
            const filePath = info?.result?.file_path
            if (!filePath) {
              failed++
              continue
            }
            const fileRes = await fetchWithTimeout(
              `https://api.telegram.org/file/bot${token}/${filePath}`,
              {},
              60000
            )
            if (!fileRes.ok) {
              failed++
              continue
            }
            let buf = Buffer.from(await fileRes.arrayBuffer())
            if (st.is_video) {
              if (!videoToSticker) {
                failed++
                continue
              }
              buf = await videoToSticker(buf).catch(() => null)
              if (!buf) {
                failed++
                continue
              }
            }
            const out = exifOrOriginal(buf, {
              packId: 'ahmedxmd.sticker.telegram',
              packName: STICKER_EXIF_META.packName,
              publisher: 'AHMED XMD',
              emojis: ['🔥'],
            })
            const okSend = await sock
              .sendMessage(ctx.jid, { sticker: out })
              .then(() => true)
              .catch(() => false)
            if (okSend) sent++
            else failed++
          } catch {
            failed++
          }
          await sleep(1200)
        }

        let out = `✅ Pack sent — ${sent} stickers`
        if (skippedTgs) out += `\n◦ ${skippedTgs} skipped (animated format not supported)`
        if (failed) out += `\n◦ ${failed} could not be sent`
        await ctx.reply(out)
      },
    },
    {
      pattern: 'url',
      fromMe: false,
      desc: 'media → direct Catbox link (reply to an image, video, sticker, audio or GIF)',
      usage: '.url — reply to an image, video, sticker, audio or GIF',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        const t = getContentType(tm)
        const TYPES = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage']
        if (!TYPES.includes(t)) {
          return ctx.reply('❌ *Use:* .url — reply to an image, video, sticker, audio or GIF')
        }
        const inner = tm[t] || {}
        const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that media.')

        const mime = String(inner.mimetype || 'application/octet-stream').split(';')[0].trim()
        let ext = (mime.split('/')[1] || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
        if (ext === 'jpeg') ext = 'jpg'
        if (!ext) ext = 'bin'

        const upload = async () => {
          const form = new FormData()
          form.append('reqtype', 'fileupload')
          form.append('fileToUpload', new Blob([buf], { type: mime }), `file.${ext}`)
          return fetchWithTimeout('https://catbox.moe/user/api.php', { method: 'POST', body: form }, 60000)
        }

        let link = null
        try {
          let res = null
          try {
            res = await upload()
          } catch {
            res = await upload() // one retry, network failures only
          }
          if (!res || !res.ok) throw new Error('bad status')
          const text = (await res.text()).trim()
          if (!/^https:\/\//i.test(text)) throw new Error('no url')
          link = text
        } catch {
          return ctx.reply('❌ Upload failed — Catbox did not return a link. Please try again.')
        }
        await ctx.replyLink(`🔗 *Your link:*\n${link}`)
      },
    },
    videoEdit(
      'vtrim',
      'trim a video — .vtrim <start> <end> in seconds (reply to a video)',
      '.vtrim <startSec> <endSec> — reply to a video',
      (a) => {
        const parts = a.split(/\s+/).filter(Boolean)
        const start = parts.length === 2 ? parseTimeSec(parts[0]) : null
        const end = parts.length === 2 ? parseTimeSec(parts[1]) : null
        if (start == null || end == null || end <= start) {
          return { error: '❌ *Use:* .vtrim <startSec> <endSec>\n◦ *Example:* .vtrim 5 12' }
        }
        return { args: ['-ss', String(start), '-to', String(end), '-c:v', 'libx264', '-c:a', 'aac'] }
      }
    ),
    videoEdit(
      'vrotate',
      'rotate a video 90° (reply to a video)',
      '.vrotate — reply to a video',
      () => ({ args: ['-vf', 'transpose=1', '-c:v', 'libx264', '-c:a', 'aac'] })
    ),
    videoEdit(
      'vreverse',
      'reverse a video (reply to a video)',
      '.vreverse — reply to a video',
      () => ({ args: ['-vf', 'reverse', '-af', 'areverse', '-c:v', 'libx264', '-c:a', 'aac'] })
    ),
    videoEdit(
      'vcompress',
      'compress a video — max 480p (reply to a video)',
      '.vcompress — reply to a video',
      () => ({
        args: [
          '-vf', "scale=-2:'min(480,ih)'",
          '-c:v', 'libx264', '-crf', '28',
          '-c:a', 'aac', '-b:a', '96k',
        ],
      })
    ),
    {
      pattern: 'vnote',
      fromMe: false,
      desc: 'video → round video note (reply to a video)',
      usage: '.vnote — reply to a video',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        if (getContentType(tm) !== 'videoMessage') {
          return ctx.reply('❌ *Use:* reply to a video with .vnote')
        }
        const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that video.')
        if (!ffmpegConvert) return ctx.reply('❌ Video tools are unavailable right now.')
        // Video notes are square: center-crop to 1:1, 480×480, max 60s.
        const out = await ffmpegConvert(buf, [
          '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=480:480",
          '-t', '60',
          '-c:v', 'libx264',
          '-c:a', 'aac',
          '-movflags', '+faststart',
        ]).catch(() => null)
        if (!out) return ctx.reply('❌ Could not convert that video.')
        await sock.sendMessage(ctx.jid, { video: out, ptv: true }, { quoted: msg })
      }),
    },
    voiceEffect('bass', 'bass=g=15', 'Bass boost'),
    voiceEffect('deep', 'asetrate=44100*0.72,aresample=44100,atempo=1.15', 'Deep voice'),
    voiceEffect('fast', 'atempo=1.6', 'Fast voice'),
    voiceEffect('slow', 'atempo=0.55', 'Slow voice'),
    voiceEffect('robot', 'vibrato=f=28:d=0.6,atempo=1.0', 'Robot voice'),
  ],
}
