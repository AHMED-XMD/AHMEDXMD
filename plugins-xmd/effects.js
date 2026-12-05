'use strict'

/*
 * AHMED XMD — photo effects plugin.
 *
 * Levanter's effect commands call third-party effect APIs. The ones
 * here are implemented LOCALLY with sharp (no API, no key): sketch,
 * pencil, cartoon, wanted, dark, color, bokeh. The
 * character/face-API effects (skull, zombie, demon, bloody, horned,
 * kiss, makeup, look, gandm, zushi, yami, ope) have no keyless local
 * equivalent and are deliberately NOT faked.
 *
 * Every command: reply to an image (or send the image with the
 * command) → effect → image back.
 */

const sharp = require('sharp')
const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')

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

/** Grayscale raw pixels + dims of an image buffer. */
async function greyRaw(buf) {
  const { data, info } = await sharp(buf)
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/* ------------------------------ effects ------------------------------ */

// Classic color-dodge sketch: grey / (255 − blurred inverted grey).
async function fxSketch(buf) {
  const { data: g, width, height } = await greyRaw(buf)
  const { data: b } = await sharp(buf)
    .grayscale()
    .negate()
    .blur(9)
    .raw()
    .toBuffer({ resolveWithObject: true })
  const out = Buffer.alloc(g.length)
  for (let i = 0; i < g.length; i++) {
    const denom = Math.max(1, 255 - b[i])
    out[i] = Math.min(255, Math.round((g[i] * 255) / denom))
  }
  return sharp(out, { raw: { width, height, channels: 1 } }).jpeg().toBuffer()
}

// Softer graphite look: gamma-lifted grayscale, gentle contrast.
async function fxPencil(buf) {
  const { data: g, width, height } = await greyRaw(buf)
  const out = Buffer.alloc(g.length)
  for (let i = 0; i < g.length; i++) {
    out[i] = Math.round(255 * Math.pow(g[i] / 255, 1.5) * 0.92 + 14)
  }
  return sharp(out, { raw: { width, height, channels: 1 } })
    .sharpen({ sigma: 1 })
    .jpeg()
    .toBuffer()
}

// Posterize: saturation boost, then quantize each channel to 4 levels.
async function fxCartoon(buf) {
  const { data, info } = await sharp(buf)
    .modulate({ saturation: 1.45, brightness: 1.05 })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const out = Buffer.alloc(data.length)
  for (let i = 0; i < data.length; i++) {
    out[i] = Math.min(255, Math.round(data[i] / 64) * 64)
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .sharpen({ sigma: 1.2 })
    .jpeg()
    .toBuffer()
}

// WANTED poster: photo framed in an SVG poster (name from args/pushName).
async function fxWanted(buf, name) {
  const W = 720
  const H = 980
  const photo = await sharp(buf).resize(520, 520, { fit: 'cover' }).jpeg().toBuffer()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <rect width="${W}" height="${H}" fill="#e8d5a8"/>
    <rect x="18" y="18" width="${W - 36}" height="${H - 36}" fill="none" stroke="#3a2a18" stroke-width="6"/>
    <text x="${W / 2}" y="130" text-anchor="middle" font-family="Georgia, serif" font-weight="bold" font-size="96" fill="#3a2a18">WANTED</text>
    <text x="${W / 2}" y="205" text-anchor="middle" font-family="Georgia, serif" font-size="40" fill="#3a2a18">DEAD OR ALIVE</text>
    <text x="${W / 2}" y="905" text-anchor="middle" font-family="Georgia, serif" font-weight="bold" font-size="44" fill="#3a2a18">${escapeXml(String(name || 'SOMEONE').toUpperCase().slice(0, 24))}</text>
  </svg>`
  return sharp(Buffer.from(svg))
    .composite([{ input: photo, top: 240, left: 100 }])
    .jpeg()
    .toBuffer()
}

async function fxDark(buf) {
  return sharp(buf).modulate({ brightness: 0.55 }).jpeg().toBuffer()
}

async function fxColor(buf) {
  return sharp(buf).modulate({ saturation: 1.6 }).jpeg().toBuffer()
}

async function fxEnhance(buf) {
  return sharp(buf)
    .modulate({ brightness: 1.1, saturation: 1.15 })
    .sharpen()
    .jpeg()
    .toBuffer()
}

// Blurred blown-up background + sharp circular subject on top.
async function fxBokeh(buf) {
  const bg = await sharp(buf)
    .resize(512, 512, { fit: 'cover' })
    .blur(16)
    .modulate({ brightness: 1.06, saturation: 1.1 })
    .jpeg()
    .toBuffer()
  const mask = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360"><circle cx="180" cy="180" r="180" fill="#ffffff"/></svg>'
  )
  const subject = await sharp(buf)
    .resize(360, 360, { fit: 'cover' })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer()
  return sharp(bg).composite([{ input: subject, gravity: 'center' }]).jpeg().toBuffer()
}

/* ------------------------------ commands ------------------------------ */

function effectCommand(pattern, desc, fn, needsName = false) {
  return {
    pattern,
    fromMe: false,
    desc,
    usage: `.${pattern} — reply to an image`,
    type: 'fun',
    handler: safe(async (sock, msg, args, ctx) => {
      const q = ctx.quoted()
      const target = q || msg
      const tm = ctx.unwrap(target)
      if (getContentType(tm) !== 'imageMessage') {
        return ctx.reply(`❌ *Use:* .${pattern} — reply to an *image*`)
      }
      const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
      if (!buf) return ctx.reply('❌ Failed to download that image.')
      const out = await (needsName ? fn(buf, (args || '').trim() || ctx.pushName) : fn(buf)).catch(
        () => null
      )
      if (!out) return ctx.reply('❌ Failed to apply that effect.')
      await sock.sendMessage(ctx.jid, { image: out }, { quoted: msg })
    }),
  }
}

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { fxSketch, fxPencil, fxCartoon, fxWanted, fxDark, fxColor, fxEnhance, fxBokeh },
  commands: [
    effectCommand('sketch', 'sketch effect (reply to an image)', fxSketch),
    effectCommand('pencil', 'pencil sketch effect (reply to an image)', fxPencil),
    effectCommand('cartoon', 'cartoon effect (reply to an image)', fxCartoon),
    effectCommand('wanted', 'WANTED poster (reply to an image) — .wanted [name]', fxWanted, true),
    effectCommand('dark', 'dark effect (reply to an image)', fxDark),
    effectCommand('color', 'color pop effect (reply to an image)', fxColor),
    // .enhance moved to plugins-xmd/remini.js on 2026-12-06 (owner
    // order): it is now the alias of the real AI HD .remini handler,
    // not this local sharp pass. fxEnhance stays in _internals only.
    effectCommand('bokeh', 'bokeh effect — blurred background, sharp subject (reply to an image)', fxBokeh),
  ],
}
