'use strict'

/*
 * AHMED XMD — extended media tools plugin (batch: mediax).
 * .take renames a sticker's pack (Ahmed's EXIF, or a custom name).
 * .tg pulls a Telegram sticker pack into the current chat through
 * the Bot API (token: TG_BOT_TOKEN env — never stored in code).
 * .url uploads replied media to Catbox and returns the direct link.
 * Every sticker sent here carries Ahmed's EXIF (lib/webpExif).
 */

const { downloadMediaMessage, getContentType, generateWAMessageContent, generateWAMessageFromContent, generateMessageIDV2, proto } = require('@whiskeysockets/baileys')
const { injectStickerExif, STICKER_EXIF_META } = require('../lib/webpExif')
const { withMessageSecret } = require('../lib/relay-secret')
const { uploadBuffer, xmdBox, formatBytes, fileNameFor } = require('../lib/upload-host')
const { sendButtons } = require('gifted-btns')
const toolsPlugin = require('./tools')

const videoToSticker = toolsPlugin._internals?.videoToSticker
const audioFilterToMp3 = toolsPlugin._internals?.audioFilterToMp3
const ffmpegConvert = toolsPlugin._internals?.ffmpegConvert
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const Crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const sharp = require('sharp')

// Upstream Baileys rc14 has no 'sticker-pack' media type in its
// Defaults tables, so encryptedStream/waUploadToServer cannot use
// it. Add the two entries (values from WhatsApp's own tables) to
// the SAME module objects the library reads at call time.
try {
  const D = require('@whiskeysockets/baileys/lib/Defaults/index.js')
  if (!D.MEDIA_HKDF_KEY_MAPPING['sticker-pack']) D.MEDIA_HKDF_KEY_MAPPING['sticker-pack'] = 'Sticker Pack'
  if (!D.MEDIA_HKDF_KEY_MAPPING['thumbnail-sticker-pack']) D.MEDIA_HKDF_KEY_MAPPING['thumbnail-sticker-pack'] = 'Sticker Pack Thumbnail'
  if (!D.MEDIA_PATH_MAP['sticker-pack']) D.MEDIA_PATH_MAP['sticker-pack'] = '/mms/sticker-pack'
  if (!D.MEDIA_PATH_MAP['thumbnail-sticker-pack']) D.MEDIA_PATH_MAP['thumbnail-sticker-pack'] = '/mms/thumbnail-sticker-pack'
} catch {}
let _getMediaKeys = null
try {
  _getMediaKeys = require('@whiskeysockets/baileys/lib/Utils/messages-media.js').getMediaKeys
} catch {}

// Encrypt a buffer exactly like Baileys' encryptedStream (AES-256-
// CBC + HMAC-SHA256 truncated to 10 bytes), with an optional fixed
// mediaKey (the pack thumbnail is keyed by the pack's own key).
async function encryptMedia(buf, mediaType, mediaKey) {
  if (!_getMediaKeys) throw new Error('media keys unavailable')
  const key = mediaKey || Crypto.randomBytes(32)
  const { cipherKey, iv, macKey } = await _getMediaKeys(key, mediaType)
  const aes = Crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
  const cipher = Buffer.concat([aes.update(buf), aes.final()])
  const mac = Crypto.createHmac('sha256', macKey).update(iv).update(cipher).digest().subarray(0, 10)
  const enc = Buffer.concat([cipher, mac])
  const encFilePath = path.join(os.tmpdir(), `${mediaType}-${Date.now()}-${Math.floor(Math.random() * 1e6)}-enc`)
  fs.writeFileSync(encFilePath, enc)
  return {
    mediaKey: key,
    fileSha256: Crypto.createHash('sha256').update(buf).digest(),
    fileEncSha256: Crypto.createHash('sha256').update(enc).digest(),
    encFilePath,
    fileLength: buf.length,
  }
}

// Minimal stored (no-compression) ZIP writer — stickers are
// already-compressed WebP, so storing is what the reference
// implementations do too (fflate level 0).
const CRC_TABLE = (() => {
  const t = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function zipStore(entries) {
  const chunks = []
  const central = []
  let offset = 0
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const crc = crc32(e.data)
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0x0800, 6)
    lh.writeUInt16LE(0, 8)
    lh.writeUInt16LE(0, 10)
    lh.writeUInt16LE(0x21, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(e.data.length, 18)
    lh.writeUInt32LE(e.data.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28)
    chunks.push(lh, nameBuf, e.data)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(0x0800, 8)
    ch.writeUInt16LE(0, 10)
    ch.writeUInt16LE(0, 12)
    ch.writeUInt16LE(0x21, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(e.data.length, 20)
    ch.writeUInt32LE(e.data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt32LE(0, 38)
    ch.writeUInt32LE(offset, 42)
    central.push(Buffer.concat([ch, nameBuf]))
    offset += 30 + nameBuf.length + e.data.length
  }
  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...chunks, centralBuf, end])
}

// Send ONE WhatsApp sticker-pack message (up to 60 stickers).
// stickers: [{ buf (webp), isAnimated, emojis }]
async function sendStickerPack(sock, jid, { name, publisher, stickers }) {
  const packId = generateMessageIDV2()
  const entries = []
  const seenFiles = new Set()
  const meta = []
  for (const s of stickers) {
    // Filename MUST be the RFC 4648 base64url of the file's sha256 —
    // WhatsApp verifies pack stickers by this name; any other form
    // makes the client refuse the pack ("could not download").
    const fileName = `${Crypto.createHash('sha256').update(s.buf).digest('base64url')}.webp`
    if (!seenFiles.has(fileName)) {
      seenFiles.add(fileName)
      entries.push({ name: fileName, data: s.buf })
    }
    meta.push({
      fileName,
      mimetype: 'image/webp',
      isAnimated: s.buf.includes('ANIM'),
      emojis: Array.isArray(s.emojis) ? s.emojis : [],
      accessibilityLabel: '',
    })
  }
  const trayIconFileName = `${packId}.webp`
  entries.push({ name: trayIconFileName, data: stickers[0].buf })
  const zipBuffer = zipStore(entries)
  const up = await encryptMedia(zipBuffer, 'sticker-pack')
  let upRes
  try {
    upRes = await sock.waUploadToServer(up.encFilePath, {
      fileEncSha256B64: up.fileEncSha256.toString('base64'),
      mediaType: 'sticker-pack',
    })
  } finally {
    fs.unlink(up.encFilePath, () => {})
  }
  const obj = {
    name,
    publisher,
    stickerPackId: packId,
    packDescription: '',
    stickerPackOrigin: 2, // USER_CREATED
    stickerPackSize: zipBuffer.length,
    stickers: meta,
    fileSha256: up.fileSha256,
    fileEncSha256: up.fileEncSha256,
    mediaKey: up.mediaKey,
    directPath: upRes.directPath,
    fileLength: zipBuffer.length,
    mediaKeyTimestamp: Math.floor(Date.now() / 1000),
    trayIconFileName,
  }
  // Tray thumbnail (252x252 JPEG, keyed by the pack's mediaKey) —
  // optional: the pack still sends if this fails.
  try {
    let thumb
    try {
      thumb = await sharp(stickers[0].buf).resize(252, 252).jpeg().toBuffer()
    } catch {
      thumb = stickers[0].buf
    }
    const tUp = await encryptMedia(thumb, 'thumbnail-sticker-pack', up.mediaKey)
    try {
      const tRes = await sock.waUploadToServer(tUp.encFilePath, {
        fileEncSha256B64: tUp.fileEncSha256.toString('base64'),
        mediaType: 'thumbnail-sticker-pack',
      })
      obj.thumbnailDirectPath = tRes.directPath
      obj.thumbnailSha256 = tUp.fileSha256
      obj.thumbnailEncSha256 = tUp.fileEncSha256
      obj.thumbnailHeight = 252
      obj.thumbnailWidth = 252
      obj.imageDataHash = Crypto.createHash('sha256').update(thumb).digest('base64')
    } finally {
      fs.unlink(tUp.encFilePath, () => {})
    }
  } catch {}
  // TEMP pack debug (test build only — remove before fleet rollout)
  console.log('[PACKDBG]', JSON.stringify({
    name,
    stickers: meta.length,
    zipBytes: zipBuffer.length,
    directPath: obj.directPath,
    mediaUrl: upRes.mediaUrl || null,
    mediaKey: Buffer.from(up.mediaKey).toString('base64'),
    fileSha256: Buffer.from(up.fileSha256).toString('base64'),
    fileEncSha256: Buffer.from(up.fileEncSha256).toString('base64'),
    thumbPath: obj.thumbnailDirectPath || null,
  }))
  const waMsg = generateWAMessageFromContent(
    jid,
    { stickerPackMessage: proto.Message.StickerPackMessage.fromObject(obj) },
    { userJid: sock.user?.id }
  )
  withMessageSecret(waMsg.message) // relay visibility fix 2026-12-05 (lib/relay-secret.js)
  await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id })
}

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

/** Video buffer → its audio track as ogg/opus (voice-note format). */
async function extractVoiceOgg(buf) {
  const fs = require('fs')
  const os = require('os')
  const path = require('path')
  const { execFile } = require('child_process')
  let ffmpegPath
  try {
    ffmpegPath = require('@ffmpeg-installer/ffmpeg').path
  } catch {
    return null
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmd-vsticker-'))
  const inFile = path.join(dir, 'in.bin')
  const outFile = path.join(dir, 'out.ogg')
  try {
    fs.writeFileSync(inFile, buf)
    await new Promise((resolve, reject) => {
      execFile(
        ffmpegPath,
        ['-y', '-i', inFile, '-vn', '-c:a', 'libopus', '-b:a', '32k', '-ar', '48000', '-ac', '1', outFile],
        { timeout: 60000 },
        (e) => (e ? reject(e) : resolve())
      )
    })
    if (fs.existsSync(outFile)) {
      const out = fs.readFileSync(outFile)
      if (out.length) return out
    }
    return null
  } catch {
    return null
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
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
      pattern: 'tgs',
      fromMe: true,
      desc: 'send a FULL Telegram sticker pack here as a WhatsApp sticker pack (owner)',
      usage: '.tgs <pack link> — or reply to a message containing the pack link',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const token = process.env.TG_BOT_TOKEN
        if (!token) return ctx.reply('❌ Telegram is not configured on this bot')
        const m = TG_PACK_RE.exec(args || '') || TG_PACK_RE.exec(ctx.quotedText || '')
        if (!m) {
          return ctx.reply('❌ *Use:* .tgs <t.me/addstickers/pack link> — or reply to a message containing the link')
        }
        if (ctx.session._tgsRunning) return ctx.reply('⏳ A pack is already being sent — let it finish first.')
        const packName = m[1]
        const api = `https://api.telegram.org/bot${token}`
        let setData = null
        try {
          const res = await fetchWithTimeout(
            `${api}/getStickerSet?name=${encodeURIComponent(packName)}`
          )
          const data = await res.json()
          if (data?.ok && Array.isArray(data.result?.stickers)) setData = data.result
        } catch {}
        if (!setData) return ctx.reply('❌ Could not fetch that pack. Check the link and try again.')
        const stickers = setData.stickers
        if (!stickers.length) return ctx.reply('❌ That pack is empty.')
        // Hard cap (ChatGPT recheck 2026-11-26): oversized packs are
        // refused openly, never silently truncated.
        if (stickers.length > 120) {
          return ctx.reply(`❌ This pack is too large (${stickers.length} stickers) — the limit is 120 stickers per request.`)
        }
        ctx.session._tgsRunning = true
        const title = setData.title || packName
        await ctx.reply(`📦 *${title}*\nTotal: ${stickers.length} stickers — building your WhatsApp sticker pack, this will take a bit...`)
        let converted = 0
        let skippedTgs = 0
        let failed = 0
        // Downloads run 12-at-a-time and video conversions 3-at-a-
        // time — the old one-by-one loop took minutes on big packs.
        const prepared = new Array(stickers.length).fill(null)
        try {
          let cursor = 0
          const downloadWorker = async () => {
            while (cursor < stickers.length) {
              const idx = cursor++
              const st = stickers[idx]
              if (st.is_animated) {
                skippedTgs++ // Lottie (.tgs) cannot be converted yet
                continue
              }
              try {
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
                const buf = Buffer.from(await fileRes.arrayBuffer())
                prepared[idx] = { st, buf }
              } catch {
                failed++
              }
            }
          }
          await Promise.all(Array.from({ length: 12 }, downloadWorker))
          let convCursor = 0
          const readyIdx = prepared.map((p, idx) => (p ? idx : -1)).filter((idx) => idx >= 0)
          const convertWorker = async () => {
            while (convCursor < readyIdx.length) {
              const idx = readyIdx[convCursor++]
              const { st, buf } = prepared[idx]
              let out = buf
              let animated = false
              if (st.is_video) {
                if (!videoToSticker) {
                  prepared[idx] = null
                  failed++
                  continue
                }
                out = await videoToSticker(buf).catch(() => null)
                if (!out) {
                  prepared[idx] = null
                  failed++
                  continue
                }
                animated = true
                converted++
              }
              if (out.length > 1024 * 1024) {
                prepared[idx] = null
                failed++
                continue
              }
              prepared[idx] = { buf: out, isAnimated: animated, emojis: st.emoji ? [st.emoji] : [] }
            }
          }
          await Promise.all(Array.from({ length: 3 }, convertWorker))
        } finally {
          ctx.session._tgsRunning = false
        }
        const collected = prepared.filter(Boolean)
        if (!collected.length) {
          return ctx.reply('❌ No stickers from that pack could be prepared.')
        }
        // WhatsApp allows at most 60 stickers in one pack message —
        // larger sets are sent as multiple packs.
        const chunks = []
        for (let i = 0; i < collected.length; i += 60) chunks.push(collected.slice(i, i + 60))
        let packsSent = 0
        let packFailed = 0
        for (let i = 0; i < chunks.length; i++) {
          try {
            await sendStickerPack(sock, ctx.jid, { name: chunks.length > 1 ? `${STICKER_EXIF_META.packName} (${i + 1}/${chunks.length})` : STICKER_EXIF_META.packName, publisher: STICKER_EXIF_META.publisher, stickers: chunks[i] })
            packsSent++
          } catch {
            packFailed++
          }
          if (i < chunks.length - 1) await sleep(1000)
        }
        let report = `╭━━〔 *AHMED XMD* 〕━━╮\n│ 📦 *STICKER PACK REPORT*\n│\n│ Pack: ${title}\n│ Total: ${stickers.length}\n│ 📦 Packs sent: ${packsSent}\n│ 🎞️ Converted: ${converted}\n│ ⏭️ Skipped (.tgs format): ${skippedTgs}\n│ ❌ Failed: ${failed}`
        if (packFailed) report += `\n│ ❌ Pack sends failed: ${packFailed}`
        report += '\n╰━━━━━━━━━━━━━━╯'
        await ctx.reply(report)
      },
    },
    {
      pattern: 'packtest',
      fromMe: true,
      desc: 'debug: send a tiny 3-sticker pack made by the bot itself (owner)',
      usage: '.packtest',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const colors = ['#e74c3c', '#2ecc71', '#3498db']
        const stickers = []
        for (const c of colors) {
          const raw = await sharp({
            create: { width: 512, height: 512, channels: 4, background: c },
          })
            .webp()
            .toBuffer()
          const out = exifOrOriginal(raw, {
            packId: STICKER_EXIF_META.packId,
            packName: STICKER_EXIF_META.packName,
            publisher: STICKER_EXIF_META.publisher,
            emojis: ['🔥'],
          })
          stickers.push({ buf: out, emojis: ['🔥'] })
        }
        await sendStickerPack(sock, ctx.jid, {
          name: STICKER_EXIF_META.packName,
          publisher: STICKER_EXIF_META.publisher,
          stickers,
        })
        await ctx.reply('📦 packtest sent — try downloading it.')
      },
    },
    {
      pattern: 'vsticker',
      fromMe: false,
      desc: 'video to animated sticker with its own voice inside it (sound sticker)',
      usage: '.vsticker — reply to a video',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        if (getContentType(tm) !== 'videoMessage') {
          return ctx.reply('❌ *Use:* .vsticker — reply to a *video* with it')
        }
        if (!videoToSticker) return ctx.reply('❌ Video tools are unavailable right now.')
        const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that video.')
        const webp = await videoToSticker(buf).catch(() => null)
        if (!webp) return ctx.reply('❌ Could not make a sticker from that video — try a shorter video.')
        const out = exifOrOriginal(webp, {
          packId: 'ahmedxmd.sticker.video',
          packName: STICKER_EXIF_META.packName,
          publisher: 'AHMED XMD',
          emojis: ['🔥'],
        })
        const ogg = await extractVoiceOgg(buf).catch(() => null)
        if (!ogg) {
          await sock.sendMessage(ctx.jid, { sticker: out }, { quoted: msg })
          return ctx.reply('⚠️ Sticker sent, but the voice could not be extracted (the video may have no audio) — only the sticker went.')
        }
        // NATIVE SOUND STICKER (owner order 2026-11-26, ChatGPT-rechecked):
        // prepare the sticker and the audio as two separate uploads, then
        // embed the prepared AudioMessage inside the StickerMessage
        // (proto field 26 — added to this Baileys build by our patch) and
        // relay ONE message. If anything in that path fails, fall back to
        // the honest pair (sticker, then voice note) and say so.
        try {
          const genOpts = { upload: sock.waUploadToServer }
          const stickerContent = await generateWAMessageContent({ sticker: out }, genOpts)
          const audioContent = await generateWAMessageContent(
            { audio: ogg, ptt: true, mimetype: 'audio/ogg; codecs=opus' },
            genOpts
          )
          if (!stickerContent.stickerMessage || !audioContent.audioMessage) {
            throw new Error('media preparation failed')
          }
          stickerContent.stickerMessage.audioMessage = audioContent.audioMessage
          const waMsg = generateWAMessageFromContent(ctx.jid, stickerContent, { userJid: sock.user.id })
          withMessageSecret(waMsg.message) // relay visibility fix 2026-12-05 (lib/relay-secret.js)
          await sock.relayMessage(ctx.jid, waMsg.message, { messageId: waMsg.key.id })
          // Owner order 2026-11-26: NO reply text under a successful
          // sound sticker — the sticker speaks for itself.
          return
        } catch (e) {
          console.error('[vsticker] native sound sticker failed:', e.message)
          await sock.sendMessage(ctx.jid, { sticker: out }, { quoted: msg })
          await sock.sendMessage(
            ctx.jid,
            { audio: ogg, ptt: true, mimetype: 'audio/ogg; codecs=opus' },
            { quoted: msg }
          )
          return ctx.reply('⚠️ The one-message sound sticker could not be sent this time, so the sticker and its voice went as two messages.')
        }
      }),
    },
    {
      // Unified upload (Ahmed's order 2026-12-05: ".tourl, .url,
      // .upload — dono ka kam 1 he ho ga"). Same job, same shared
      // helper (lib/upload-host.js — proxy route primary: direct
      // Catbox is 412-blocked from Heroku IPs, proven by dyno
      // tests), same output shape as .tourl/.upload: simple usage
      // line, then the branded card with the complete URL.
      pattern: 'url',
      fromMe: false,
      desc: 'media → direct link (reply to an image, video, sticker, audio or document)',
      usage: '.url — reply to an image, video, sticker, audio or document',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        const t = getContentType(tm)
        const TYPES = ['imageMessage', 'videoMessage', 'stickerMessage', 'audioMessage', 'documentMessage']
        if (!TYPES.includes(t)) {
          return ctx.reply('📤 Reply to a photo, video, audio, sticker or document with .url and I will send you its direct link.')
        }
        const inner = tm[t] || {}
        const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that media.')

        const mime = String(inner.mimetype || 'application/octet-stream').split(';')[0].trim()
        const fileName = fileNameFor(inner, mime)

        let link = null
        try {
          link = await uploadBuffer(buf, fileName, mime)
        } catch (e) {
          console.error('[url] Upload error:', e.message)
          if (e.tooLarge) return ctx.reply('❌ That file is too large for the host.')
          return ctx.reply('❌ Upload failed — the host did not return a link. Please try again.')
        }

        const lines = []
        if (inner.caption) lines.push(`│ ◦ 📝 *Caption:* ${inner.caption}`)
        lines.push(`│ ◦ 📁 *File:* ${fileName}`)
        lines.push(`│ ◦ 📦 *Size:* ${formatBytes(buf.length)}`)
        lines.push(`│ ◦ 🔗 *URL:* ${link}`)
        const card = xmdBox('MEDIA TO URL', lines)

        try {
          await sendButtons(sock, ctx.jid, {
            title: '',
            text: card,
            buttons: [
              {
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({ display_text: '📋 Copy URL', copy_code: link }),
              },
              {
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({ display_text: '🌐 Open Link', url: link }),
              },
            ],
          })
        } catch (e) {
          console.error('[url] Button send failed, replying plain:', e.message)
          return ctx.reply(card)
        }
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
