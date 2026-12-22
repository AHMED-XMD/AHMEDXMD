'use strict'

/*
 * AHMED XMD — text sticker plugin.
 * .ttp renders text onto a 512×512 colored square (SVG → sharp →
 * WebP) and sends it as a sticker carrying Ahmed's EXIF pack data,
 * like every sticker this bot makes. (.toimg already lives in
 * plugins/tools.js — not duplicated here.)
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')
const sharp = require('sharp')
const ffmpegPath = require('ffmpeg-static')
const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const { injectStickerExif, readStickerExif, STICKER_EXIF_META } = require('../lib/webpExif')

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile(ffmpegPath, args, { timeout: 120000, maxBuffer: 1024 * 1024 * 8 }, (err) =>
      err ? reject(err) : resolve()
    )
  })
}

/**
 * Animated WebP → MP4 buffer. ffmpeg's own WebP decoder rejects
 * most animated stickers, so frames are extracted with sharp
 * (which decodes animated WebP) and re-encoded as an image
 * sequence. Null on failure; temp files always cleaned up.
 */
// Bound the animation before allocating raw frames. At most two decoded
// videos run at once across sessions on this process.
const { animationPlan } = require('../lib/animation-budget')
let activeConversions = 0
async function webpToMp4(buf) {
  if (!Buffer.isBuffer(buf) || buf.length > 5 * 1024 * 1024 || activeConversions >= 2) return null
  activeConversions++
  try {
    return await convertWebpAnimation(buf)
  } finally {
    activeConversions--
  }
}
async function convertWebpAnimation(buf) {
  const meta = await sharp(buf, { limitInputPixels: 16_000_000 }).metadata().catch(() => null)
  const plan = animationPlan(meta)
  if (!plan) return null
  const delays = Array.isArray(meta.delay) && meta.delay.length ? meta.delay : [100]
  const avgDelay = delays.reduce((a, b) => a + b, 0) / delays.length
  const fps = Math.min(30, Math.max(5, Math.round(1000 / Math.max(avgDelay, 20))))
  const { width, pageHeight, frameCount } = plan
  const { data, info } = await sharp(buf, { pages: frameCount, limitInputPixels: 16_000_000 })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const frameBytes = width * pageHeight * info.channels
  if (info.width !== width || ![1, 2, 3, 4].includes(info.channels) ||
      data.length !== frameBytes * frameCount) return null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmd-mp4-'))
  try {
    for (let i = 0; i < frameCount; i++) {
      const frame = data.subarray(i * frameBytes, (i + 1) * frameBytes)
      await sharp(Buffer.from(frame), {
        raw: { width, height: pageHeight, channels: info.channels },
      })
        .png()
        .toFile(path.join(dir, `f${String(i).padStart(3, '0')}.png`))
    }
    const outFile = path.join(dir, 'out.mp4')
    await runFfmpeg([
      '-y',
      '-framerate', String(fps),
      '-i', path.join(dir, 'f%03d.png'),
      '-vf', 'scale=512:512:flags=lanczos',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart',
      outFile,
    ])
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

const BG_COLORS = [
  '#E91E63', '#673AB7', '#2196F3', '#FF5722', '#009688',
  '#3F51B5', '#F44336', '#4CAF50', '#FF9800', '#9C27B0',
]

const safe = (fn) => async (sock, msg, args, ctx) => {
  try {
    await fn(sock, msg, args, ctx)
  } catch {
    await ctx.reply('❌ Something went wrong — please try again.').catch(() => {})
  }
}

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Greedy word wrap into lines of at most `max` characters. */
function wrapText(text, max) {
  const words = String(text).split(/\s+/).filter(Boolean)
  const lines = []
  let cur = ''
  for (const w of words) {
    if (w.length > max) {
      if (cur) { lines.push(cur); cur = '' }
      for (let i = 0; i < w.length; i += max) lines.push(w.slice(i, i + max))
      continue
    }
    if (!cur) cur = w
    else if ((cur + ' ' + w).length <= max) cur += ' ' + w
    else { lines.push(cur); cur = w }
  }
  if (cur) lines.push(cur)
  return lines
}

/** Text → 512×512 WebP sticker buffer (EXIF injected by caller). */
async function textToStickerWebp(text) {
  const bg = BG_COLORS[Math.floor(Math.random() * BG_COLORS.length)]
  // Wrap budget follows the longest word so the font can stay big:
  // short texts get a few large lines, long texts more smaller ones.
  const longest = Math.max(...String(text).split(/\s+/).map((w) => w.length), 1)
  const maxChars = Math.max(8, Math.min(16, Math.ceil(longest * 1.6)))
  const lines = wrapText(text, maxChars).slice(0, 8)
  const maxLineLen = Math.max(...lines.map((l) => [...l].length), 1)
  let fontSize = Math.min(120, Math.floor(440 / (maxLineLen * 0.62)))
  fontSize = Math.min(fontSize, Math.floor(440 / (lines.length * 1.25)))
  fontSize = Math.max(28, fontSize)
  const lineHeight = fontSize * 1.22
  const startY = 256 - ((lines.length - 1) * lineHeight) / 2
  const tspans = lines
    .map(
      (l, i) =>
        `<text x="256" y="${(startY + i * lineHeight).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="Arial, Helvetica, sans-serif" font-weight="bold" font-size="${fontSize}" fill="#FFFFFF">${escapeXml(l)}</text>`
    )
    .join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" rx="48" fill="${bg}"/>${tspans}</svg>`
  return sharp(Buffer.from(svg)).webp().toBuffer()
}

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { textToStickerWebp, wrapText },
  commands: [
    {
      pattern: 'ttp',
      fromMe: false,
      desc: 'text → sticker. .ttp <text>',
      usage: '.ttp <text> — e.g. .ttp AHMED XMD',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const text = (args || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .ttp <text>')
        const webp = await textToStickerWebp(text).catch(() => null)
        if (!webp) return ctx.reply('❌ Failed to make that sticker.')
        let out = webp
        try {
          out = injectStickerExif(webp, STICKER_EXIF_META)
        } catch {}
        const sent = await sock
          .sendMessage(ctx.jid, { sticker: out }, { quoted: msg })
          .catch(() => null)
        if (!sent) return ctx.reply('❌ Failed to send the sticker.')
      }),
    },
    {
      pattern: 'circle',
      fromMe: false,
      desc: 'image → round sticker (reply to an image)',
      usage: '.circle — reply to an image',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        if (getContentType(tm) !== 'imageMessage') {
          return ctx.reply('❌ *Use:* .circle — reply to an *image*')
        }
        const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that image.')
        // Circular crop: cover-resize to 512×512, then keep only the
        // inscribed circle (SVG mask with dest-in), corners transparent.
        const mask = Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><circle cx="256" cy="256" r="256" fill="#ffffff"/></svg>'
        )
        const webp = await sharp(buf)
          .resize(512, 512, { fit: 'cover' })
          .composite([{ input: mask, blend: 'dest-in' }])
          .webp()
          .toBuffer()
          .catch(() => null)
        if (!webp) return ctx.reply('❌ Failed to make that sticker.')
        let out = webp
        try {
          out = injectStickerExif(webp, STICKER_EXIF_META)
        } catch {}
        const sent = await sock
          .sendMessage(ctx.jid, { sticker: out }, { quoted: msg })
          .catch(() => null)
        if (!sent) return ctx.reply('❌ Failed to send the sticker.')
      }),
    },
    {
      pattern: 'mp4',
      fromMe: false,
      desc: 'animated sticker → video (reply to an animated sticker)',
      usage: '.mp4 — reply to an animated sticker',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .mp4 — reply to an *animated sticker*')
        const qm = ctx.unwrap(q)
        if (getContentType(qm) !== 'stickerMessage') {
          return ctx.reply('❌ *Use:* .mp4 — reply to an *animated sticker*')
        }
        const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that sticker.')
        const inner = qm.stickerMessage || {}
        const animated = inner.isAnimated === true || buf.indexOf('ANIM', 12) !== -1
        if (!animated) return ctx.reply('❌ This works on animated stickers only')
        const out = await webpToMp4(buf).catch(() => null)
        if (!out) return ctx.reply('❌ Could not convert that sticker.')
        await sock.sendMessage(ctx.jid, { video: out, caption: '🎬 Sticker → MP4' }, { quoted: msg })
      }),
    },
    {
      pattern: 'exif',
      fromMe: false,
      desc: 'show a sticker\u2019s pack info (reply to a sticker)',
      usage: '.exif — reply to a sticker',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .exif — reply to a *sticker*')
        const qm = ctx.unwrap(q)
        if (getContentType(qm) !== 'stickerMessage') {
          return ctx.reply('❌ *Use:* .exif — reply to a *sticker*')
        }
        const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that sticker.')
        const info = readStickerExif(buf)
        if (!info) return ctx.reply('No sticker info found in this one')
        const lines = ['┌──── *sᴛɪᴄᴋᴇʀ ɪɴꜰᴏ* ────┐']
        lines.push(`│ 🏷️ *Pack name:* ${info['sticker-pack-name'] || '—'}`)
        lines.push(`│ 👤 *Publisher:* ${info['sticker-pack-publisher'] || '—'}`)
        lines.push(`│ 🆔 *Pack ID:* ${info['sticker-pack-id'] || '—'}`)
        lines.push(`│ 😀 *Emojis:* ${(info.emojis || []).join(' ') || '—'}`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        await ctx.reply(lines.join('\n'))
      }),
    },
  ],
}
