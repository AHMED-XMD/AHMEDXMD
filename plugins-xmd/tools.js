'use strict'

/*
 * AHMED XMD — tools commands plugin.
 * .sticker/.toimg use sharp (local, no API); video stickers are
 * converted with the bundled ffmpeg-static binary. Every sticker the
 * bot makes carries Ahmed's EXIF pack name/publisher (lib/webpExif).
 * .weather/.time use the free no-key Open-Meteo APIs. .shortlink uses
 * TinyURL's free API. .calc is a small hand-written parser — no eval().
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const net = require('net')
const crypto = require('crypto')
const { execFile } = require('child_process')
const {
  downloadMediaMessage,
  downloadContentFromMessage,
  getContentType,
  generateWAMessageFromContent,
} = require('@whiskeysockets/baileys')
const { MiB, MediaBudgetError, downloadMediaBounded, mediaSessionId, runMediaJob } = require('../lib/media-budget')
const sharp = require('sharp')
const ffmpegPath = require('ffmpeg-static')
const { injectStickerExif, STICKER_EXIF_META } = require('../lib/webpExif')
const store = require('../lib/dbsession')
const { withMessageSecret } = require('../lib/relay-secret')
const { getViewOnceCache, _shapes } = require('../lib/xmd-shim')
const anyContextInfo = _shapes.anyContextInfo
const { fetchLinkPreview } = require('../lib/linkpreview')
const { calculateExpression, parseConversionInput, civilAge } = require('../lib/offline-utility-calculations')
const { createMeteoClient, meteoUnavailable } = require('../lib/open-meteo')
const { splitTtsText, buildTtsVoiceNote } = require('../lib/tts-voice-note')
const meteo = createMeteoClient()

const MAX_STICKER_BYTES = 500 * 1024
const MAX_IMAGE_PIXELS = 16_000_000
const imageDecode = { limitInputPixels: MAX_IMAGE_PIXELS }

function downloadOrdinaryMedia(target, node, byteLimit) {
  return downloadMediaBounded(
    signal => downloadMediaMessage(target, 'stream', { options: { signal } }),
    { byteLimit, fileLength: node?.fileLength }
  )
}

async function processOrdinaryMedia(sock, ctx, work) {
  try {
    return await runMediaJob(mediaSessionId(sock), work)
  } catch (error) {
    const notice = error?.code === 'MEDIA_BUSY' ? 'Media is busy. Try again in a moment.' :
      error?.code === 'MEDIA_TOO_LARGE' ? 'That file is too large. Try a smaller file.' :
      error?.code === 'MEDIA_TIMEOUT' ? 'The media took too long to load. Try again.' :
      'Could not process that media. Try another file.'
    return ctx.reply(notice)
  }
}

async function checkImageBudget(input, animated = false) {
  const meta = await sharp(input, { ...imageDecode, animated }).metadata()
  const pageHeight = meta.pageHeight || meta.height
  const pages = animated ? (meta.pages || 1) : 1
  if (![meta.width, pageHeight, pages].every(n => Number.isSafeInteger(n) && n > 0) ||
      meta.width * pageHeight * pages > MAX_IMAGE_PIXELS) {
    throw new MediaBudgetError('MEDIA_TOO_LARGE')
  }
}

/*
 * .ocr engine (owner order 2026-11-27): tesseract.js, fully offline
 * after the first language-data download (cached in tmp). One shared
 * worker per process; a failed init clears the cache so the next call
 * retries cleanly.
 */
let _ocrWorkerPromise = null
async function ocrImage(buf) {
  const { createWorker } = require('tesseract.js')
  if (!_ocrWorkerPromise) {
    _ocrWorkerPromise = createWorker('eng', 1, { cachePath: os.tmpdir() }).catch((e) => {
      _ocrWorkerPromise = null
      throw e
    })
  }
  const worker = await _ocrWorkerPromise
  const { data } = await worker.recognize(buf)
  const text = (data?.text || '').trim()
  return text || null
}

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]
const userPart = (jid) => (jid || '').split('@')[0].split(':')[0]

/*
 * Never-silent wrapper: any unexpected throw inside the handler
 * becomes a short error REPLY instead of a vanished command. (The
 * dispatcher has its own catch as a backstop — this keeps the reply
 * in the command's own flow, and the DP-send fallback in .whois
 * covers the case where only the media send fails.)
 */
const safe = (fn) => async (sock, msg, args, ctx) => {
  try {
    await fn(sock, msg, args, ctx)
  } catch {
    await ctx.reply('❌ Something went wrong — please try again.').catch(() => {})
  }
}

const withTimeout = (p, ms) =>
  Promise.race([
    p,
    new Promise((_, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), ms)
      if (t.unref) t.unref()
    }),
  ])

const VIEW_ONCE_WRAPPERS = ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'viewOnceMessageV2Lid']

/**
 * Unwrap a (possibly view-once) message content object.
 * Returns { innerType, innerMsg, wasViewOnce } — a message counts as
 * view-once when it sits inside a viewOnce wrapper OR when the inner
 * media itself carries viewOnce: true.
 */
function unwrapViewOnce(content) {
  let m = content || {}
  let wasViewOnce = false
  for (let i = 0; i < 6; i++) {
    const t = getContentType(m)
    if (VIEW_ONCE_WRAPPERS.includes(t)) {
      wasViewOnce = true
      m = m[t]?.message || {}
    } else if (t === 'ephemeralMessage') {
      m = m[t]?.message || {}
    } else break
  }
  const innerType = getContentType(m)
  const innerMsg = innerType ? m[innerType] : null
  if (innerMsg && typeof innerMsg === 'object' && innerMsg.viewOnce === true) {
    wasViewOnce = true
  }
  return { innerType, innerMsg, wasViewOnce }
}

// Shown when a view-once can no longer be opened (owner order
// 2026-11-30) — expired on WhatsApp, or the media never reached
// the bot. English, light branding, like all bot messages.
const VV_EXPIRED_BOX = '⏰ *View-Once Expired*\nThis view-once has expired and can no longer be opened.'

function withStickerExif(webp) {
  try {
    return injectStickerExif(webp, STICKER_EXIF_META)
  } catch {
    return webp // never fail the command over EXIF
  }
}

function runFfmpeg(args, killSignal = 'SIGTERM') {
  return new Promise((resolve, reject) => {
    execFile(
      ffmpegPath,
      args,
      { timeout: 120000, killSignal, maxBuffer: 1024 * 1024 * 8 },
      (err) => (err ? reject(err) : resolve())
    )
  })
}

async function readBoundedOutput(file, maxBytes) {
  let size
  try {
    size = (await fs.promises.stat(file)).size
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
  if (!size || size > maxBytes) return null
  return fs.promises.readFile(file)
}

/**
 * Video/GIF buffer → animated WebP sticker (512×512, loop 0).
 * Trims to the first 10 seconds; steps fps/quality down until the
 * result fits the ~500 KB WhatsApp sticker limit. Null on failure.
 */
async function videoToSticker(buf) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xmd-sticker-'))
  const inFile = path.join(dir, 'in.bin')
  const outFile = path.join(dir, 'out.webp')
  try {
    await fs.promises.writeFile(inFile, buf)
    const ladder = [
      { fps: 12, q: 55 },
      { fps: 10, q: 45 },
      { fps: 10, q: 35 },
      { fps: 8, q: 28 },
    ]
    for (const step of ladder) {
      await runFfmpeg([
        '-y',
        '-i', inFile,
        '-t', '10',
        '-vf',
        `fps=${step.fps},scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`,
        '-loop', '0',
        '-an',
        '-c:v', 'libwebp',
        '-q:v', String(step.q),
        outFile,
      ], 'SIGKILL').catch(() => null)
      const out = await readBoundedOutput(outFile, MAX_STICKER_BYTES)
      if (out) return out
    }
    return null
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

async function fetchJson(url, timeout = 15000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`http ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(t)
  }
}

async function fetchBuf(url, timeout = 20000, headers = {}) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    return buf.length ? buf : null
  } catch {
    return null
  } finally {
    clearTimeout(t)
  }
}

/* -------- .img: keyless image search (Openverse → Wikimedia Commons) -------- */
async function searchImagesOpenverse(query) {
  const d = await fetchJson(
    `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=5&fields=url,title`,
    6000
  )
  return (d?.results || []).map((r) => r.url).filter(Boolean)
}

async function searchImagesCommons(query) {
  const d = await fetchJson(
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query + ' filetype:bitmap')}&gsrnamespace=6&gsrlimit=8&prop=imageinfo&iiprop=url|mime&iiurlwidth=900&format=json`,
    15000
  )
  const pages = Object.values(d?.query?.pages || {}).sort((a, b) => (a.index || 0) - (b.index || 0))
  const out = []
  for (const p of pages) {
    const ii = p.imageinfo?.[0]
    if (!ii) continue
    if (ii.mime !== 'image/jpeg' && ii.mime !== 'image/png') continue
    if (ii.thumburl || ii.url) out.push(ii.thumburl || ii.url)
  }
  return out
}

/* -------- .ip: private/reserved range check -------- */
function isPrivateIp(ip) {
  const v = net.isIP(ip)
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number)
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true // link-local
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return true // benchmarking
    if (a >= 224) return true // multicast + reserved
    return false
  }
  if (v === 6) {
    const low = ip.toLowerCase()
    if (low === '::1' || low === '::') return true
    if (/^fe[89ab]/.test(low)) return true // fe80::/10 link-local
    if (/^f[cd]/.test(low)) return true // fc00::/7 unique local
    if (low.startsWith('ff')) return true // multicast
    return false
  }
  return false
}

/** Epoch ms → "24 Nov, 07:30 PKT" for schedule confirmations. */
function pktTimeString(epoch) {
  const s = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(epoch))
  return `${s} PKT`
}

const WMO = {
  0: '☀️ Clear sky', 1: '🌤️ Mainly clear', 2: '⛅ Partly cloudy', 3: '☁️ Overcast',
  45: '🌫️ Fog', 48: '🌫️ Fog', 51: '🌦️ Light drizzle', 53: '🌦️ Drizzle', 55: '🌦️ Drizzle',
  61: '🌧️ Light rain', 63: '🌧️ Rain', 65: '🌧️ Heavy rain', 66: '🌧️ Freezing rain', 67: '🌧️ Freezing rain',
  71: '❄️ Light snow', 73: '❄️ Snow', 75: '❄️ Heavy snow', 77: '❄️ Snow grains',
  80: '🌦️ Light showers', 81: '🌦️ Showers', 82: '🌦️ Violent showers',
  85: '❄️ Snow showers', 86: '❄️ Snow showers', 95: '⛈️ Thunderstorm', 96: '⛈️ Thunderstorm + hail', 99: '⛈️ Thunderstorm + hail',
}

/**
 * Video buffer → MP3 audio buffer (ffmpeg-static, libmp3lame 128k).
 * Null on any failure; temp files are always cleaned up.
 */
async function videoToMp3(buf) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xmd-tomp3-'))
  const inFile = path.join(dir, 'in.bin')
  const outFile = path.join(dir, 'out.mp3')
  try {
    await fs.promises.writeFile(inFile, buf)
    await runFfmpeg(['-y', '-i', inFile, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', outFile], 'SIGKILL')
    return await readBoundedOutput(outFile, 20 * MiB)
  } catch {
    return null
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

/**
 * Generic video conversion for plugins/mediax.js (.vnote + the
 * video editors): writes the buffer to a temp file, runs ffmpeg
 * with the given post-input arguments, returns the MP4 buffer.
 * Null on any failure; temp files are always cleaned up.
 */
async function ffmpegConvert(buf, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmd-vconv-'))
  const inFile = path.join(dir, 'in.bin')
  const outFile = path.join(dir, 'out.mp4')
  try {
    fs.writeFileSync(inFile, buf)
    await runFfmpeg(['-y', '-i', inFile, ...args, outFile])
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

/**
 * Audio buffer → MP3 with an ffmpeg audio filter applied (voice
 * effects in plugins/mediax.js). Null on any failure; temp files
 * are always cleaned up.
 */
async function audioFilterToMp3(buf, filter) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xmd-fx-'))
  const inFile = path.join(dir, 'in.bin')
  const outFile = path.join(dir, 'out.mp3')
  try {
    fs.writeFileSync(inFile, buf)
    await runFfmpeg(['-y', '-i', inFile, '-af', filter, '-c:a', 'libmp3lame', '-b:a', '128k', outFile])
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

/* ---------------- .unit (offline converter) ---------------- */
const UNIT_ALIASES = {
  km: 'km', kilometer: 'km', kilometers: 'km', kilometre: 'km', kilometres: 'km',
  mi: 'mi', mile: 'mi', miles: 'mi',
  m: 'm', meter: 'm', meters: 'm', metre: 'm', metres: 'm',
  ft: 'ft', feet: 'ft', foot: 'ft',
  cm: 'cm', centimeter: 'cm', centimeters: 'cm', centimetre: 'cm', centimetres: 'cm',
  in: 'in', inch: 'in', inches: 'in',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  g: 'g', gram: 'g', grams: 'g',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  l: 'l', liter: 'l', liters: 'l', litre: 'l', litres: 'l',
  gal: 'gal', gallon: 'gal', gallons: 'gal',
  c: 'c', celsius: 'c', centigrade: 'c',
  f: 'f', fahrenheit: 'f',
  mb: 'mb', megabyte: 'mb', megabytes: 'mb',
  gb: 'gb', gigabyte: 'gb', gigabytes: 'gb',
}
// Groups share a base unit; the factor converts a unit INTO the base.
const UNIT_GROUPS = [
  { km: 1000, mi: 1609.344, m: 1, ft: 0.3048, cm: 0.01, in: 0.0254 }, // → meters
  { kg: 1, lb: 0.45359237, g: 0.001, oz: 0.028349523125 }, // → kg
  { l: 1, gal: 3.785411784 }, // → liters
  { mb: 1, gb: 1024 }, // → MB
]
function convertUnit(value, from, to) {
  if (from === 'c' || from === 'f' || to === 'c' || to === 'f') {
    if (from === 'c' && to === 'f') return (value * 9) / 5 + 32
    if (from === 'f' && to === 'c') return ((value - 32) * 5) / 9
    if (from === to) return value
    return null
  }
  for (const g of UNIT_GROUPS) {
    if (from in g && to in g) return (value * g[from]) / g[to]
  }
  return null
}

/* ---------------- .morse ---------------- */
const MORSE_MAP = {
  A: '.-', B: '-...', C: '-.-.', D: '-..', E: '.', F: '..-.', G: '--.', H: '....',
  I: '..', J: '.---', K: '-.-', L: '.-..', M: '--', N: '-.', O: '---', P: '.--.',
  Q: '--.-', R: '.-.', S: '...', T: '-', U: '..-', V: '...-', W: '.--', X: '-..-',
  Y: '-.--', Z: '--..', 1: '.----', 2: '..---', 3: '...--', 4: '....-', 5: '.....',
  6: '-....', 7: '--...', 8: '---..', 9: '----.', 0: '-----', '.': '.-.-.-',
  ',': '--..--', '?': '..--..', "'": '.----.', '!': '-.-.--', '/': '-..-.',
  '(': '-.--.', ')': '-.--.-', '&': '.-...', ':': '---...', ';': '-.-.-.',
  '=': '-...-', '+': '.-.-.', '-': '-....-', _: '..--.-', '"': '.-..-.',
  $: '...-..-', '@': '.--.-.',
}
const MORSE_REVERSE = Object.fromEntries(Object.entries(MORSE_MAP).map(([k, v]) => [v, k]))

// Shared view-once opener behind .vv and .vv2 (same engine
// as the final bot). Sets ctx._vvSent when a copy goes out.
// Branding on opened view-once media (owner order 2026-12-02:
// restored — the opened photo/video carries the AHMED XMD mark
// in its caption).
const VV_BRAND = '✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨'
const vvCaption = (cap) => (cap ? `${cap}\n\n${VV_BRAND}` : VV_BRAND)

const vvOpen = safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ Reply to a *view-once* message with .vv')
        // Decision logging (audit 2026-11-24): every .vv attempt
        // leaves exactly one trail of INFO lines — lookup hit/miss,
        // relay result, fallback result — so a live failure says
        // WHERE the chain broke instead of just "didn't work".
        const vlog = (fired, reason) => {
          try {
            ctx.logger?.info?.({ feature: 'vv', jid: ctx.jid, id: q.key?.id, fired, reason }, 'vv: open decided')
          } catch {}
        }

        // Delivery target: this chat by default; .vv2 sets
        // ctx._vvDest to the sender's DM before delegating here,
        // and cross-chat sends drop the quote (it belongs to the
        // invoking chat).
        const dest = ctx._vvDest || ctx.jid
        const sendOpts = dest === ctx.jid ? { quoted: msg } : {}

        // Levanter mechanism: work from the STORED original message
        // (lib/handler stores every view-once proto on arrival, the
        // way Levanter's message store feeds its .save/.forward →
        // forwardOrBroadCast). The stored proto carries the original
        // key and the full media node; the quoted copy in the reply
        // is only the fallback source.
        let voProto = ctx.session?._voProtos?.get(q.key.id)
        if (!voProto && store.getVoProto) {
          // Restart-proof: boot preload can miss on a DB timeout;
          // fetch this one proto from Postgres before saying Expired.
          voProto = await store.getVoProto(ctx.session?.number, q.key.id).catch(() => null)
          if (voProto && ctx.session) {
            if (!ctx.session._voProtos) ctx.session._voProtos = new Map()
            ctx.session._voProtos.set(q.key.id, { ...voProto, ts: Date.now() })
          }
        }
        const stored = voProto || getViewOnceCache(ctx.session, ctx.jid, q.key.id)
        if (!stored) vlog(false, 'store-miss')
        let source = stored ? { key: stored.key, message: stored.message } : q
        let { innerType, innerMsg, wasViewOnce } = unwrapViewOnce(source.message)
        if (!wasViewOnce) {
          vlog(false, 'not-view-once')
          return ctx.reply('❌ Reply to a *view-once* message with .vv')
        }

        // View-once text — re-send it as a normal text message.
        if (innerType === 'conversation' || innerType === 'extendedTextMessage') {
          const txt = innerType === 'conversation' ? innerMsg : innerMsg?.text
          if (typeof txt === 'string' && txt.trim()) {
            await sock.sendMessage(dest, { text: txt }, sendOpts)
            ctx._vvSent = true; vlog(true, 'text-resent')
            return
          }
          vlog(false, 'media-unavailable')
          return ctx.reply(VV_EXPIRED_BOX)
        }

        if (innerType !== 'imageMessage' && innerType !== 'videoMessage' && innerType !== 'audioMessage') {
          vlog(false, 'not-view-once')
          return ctx.reply('❌ Reply to a *view-once* message with .vv')
        }

        // No media key = WhatsApp never delivered the media content
        // to this companion (web-class placeholder). Trying to relay
        // or download it can only produce a broken/empty message, so
        // say so honestly instead (owner's no-fake rule).
        const hasKey = (m) => {
          const k = m?.mediaKey
          return !!k && (typeof k === 'string' ? k.length > 0 : k.length > 0)
        }
        // Arrival-captured copy: if the saver caught THIS message
        // at arrival (exact message id only — never another message
        // from the same sender), the buffer is already here — send
        // it directly, no key needed.
        if (!hasKey(innerMsg)) {
          const storeKey = `${ctx.jid}|${q.key.id}`
          let saved = ctx.session?._voSavedById?.get(storeKey)
          if (!saved?.buffer?.length) {
            // Restart-proof copy: the arrival saver also persists
            // each view-once in the session DB (3-day retention),
            // so it still opens after the bot restarts.
            const row = await store.getVoCopy(ctx.session?.number, storeKey).catch(() => null)
            if (row?.buffer?.length) {
              saved = row
              if (!ctx.session._voSavedById) ctx.session._voSavedById = new Map()
              ctx.session._voSavedById.set(storeKey, row)
            }
          }
          if (saved?.buffer?.length) {
            const cap = saved.kind === 'audio' ? undefined : vvCaption(saved.caption || '')
            if (saved.kind === 'image') {
              await sock.sendMessage(dest, { image: saved.buffer, caption: cap }, sendOpts)
            } else if (saved.kind === 'video') {
              await sock.sendMessage(dest, { video: saved.buffer, caption: cap }, sendOpts)
            } else {
              await sock.sendMessage(dest, { audio: saved.buffer, mimetype: saved.mimetype || 'audio/ogg; codecs=opus', ptt: saved.ptt }, sendOpts)
            }
            ctx._vvSent = true; vlog(true, 'saved-copy')
            return
          }
        }
        if (!hasKey(innerMsg)) {
          console.log('[VV] bail no-media-key', JSON.stringify({ jid: ctx.jid, innerType, stored: !!stored, voProtos: ctx.session?._voProtos?.size || 0, savedById: ctx.session?._voSavedById?.size || 0, savedSenders: ctx.session?._voSaved?.size || 0, qid: q.key?.id, qpart: q.key?.participant || null }))
          vlog(false, 'no-media-key')
          return ctx.reply(VV_EXPIRED_BOX)
        }

        // PRIMARY — download + normal sendMessage (round 4,
        // 2026-12-11 Ahmed live test: relayed copy sirf Ahmed ko
        // show hui, group ke doosray user ko nahi). Raw relay of
        // the stored proto renders on the bot's own devices but
        // other participants' clients may never render it, even
        // with messageSecret. A fresh upload via sendMessage is
        // the ordinary path every client renders. Relay stays as
        // last resort when download fails (expired media).
        let buf = null
        const dlOpts = {
          logger: ctx.logger,
          reuploadRequest: (m) => sock.updateMediaMessage(m),
        }
        buf = await downloadMediaMessage(source, 'buffer', {}, dlOpts).catch(() => null)
        if (!buf && stored) {
          buf = await downloadMediaMessage(q, 'buffer', {}, dlOpts).catch(() => null)
        }
        if (buf) {
          const caption = vvCaption(innerMsg?.caption || '')
          if (innerType === 'imageMessage') {
            await sock.sendMessage(dest, { image: buf, caption }, sendOpts)
          } else if (innerType === 'videoMessage') {
            await sock.sendMessage(dest, { video: buf, caption }, sendOpts)
          } else {
            await sock.sendMessage(
              dest,
              {
                audio: buf,
                mimetype: innerMsg?.mimetype || 'audio/ogg; codecs=opus',
                ptt: !!innerMsg?.ptt,
              },
              sendOpts
            )
          }
          ctx._vvSent = true; vlog(true, 'downloaded')
          console.log('[VV] opened via download+sendMessage', JSON.stringify({ jid: ctx.jid, dest, innerType }))
          return
        }

        // FALLBACK — proto-level relay (media node verbatim,
        // viewOnce flag stripped) when download is impossible.
        try {
          const inner = { ...innerMsg }
          delete inner.viewOnce
          if (innerType === 'imageMessage' || innerType === 'videoMessage') inner.caption = vvCaption(inner.caption || '')
          const waMsg = generateWAMessageFromContent(dest, { [innerType]: inner }, {
            userJid: sock.user?.id,
            quoted: dest === ctx.jid ? msg : undefined,
            logger: ctx.logger,
          })
          withMessageSecret(waMsg.message)
          await sock.relayMessage(dest, waMsg.message, { messageId: waMsg.key.id })
          ctx._vvSent = true; vlog(true, stored ? 'relayed-from-store' : 'relayed-from-quoted')
          console.log('[VV] opened via relay fallback', JSON.stringify({ jid: ctx.jid, dest, innerType }))
          return
        } catch {
          vlog(false, 'relay-failed')
        }
        vlog(false, 'media-unavailable')
        return ctx.reply(VV_EXPIRED_BOX)
      })

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { videoToSticker, videoToMp3, audioFilterToMp3, ffmpegConvert, convertUnit, MORSE_MAP },
  commands: [
    {
      pattern: 'sticker',
      fromMe: false,
      desc: 'image or video → sticker (reply to an image or video)',
      usage: '.sticker — reply to an image or video',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        const t = getContentType(tm)
        if (t !== 'imageMessage' && t !== 'videoMessage') {
          return ctx.reply('❌ *Use:* .sticker — reply to an image or video')
        }
        return processOrdinaryMedia(sock, ctx, async () => {
          const buf = await downloadOrdinaryMedia(target, tm[t], t === 'imageMessage' ? 8 * MiB : 20 * MiB)
          if (!buf) return ctx.reply('❌ Failed to download that media.')
          let webp = null
          if (t === 'imageMessage') {
            await checkImageBudget(buf, true)
            webp = await sharp(buf, { ...imageDecode, animated: true })
              .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
              .webp()
              .toBuffer()
              .catch(() => null)
            if (!webp) return ctx.reply('❌ Failed to convert that image to a sticker.')
          } else {
            webp = await videoToSticker(buf).catch(() => null)
            if (!webp) {
              return ctx.reply('❌ Failed to convert that video to a sticker. Try a shorter or smaller video.')
            }
          }
          const sent = await sock
            .sendMessage(ctx.jid, { sticker: withStickerExif(webp) }, { quoted: msg })
            .catch(() => null)
          if (!sent) return ctx.reply('❌ Failed to send the sticker.')
        })
      },
    },
    {
      pattern: 'toimg',
      fromMe: false,
      desc: 'sticker → image (reply to a sticker)',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ Reply to a sticker with .toimg')
        const tm = ctx.unwrap(q)
        if (getContentType(tm) !== 'stickerMessage') return ctx.reply('❌ Reply to a sticker with .toimg')
        return processOrdinaryMedia(sock, ctx, async () => {
          const buf = await downloadOrdinaryMedia(q, tm.stickerMessage, 4 * MiB)
          if (!buf) return ctx.reply('❌ Failed to download that sticker.')
          const png = await sharp(buf, imageDecode).png().toBuffer().catch(() => null)
          if (!png) return ctx.reply('❌ Failed to convert that sticker.')
          await sock.sendMessage(ctx.jid, { image: png, caption: '🖼️ AHMED XMD' }, { quoted: msg }).catch(() => {})
        })
      },
    },
    {
      pattern: 'say',
      fromMe: false,
      desc: 'bot repeats text. .say <text>',
      usage: '.say <text> — the bot repeats it in this chat',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (!args) return ctx.reply('❌ *Use:* .say <text>')
        await sock.sendMessage(ctx.jid, { text: args }).catch(() => {})
      },
    },
    {
      pattern: 'jid',
      fromMe: false,
      desc: 'show JID — reply to a message for that user, else this chat',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const qp = q && q.key ? q.key.participant || q.key.remoteJid : null
        if (qp) {
          return ctx.reply(`┌──── *ᴊɪᴅ* ────┐\n│ 👤 *User JID:* ${qp}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
        }
        await ctx.reply(`┌──── *ᴊɪᴅ* ────┐\n│ 💬 *Chat JID:* ${ctx.jid}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      },
    },
    {
      pattern: 'getjid',
      fromMe: false,
      desc: 'list every group member JID',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.isGroup) return ctx.reply('❌ Group command — use it in a group.')
        const meta =
          (await sock.groupMetadata(ctx.jid).catch(() => null)) ||
          (await ctx.getGroupMeta().catch(() => null))
        const parts = (meta && meta.participants) || []
        if (!parts.length) return ctx.reply('❌ Could not load group members.')
        const lines = parts.map((p, i) => `│ ${i + 1}. ${p.phoneNumber || p.id}`)
        await ctx.reply(
          `┌──── *ɢʀᴏᴜᴘ ᴊɪᴅs* ────┐\n│ 👥 *Members:* ${parts.length}\n${lines.join('\n')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      },
    },
    {
      pattern: 'calc',
      fromMe: false,
      desc: 'calculator. .calc 12*5+3',
      usage: '.calc <expression> — e.g. .calc 12*5+3',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (!args) return ctx.reply('❌ *Use:* .calc <expression>\n◦ *Example:* .calc 12*5+3')
        try {
          const v = calculateExpression(args)
          const out = Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(12)))
          await ctx.reply(`🧮 ${args} = *${out}*`)
        } catch {
          await ctx.reply('❌ Invalid expression. Use numbers and + - * / % ^ ( )')
        }
      },
    },
    {
      pattern: 'time',
      fromMe: false,
      desc: 'current time. .time [city]',
      usage: '.time [city] — e.g. .time Karachi',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const now = new Date()
        if (!args) {
          return ctx.reply(
            `┌──── *ᴛɪᴍᴇ* ────┐\n│ 🕒 *Server time:* ${now.toLocaleString()}\n│ 🌍 *UTC:* ${now.toUTCString()}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ *Tip:* .time Karachi for a city's time`
          )
        }
        try {
          const place = await meteo.geocode(args)
          if (!place) return ctx.reply(`❌ Could not find "${args}".`)
          const fmt = new Intl.DateTimeFormat('en-GB', {
            timeZone: place.timezone,
            weekday: 'long',
            day: 'numeric',
            month: 'long',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
          await ctx.reply(`┌──── *ᴛɪᴍᴇ* ────┐\n│ 🕒 *${place.name}, ${place.country || ''}*\n│ ${fmt.format(now)}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
        } catch {
          await ctx.reply(meteoUnavailable('time'))
        }
      },
    },
    {
      pattern: 'weather',
      fromMe: false,
      desc: 'weather for a city. .weather Karachi',
      usage: '.weather <city> — e.g. .weather Karachi',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (!args) return ctx.reply('❌ *Use:* .weather <city>\n◦ *Example:* .weather Karachi')
        try {
          const place = await meteo.geocode(args)
          if (!place) return ctx.reply(`❌ Could not find "${args}".`)
          const c = await meteo.weather(place)
          await ctx.reply(
            `┌──── *ᴡᴇᴀᴛʜᴇʀ* ────┐\n│ 🌤️ *${place.name}, ${place.country || ''}*\n│ ${WMO[c.weather_code] || '—'}\n│ 🌡️ *Temperature:* ${c.temperature_2m}°C (feels ${c.apparent_temperature}°C)\n│ 💧 *Humidity:* ${c.relative_humidity_2m}%\n│ 💨 *Wind:* ${c.wind_speed_10m} km/h\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        } catch {
          await ctx.reply(meteoUnavailable('weather'))
        }
      },
    },
    {
      pattern: 'shortlink',
      fromMe: false,
      desc: 'shorten a link. .shortlink <url>',
      usage: '.shortlink <url>',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        // First http(s) URL in the command text, or in the quoted
        // message when the command itself carries none.
        const url = ctx.findLink('url')
        if (!url) return ctx.reply('❌ *Use:* .shortlink <url>')
        try {
          const ctrl = new AbortController()
          const t = setTimeout(() => ctrl.abort(), 15000)
          const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`, {
            signal: ctrl.signal,
          }).finally(() => clearTimeout(t))
          const short = (await res.text()).trim()
          if (!/^https:\/\/tinyurl\.com\//.test(short)) throw new Error('bad response')
          await ctx.replyLink(`🔗 *Short link:*\n${short}`)
        } catch {
          await ctx.reply('❌ Shortlink service is not responding right now.')
        }
      },
    },
    {
      pattern: 'qr',
      fromMe: false,
      desc: 'make a QR code. .qr <text or link>',
      usage: '.qr <text or link>',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const data = (args || '').trim()
        if (!data) return ctx.reply('❌ *Use:* .qr <text or link>')
        const url = `https://api.qrserver.com/v1/create-qr-code/?size=512x512&data=${encodeURIComponent(data)}`
        await sock.sendMessage(
          ctx.jid,
          { image: { url }, caption: '🔳 *QR Code* — AHMED XMD' },
          { quoted: msg }
        )
      },
    },
    {
      pattern: 'tr',
      fromMe: false,
      desc: 'translate text. .tr <lang> <text> (or reply to a message)',
      usage: '.tr <lang> <text> — e.g. .tr ur Hello, how are you? Or reply to a message with .tr en',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const raw = (args || '').trim()
        const sp = raw.search(/\s/)
        const lang = (sp === -1 ? raw : raw.slice(0, sp)).toLowerCase()
        let sourceText = sp === -1 ? '' : raw.slice(sp + 1).trim()
        if (!lang || !/^[a-z]{2,3}(-[a-z]{2})?$/i.test(lang)) {
          return ctx.reply('❌ *Use:* .tr <lang> <text>\n◦ *Example:* .tr ur Hello')
        }
        if (!sourceText) {
          const q = ctx.quoted()
          if (q) {
            const qm = ctx.unwrap(q)
            sourceText = (
              qm.conversation ||
              qm.extendedTextMessage?.text ||
              qm.imageMessage?.caption ||
              qm.videoMessage?.caption ||
              ''
            ).trim()
          }
        }
        if (!sourceText) {
          return ctx.reply('❌ *Use:* .tr <lang> <text> — or reply to a message with .tr <lang>')
        }
        try {
          const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(sourceText)}`
          const d = await fetchJson(url)
          const translated = (d?.[0] || []).map((seg) => seg?.[0] || '').join('').trim()
          if (!translated) throw new Error('empty translation')
          await ctx.reply(`🌐 *Translation (${lang}):*\n${translated}`)
        } catch {
          await ctx.reply('❌ Translation service is not responding right now.')
        }
      },
    },
    {
      pattern: 'ss',
      fromMe: false,
      desc: 'screenshot a website. .ss <url>',
      usage: '.ss <url> — e.g. .ss google.com',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        let url = (args || '').trim()
        if (!url) return ctx.reply('❌ *Use:* .ss <url>')
        if (!/^https?:\/\//i.test(url)) url = `https://${url}`
        const shot = `https://s0.wp.com/mshots/v1/${encodeURIComponent(url)}?w=1024`
        await sock.sendMessage(
          ctx.jid,
          {
            image: { url: shot },
            caption: `📸 *Screenshot:* ${url}\n◦ A first visit can show a placeholder while the shot is generated — try again in a few seconds.`,
          },
          { quoted: msg }
        )
      },
    },
    {
      pattern: 'linkinfo',
      fromMe: false,
      desc: 'info about a link. .linkinfo <url>',
      usage: '.linkinfo <url> — or reply to a message containing a link',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const url = ctx.findLink('url')
        if (!url) return ctx.reply('❌ *Use:* .linkinfo <url>')
        // Same preview fetch the bot's link cards use (lib/linkpreview).
        const info = await fetchLinkPreview(url).catch(() => null)
        if (!info) {
          return ctx.reply('❌ Could not read that link — the site may be down or blocking previews.')
        }
        const pageUrl = info['canonical-url'] || url
        let site = ''
        try {
          site = new URL(pageUrl).hostname.replace(/^www\./, '')
        } catch {}
        const desc = (info.description || '').trim()
        const lines = ['┌──── *ʟɪɴᴋ ɪɴꜰᴏ* ────┐']
        lines.push(`│ 📄 *Title:* ${info.title || '—'}`)
        if (site) lines.push(`│ 🌐 *Site:* ${site}`)
        if (desc) lines.push(`│ 📝 *Description:* ${desc.length > 200 ? `${desc.slice(0, 197)}…` : desc}`)
        lines.push(`│ 🔗 ${pageUrl}`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        // replyLink attaches the native preview card for the URL in
        // the box (the canonical URL line above).
        await ctx.replyLink(lines.join('\n'))
      }),
    },
    {
      pattern: 'fullss',
      fromMe: false,
      desc: 'full-page screenshot of a website. .fullss <url>',
      usage: '.fullss <url> — e.g. .fullss en.wikipedia.org/wiki/WhatsApp',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const found = ctx.findLink('url')
        if (!found) return ctx.reply('❌ *Use:* .fullss <url>')
        const url = /^https?:\/\//i.test(found) ? found : `https://${found}`
        // thum.io's full-page renderer (verified live 2026-11-24:
        // the WhatsApp Wikipedia page came back 600×7894 — a real
        // full page, not a viewport shot). It renders slowly, so
        // the timeout is generous. .ss (WP mShots) is untouched.
        let buf = null
        try {
          const ctrl = new AbortController()
          const t = setTimeout(() => ctrl.abort(), 45000)
          const res = await fetch(`https://image.thum.io/get/fullpage/${url}`, {
            signal: ctrl.signal,
            redirect: 'follow',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36',
            },
          }).finally(() => clearTimeout(t))
          if (res && res.ok) buf = Buffer.from(await res.arrayBuffer())
        } catch {}
        if (!buf || !buf.length) {
          return ctx.reply('❌ Could not take that screenshot — the site may be down or too slow.')
        }
        // It must actually be an image, and a huge one is shrunk to
        // a sendable JPEG before it goes out.
        let out = buf
        try {
          const meta = await sharp(buf).metadata()
          if (!meta.width || !meta.height) throw new Error('not an image')
          if (buf.length > 10 * 1024 * 1024) {
            out = await sharp(buf)
              .resize({ width: 800, withoutEnlargement: true })
              .jpeg({ quality: 80 })
              .toBuffer()
          }
        } catch {
          return ctx.reply('❌ Could not take that screenshot — the service returned something unreadable.')
        }
        await sock.sendMessage(ctx.jid, { image: out, caption: `📸 Full page: ${url}` }, { quoted: msg })
      }),
    },
    {
      pattern: 'define',
      fromMe: false,
      desc: 'dictionary meaning. .define <word>',
      usage: '.define <word>',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const word = (args || '').trim().split(/\s+/)[0]
        if (!word) return ctx.reply('❌ *Use:* .define <word>')
        try {
          const d = await fetchJson(
            `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`
          )
          const entry = Array.isArray(d) ? d[0] : null
          const meaning = entry?.meanings?.[0]
          const def = meaning?.definitions?.[0]?.definition
          if (!entry || !def) throw new Error('not found')
          await ctx.reply(
            `┌──── *ᴅᴇꜰɪɴᴇ* ────┐\n│ 📖 *${entry.word}*\n│ 🏷️ *Type:* ${meaning.partOfSpeech || '—'}\n│ 📝 ${def}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        } catch {
          await ctx.reply(`❌ No definition found for "${word}".`)
        }
      },
    },
    {
      pattern: 'currency',
      fromMe: false,
      desc: 'convert currency. .currency 100 USD PKR',
      usage: '.currency <amount> <FROM> <TO> — e.g. .currency 100 USD PKR',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const parts = (args || '').trim().split(/\s+/)
        const amount = parseFloat(parts[0])
        const from = (parts[1] || '').toUpperCase()
        const to = (parts[2] || '').toUpperCase()
        if (!parts[2] || Number.isNaN(amount) || !/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
          return ctx.reply('❌ *Use:* .currency <amount> <FROM> <TO>\n◦ *Example:* .currency 100 USD PKR')
        }
        try {
          const d = await fetchJson(`https://open.er-api.com/v6/latest/${from}`)
          const rate = d?.rates?.[to]
          if (!rate) throw new Error('no rate')
          const converted = amount * rate
          const fmt = (n) =>
            n.toLocaleString('en-US', { maximumFractionDigits: 2 })
          await ctx.reply(
            `┌──── *ᴄᴜʀʀᴇɴᴄʏ* ────┐\n│ 💱 *${fmt(amount)} ${from}* = *${fmt(converted)} ${to}*\n│ 📈 *Rate:* 1 ${from} = ${rate} ${to}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        } catch {
          await ctx.reply('❌ Currency service is not responding right now, or a code is wrong.')
        }
      },
    },
    {
      pattern: 'passgen',
      fromMe: false,
      desc: 'generate a strong 14-character password',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const sets = [
          'ABCDEFGHJKLMNPQRSTUVWXYZ',
          'abcdefghijkmnpqrstuvwxyz',
          '23456789',
          '!@#$%^&*()-_=+',
        ]
        const all = sets.join('')
        const chars = sets.map((s) => s[crypto.randomInt(s.length)]) // one from each set
        while (chars.length < 14) chars.push(all[crypto.randomInt(all.length)])
        // Fisher–Yates shuffle with crypto randomness.
        for (let i = chars.length - 1; i > 0; i--) {
          const j = crypto.randomInt(i + 1)
          ;[chars[i], chars[j]] = [chars[j], chars[i]]
        }
        await ctx.reply(`🔐 *Your new password:*\n\`${chars.join('')}\`\n◦ Keep it somewhere safe — do not share it.`)
      },
    },
    {
      pattern: 'pp',
      fromMe: false,
      desc: 'profile picture of a user (reply, tag, or yourself)',
      usage: '.pp [@user] — reply to a message or tag a user; no argument = your own picture',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const targets = ctx.mentionedJids()
        const target = targets[0] || ctx.sender
        const url = await sock.profilePictureUrl(target, 'image').catch(() => null)
        if (!url) return ctx.reply('❌ No profile picture found (or it is hidden).')
        await sock.sendMessage(
          ctx.jid,
          { image: { url }, caption: '🖼️ *Profile picture* — AHMED XMD' },
          { quoted: msg }
        )
      },
    },
    {
      pattern: 'whois',
      fromMe: false,
      desc: 'user info — DP, name, number, bio (tag, reply, or DM)',
      usage: '.whois [@user] — tag a user, reply to their message, or use it in a DM',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        // Levanter's whois flow (plugins/profile.js), adapted:
        // target = mention → quoted sender → DM partner → self; the
        // target is resolved LID→phone (Levanter's getJid) before
        // the number is shown; bio comes from fetchStatus; the DP
        // is sent from its URL with the box as caption.
        const ci = anyContextInfo(ctx.m)
        const mentions = ci?.mentionedJid || []
        const q = ctx.quoted()
        let target = mentions[0] || q?.key?.participant || null
        if (!target) target = ctx.isGroup ? ctx.sender : ctx.jid

        // LID→PN resolution (Levanter's getJid equivalent). Sources,
        // in order: (1) group metadata — a LID participant entry
        // pairs the LID with its phoneNumber; (2) Baileys' signal
        // LID mapping, learned from live traffic.
        if (target.endsWith('@lid')) {
          if (ctx.isGroup) {
            const meta0 = await ctx.getGroupMeta().catch(() => null)
            const p0 = meta0?.participants?.find(
              (x) => userPart(x.id) === userPart(target) || userPart(x.lid || '') === userPart(target)
            )
            if (p0?.phoneNumber) target = p0.phoneNumber
          }
          if (target.endsWith('@lid') && sock.signalRepository?.lidMapping?.getPNForLID) {
            const pn = await sock.signalRepository.lidMapping
              .getPNForLID(target)
              .catch(() => null)
            if (pn) target = pn
          }
        }
        const num = digits(target)

        // Bio/About via fetchStatus (rc13 returns the USync list;
        // entry.status = { status, setAt }). Privacy varies — any
        // failure or empty value simply omits the lines, exactly as
        // Levanter only appends them when a status exists.
        let bio = null
        let setAt = null
        try {
          const res = await sock.fetchStatus(target)
          const st = Array.isArray(res) ? res[0]?.status : null
          if (st && typeof st.status === 'string' && st.status.trim()) {
            bio = st.status.trim()
            if (st.setAt) {
              const d = new Date(st.setAt)
              if (!Number.isNaN(d.getTime())) {
                setAt = d.toLocaleDateString('en-GB', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })
              }
            }
          }
        } catch {}

        // Name (Levanter's getName equivalent) — real sources only,
        // never invented: the target's own pushName when the target
        // is the sender, a group participant's name/notify field
        // (matched under either identity form), or an onWhatsApp
        // entry if it ever carries one. Else omitted.
        let name = null
        if (num === digits(ctx.sender) && ctx.pushName && ctx.pushName !== 'User') {
          name = ctx.pushName
        }
        if (!name && ctx.isGroup) {
          const meta = await ctx.getGroupMeta().catch(() => null)
          const p = meta?.participants?.find(
            (x) =>
              userPart(x.id) === userPart(target) ||
              userPart(x.phoneNumber || '') === userPart(target) ||
              userPart(x.lid || '') === userPart(target)
          )
          if (p) name = p.name || p.notify || null
        }
        if (!name && sock.onWhatsApp) {
          const wa = await sock.onWhatsApp(num).catch(() => null)
          const first = Array.isArray(wa) ? wa[0] : null
          if (first && (first.name || first.notify)) name = first.name || first.notify
        }

        const lines = ['┌──── *ᴡʜᴏɪs* ────┐']
        if (name) lines.push(`│ 👤 *Name:* ${name}`)
        lines.push(`│ 📱 *Number:* +${num}`)
        if (bio) lines.push(`│ 📝 *Bio:* ${bio}`)
        if (setAt) lines.push(`│ 🕐 *Bio set:* ${setAt}`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        const box = lines.join('\n')

        // DP — Levanter sends it from the profile-picture URL
        // (sendFromUrl). If the DP send itself fails, fall back to
        // the text box — the user always gets an answer.
        const dp = await sock.profilePictureUrl(target, 'image').catch(() => null)
        if (dp) {
          const sent = await sock
            .sendMessage(ctx.jid, { image: { url: dp }, caption: box }, { quoted: msg })
            .catch(() => null)
          if (!sent) await ctx.reply(box)
        } else {
          await ctx.reply(box)
        }
      }),
    },
    {
      pattern: 'tomp3',
      fromMe: false,
      desc: 'video → mp3 audio (reply to a video)',
      usage: '.tomp3 — reply to a video',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        // Quoted video is the required path; a video sent together
        // with the command (caption command) works too — same
        // target resolution as .sticker.
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        if (getContentType(tm) !== 'videoMessage') {
          return ctx.reply('❌ *Use:* reply to a video with .tomp3')
        }
        return processOrdinaryMedia(sock, ctx, async () => {
          const buf = await downloadOrdinaryMedia(target, tm.videoMessage, 20 * MiB)
          if (!buf) return ctx.reply('❌ Failed to download that video.')
          const mp3 = await videoToMp3(buf).catch(() => null)
          if (!mp3) return ctx.reply('❌ Could not convert that video to audio.')
          await sock.sendMessage(
            ctx.jid,
            { audio: mp3, mimetype: 'audio/mpeg', fileName: 'ahmed-xmd.mp3' },
            { quoted: msg }
          )
        })
      },
    },
    {
      pattern: 'vv',
      fromMe: false,
      desc: 'open a view-once message (reply to it)',
      usage: '.vv — reply to a view-once image, video, voice note or text',
      type: 'tools',
      handler: vvOpen,
    },
    {
      pattern: 'vv2',
      fromMe: false,
      desc: 'open a view-once message, sent to your DM',
      usage: '.vv2 — reply to a view-once image, video or voice note',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        // .vv2 = the same proven opener as .vv (stored original +
        // arrival-captured copy), delivered to the sender's DM
        // instead of this chat. The old quoted-copy download path
        // is gone — quoted copies carry no media key, which is why
        // it leaked a raw download error to the user.
        let dest = ctx.sender || msg.key.participant || msg.key.remoteJid || ''
        if (String(dest).endsWith('@g.us')) dest = msg.key.participant || ''
        dest = String(dest).replace(/:\\d+@/, '@')
        if (!dest || dest.endsWith('@g.us') || dest.endsWith('@broadcast') || dest.endsWith('@newsletter')) {
          return ctx.reply('❌ Could not find your DM.')
        }
        ctx._vvDest = dest
        ctx._vvSent = false
        await vvOpen(sock, msg, args, ctx)
        if (ctx._vvSent && dest !== ctx.jid) {
          await sock.sendMessage(ctx.jid, { text: '✅ Sent to your DM.' }, { quoted: msg })
        }
      }),
    },
    {
      pattern: 'setvv',
      fromMe: false,
      desc: 're-send a message as view-once (reply to it)',
      usage: '.setvv — reply to an image, video, voice note or text',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const USAGE = '❌ *Use:* reply to an image, video, voice note or text with .setvv'
        const q = ctx.quoted()
        if (!q) return ctx.reply(USAGE)
        // Resolve the STORED original first (same lesson as .vv):
        // the quoted copy inside a reply often carries no media key
        // — in the LID era it can be a shell — so downloading from
        // it fails. The arrival store holds the real proto.
        const voProto = ctx.session?._voProtos?.get(q.key.id)
        const stored = voProto || getViewOnceCache(ctx.session, ctx.jid, q.key.id)
        const source = stored ? { key: stored.key, message: stored.message } : q
        // Unwrap ephemeral (or view-once) wrappers if present — the
        // normal case here is a plain message being made view-once.
        const { innerType, innerMsg } = unwrapViewOnce(source.message)

        // Text — Baileys' generateWAMessageContent wraps ANY content
        // (text included) in a viewOnceMessage when viewOnce is set,
        // so { text, viewOnce: true } is a real view-once text.
        if (innerType === 'conversation' || innerType === 'extendedTextMessage') {
          const txt = innerType === 'conversation' ? innerMsg : innerMsg?.text
          if (typeof txt === 'string' && txt.trim()) {
            await sock.sendMessage(ctx.jid, { text: txt, viewOnce: true }, { quoted: msg })
            return
          }
          return ctx.reply(USAGE)
        }

        if (innerType !== 'imageMessage' && innerType !== 'videoMessage' && innerType !== 'audioMessage') {
          return ctx.reply(USAGE)
        }

        let buf = await withTimeout(downloadMediaMessage(source, 'buffer', {}), 30000).catch(() => null)
        if (!buf && stored) buf = await withTimeout(downloadMediaMessage(q, 'buffer', {}), 30000).catch(() => null)
        if (!buf) return ctx.reply('❌ Could not fetch that media — please try again.')

        const caption = innerMsg?.caption || undefined
        if (innerType === 'imageMessage') {
          await withTimeout(sock.sendMessage(ctx.jid, { image: buf, viewOnce: true, caption }, { quoted: msg }), 45000)
        } else if (innerType === 'videoMessage') {
          await withTimeout(sock.sendMessage(ctx.jid, { video: buf, viewOnce: true, caption }, { quoted: msg }), 45000)
        } else {
          await withTimeout(
            sock.sendMessage(
              ctx.jid,
              {
                audio: buf,
                mimetype: innerMsg?.mimetype || 'audio/ogg; codecs=opus',
                ptt: !!innerMsg?.ptt,
                viewOnce: true,
              },
              { quoted: msg }
            ),
            45000
          )
        }
      }),
    },
    {
      pattern: 'remind',
      fromMe: false,
      desc: 'set a reminder. .remind 5m <text>',
      usage: '.remind <10s|5m|2h> <text> — max 24h',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const m = /^(\d+)\s*(s|m|h)\s+([\s\S]+)$/.exec((args || '').trim())
        if (!m) return ctx.reply('❌ *Use:* .remind <10s|5m|2h> <text>\n◦ *Example:* .remind 5m Call Ahmed')
        const mult = { s: 1000, m: 60000, h: 3600000 }[m[2]]
        const ms = Number(m[1]) * mult
        if (!ms || ms > 24 * 3600000) {
          return ctx.reply('❌ Reminder time must be between 1 second and 24 hours.')
        }
        const note = m[3].trim()
        const token = `${m[1]}${m[2]}`
        const sender = ctx.sender
        const timer = setTimeout(() => {
          sock
            .sendMessage(ctx.jid, {
              text: `⏰ *Reminder* @${digits(sender)} — ${note}`,
              mentions: [sender],
            })
            .catch(() => {})
        }, ms)
        timer.unref?.()
        await ctx.reply(`✅ *Reminder set for ${token}:* ${note}\n◦ (clears if the bot restarts)`)
      }),
    },
    {
      pattern: 'note',
      fromMe: false,
      desc: 'save a personal note. .note <text>',
      usage: '.note <text> — see them with .notes',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const text = (args || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .note <text>')
        const s = ctx.session.settings
        if (!s.userNotes) s.userNotes = {}
        if (!Array.isArray(s.userNotes[ctx.sender])) s.userNotes[ctx.sender] = []
        s.userNotes[ctx.sender].push(text)
        ctx.saveSettings()
        await ctx.reply(`✅ *Note saved* — you have ${s.userNotes[ctx.sender].length} note(s). See them with ${ctx.prefix}notes`)
      }),
    },
    {
      pattern: 'notes',
      fromMe: false,
      desc: 'list your saved notes',
      usage: '.notes',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const list = ctx.session.settings.userNotes?.[ctx.sender] || []
        if (!list.length) return ctx.reply('📝 *No notes yet.*\n◦ Add one with .note <text>')
        const lines = list.map((n, i) => `│ ${i + 1}. ${n}`)
        await ctx.reply(`┌──── *ʏᴏᴜʀ ɴᴏᴛᴇs* ────┐\n${lines.join('\n')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ Delete with ${ctx.prefix}delnote <number>`)
      }),
    },
    {
      pattern: 'delnote',
      fromMe: false,
      desc: 'delete a saved note by number. .delnote 2',
      usage: '.delnote <number> — see numbers with .notes',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const list = s.userNotes?.[ctx.sender] || []
        const n = parseInt((args || '').trim(), 10)
        if (!list.length) return ctx.reply('📝 *No notes yet.*')
        if (!Number.isInteger(n) || n < 1 || n > list.length) {
          return ctx.reply(`❌ *Use:* .delnote <1-${list.length}>`)
        }
        const [removed] = list.splice(n - 1, 1)
        ctx.saveSettings()
        await ctx.reply(`🗑️ *Note deleted:* ${removed}`)
      }),
    },
    {
      pattern: 'wiki',
      fromMe: false,
      desc: 'Wikipedia summary. .wiki <topic>',
      usage: '.wiki <topic> — e.g. .wiki Albert Einstein',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const topic = (args || '').trim()
        if (!topic) return ctx.reply('❌ *Use:* .wiki <topic>')
        try {
          const ctrl = new AbortController()
          const t = setTimeout(() => ctrl.abort(), 15000)
          const res = await fetch(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic.replace(/\s+/g, '_'))}`,
            { signal: ctrl.signal, headers: { 'User-Agent': 'AHMED-XMD-Bot/1.0 (WhatsApp bot)' } }
          ).finally(() => clearTimeout(t))
          if (!res.ok) throw new Error(`http ${res.status}`)
          const d = await res.json()
          if (!d?.extract || !String(d.extract).trim()) throw new Error('not found')
          const extract = String(d.extract).trim()
          const short = extract.length > 700 ? extract.slice(0, 700).trimEnd() + '…' : extract
          const page = d.content_urls?.desktop?.page || ''
          await ctx.replyLink(
            `┌──── *ᴡɪᴋɪᴘᴇᴅɪᴀ* ────┐\n│ 📚 *${d.title || topic}*\n│ ${short}${page ? `\n│ 🔗 ${page}` : ''}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        } catch {
          await ctx.reply(`❌ No Wikipedia article found for "${topic}".`)
        }
      }),
    },
    {
      pattern: 'unit',
      fromMe: false,
      desc: 'convert units. .unit 10 km mi',
      usage: '.unit <value> <from> <to> — km/mi, m/ft, cm/in, kg/lb, g/oz, l/gal, c/f, mb/gb',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const PAIRS = 'km↔mi, m↔ft, cm↔in, kg↔lb, g↔oz, l↔gal, c↔f, mb↔gb'
        const parsed = parseConversionInput(args, UNIT_ALIASES)
        if (!parsed) {
          return ctx.reply(`❌ *Use:* .unit <value> <from> <to>\n◦ *Example:* .unit 10 km mi\n◦ *Supported:* ${PAIRS}`)
        }
        const { value, from, to } = parsed
        const out = convertUnit(value, from, to)
        if (out == null) {
          return ctx.reply(`❌ Cannot convert ${from} to ${to}.\n◦ *Supported pairs:* ${PAIRS}`)
        }
        if (!Number.isFinite(out)) return ctx.reply('❌ Conversion result is outside the supported range.')
        const fmt = (n) => String(parseFloat(n.toFixed(6)))
        await ctx.reply(`┌──── *ᴜɴɪᴛ* ────┐\n│ 🔁 *${fmt(value)} ${from}* = *${fmt(out)} ${to}*\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      }),
    },
    {
      pattern: 'morse',
      fromMe: false,
      desc: 'text ↔ morse code. .morse <text or code>',
      usage: '.morse <text> — or paste morse (. - /) to decode it',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const input = (args || '').trim()
        if (!input) return ctx.reply('❌ *Use:* .morse <text> — or paste morse code to decode')
        const looksMorse = /^[.\-/ ]+$/.test(input) && /[.-]/.test(input)
        if (looksMorse) {
          const decoded = input
            .split(/\s*\/\s*/)
            .map((word) =>
              word
                .split(/\s+/)
                .filter(Boolean)
                .map((code) => MORSE_REVERSE[code] || '?')
                .join('')
            )
            .join(' ')
          return ctx.reply(`┌──── *ᴍᴏʀsᴇ* ────┐\n│ 🔤 ${decoded}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
        }
        const encoded = input
          .toUpperCase()
          .split(/\s+/)
          .map((word) => [...word].map((ch) => MORSE_MAP[ch] || ch).join(' '))
          .join(' / ')
        await ctx.reply(`┌──── *ᴍᴏʀsᴇ* ────┐\n│ ${encoded}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      }),
    },
    {
      pattern: 'age',
      fromMe: false,
      desc: 'age from a birth date. .age 15-06-2005',
      usage: '.age <DD-MM-YYYY> — e.g. .age 15-06-2005',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const USAGE = '❌ *Use:* .age <DD-MM-YYYY>\n◦ *Example:* .age 15-06-2005'
        const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec((args || '').trim())
        if (!m) return ctx.reply(USAGE)
        const day = Number(m[1])
        const month = Number(m[2])
        const year = Number(m[3])
        const result = civilAge(day, month, year)
        if (!result) return ctx.reply(USAGE)
        if (result.future) return ctx.reply('❌ That date is in the future.')
        const { years: y, months: mo, days: d, daysToBirthday: daysTo } = result
        const bdayLine =
          daysTo === 0 ? '🎂 *Today is the birthday!*' : `🎂 *Next birthday:* in ${daysTo} day(s)`
        await ctx.reply(
          `┌──── *ᴀɢᴇ* ────┐\n│ 📅 *Born:* ${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}-${year}\n│ 🎈 *Age:* ${y} years, ${mo} months, ${d} days\n│ ${bdayLine}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      }),
    },
    {
      pattern: 'ison',
      fromMe: false,
      desc: 'check if a number is on WhatsApp. .ison <number>',
      usage: '.ison <number with country code> — e.g. .ison 923001234567',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const num = (args || '').replace(/\D/g, '')
        if (num.length < 7 || num.length > 15) {
          return ctx.reply('❌ *Use:* .ison <number with country code>\n◦ *Example:* .ison 923001234567')
        }
        const res = await sock.onWhatsApp(num).catch(() => null)
        const hit = Array.isArray(res) ? res[0] : res
        if (!hit) return ctx.reply('❌ Could not check that number right now. Please try again.')
        if (hit.exists) {
          return ctx.reply(
            `┌──── *ᴡʜᴀᴛsᴀᴘᴘ ᴄʜᴇᴄᴋ* ────┐\n│ ✅ *+${num} is on WhatsApp*\n│ 🆔 ${hit.jid || `${num}@s.whatsapp.net`}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        }
        await ctx.reply(`❌ +${num} is not on WhatsApp.`)
      }),
    },
    {
      pattern: 'check',
      aliases: ['checkban', 'bancheck'],
      fromMe: false,
      desc: 'check a number on WhatsApp (active or not). .check <number>',
      usage: '.check <number with country code> — e.g. .check 923001234567',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const num = (args || '').replace(/\D/g, '')
        if (num.length < 7 || num.length > 15) {
          return ctx.reply('❌ *Use:* .check <number with country code>\n◦ *Example:* .check 923001234567')
        }
        const withTimeout = (p, ms) =>
          Promise.race([
            Promise.resolve(p).catch(() => null),
            new Promise((r) => setTimeout(() => r(null), ms)),
          ])
        const res = await withTimeout(sock.onWhatsApp(num), 15000)
        const hit = Array.isArray(res) ? res[0] : res
        if (!hit || typeof hit.exists !== 'boolean') {
          return ctx.reply(
            '┌──── *ɴᴜᴍʙᴇʀ ᴄʜᴇᴄᴋ* ────┐\n' +
              `│ ⚠️ *+${num}*\n` +
              '│ Could not check — WhatsApp did not reply.\n' +
              '│ Please try again in a moment.\n' +
              '└━━━━━━━━━━━━━━━━━━━━━━━━┘\n' +
              '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
          )
        }
        if (hit.exists) {
          const jid = hit.jid || `${num}@s.whatsapp.net`
          // Supporting signals only — privacy may hide both, never required.
          const [dp, status] = await Promise.all([
            withTimeout(sock.profilePictureUrl(jid, 'image'), 6000),
            withTimeout(sock.fetchStatus(jid), 6000),
          ])
          const lines = [
            '┌──── *ɴᴜᴍʙᴇʀ ᴄʜᴇᴄᴋ* ────┐',
            `│ ✅ *+${num} — Active*`,
            '│ This number is registered on WhatsApp,',
            '│ no sign of a ban.',
          ]
          if (dp) lines.push('│ 🖼️ Profile picture: yes')
          const statusText = status && (status.status || status.setAt ? status.status : null)
          if (statusText) lines.push(`│ 💬 About: ${String(statusText).slice(0, 60)}`)
          lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘', '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !')
          return ctx.reply(lines.join('\n'))
        }
        await ctx.reply(
          '┌──── *ɴᴜᴍʙᴇʀ ᴄʜᴇᴄᴋ* ────┐\n' +
            `│ ❌ *+${num} — Not on WhatsApp*\n` +
            '│ This number is not registered on WhatsApp.\n' +
            '│ It may be banned, deleted, or never\n' +
            '│ registered — any of these is possible.\n' +
            '│ WhatsApp does not share permanent or\n' +
            '│ temporary ban information.\n' +
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘\n' +
            '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
        )
      }),
    },
    {
      pattern: 'ip',
      fromMe: false,
      desc: 'IP address info. .ip <address>',
      usage: '.ip <address> — e.g. .ip 8.8.8.8',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const USAGE = '❌ *Use:* .ip 8.8.8.8'
        const ip = (args || '').trim()
        if (!net.isIP(ip)) return ctx.reply(USAGE)
        if (isPrivateIp(ip)) {
          return ctx.reply(`🔒 *${ip}* is a private/local address — it has no public info.`)
        }
        // Keyless: ipapi.co first (HTTPS), ip-api.com as fallback.
        // Only fields the API actually returns go into the box.
        let fields = null
        try {
          const d = await fetchJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`, 12000)
          if (d && !d.error && (d.country_name || d.city || d.org)) {
            fields = [
              ['IP', d.ip || ip],
              ['Country', d.country_name],
              ['Region', d.region],
              ['City', d.city],
              ['Organization', d.org],
              ['Timezone', d.timezone],
            ]
          }
        } catch {}
        if (!fields) {
          try {
            const d = await fetchJson(
              `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,message,query,country,regionName,city,isp,org,timezone`,
              12000
            )
            if (d && d.status === 'success') {
              fields = [
                ['IP', d.query || ip],
                ['Country', d.country],
                ['Region', d.regionName],
                ['City', d.city],
                ['ISP', d.isp],
                ['Organization', d.org],
                ['Timezone', d.timezone],
              ]
            } else if (d && /private|reserved/i.test(d.message || '')) {
              return ctx.reply(`🔒 *${ip}* is a private/local address — it has no public info.`)
            }
          } catch {}
        }
        if (!fields) return ctx.reply('❌ Could not look up that IP right now. Please try again.')
        const lines = ['┌──── *ɪᴘ ɪɴꜰᴏ* ────┐']
        for (const [label, value] of fields) {
          if (value) lines.push(`│ 🌐 *${label}:* ${value}`)
        }
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        await ctx.reply(lines.join('\n'))
      }),
    },
    {
      pattern: 'img',
      fromMe: false,
      desc: 'search images by name. .img <query>',
      usage: '.img <query> — e.g. .img cat',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const query = (args || '').trim()
        if (!query) return ctx.reply('❌ *Use:* .img <query>')
        // Keyless sources: Openverse first, Wikimedia Commons as the
        // fallback (both verified live from the sandbox).
        let urls = await searchImagesOpenverse(query).catch(() => [])
        if (!urls.length) urls = await searchImagesCommons(query).catch(() => [])
        if (!urls.length) {
          return ctx.reply(`❌ No images found for "${query}".`)
        }
        const bufs = []
        for (const u of urls) {
          if (bufs.length >= 3) break
          const buf = await fetchBuf(u, 20000, { 'User-Agent': 'AHMED-XMD-Bot/1.0' })
          if (buf && buf.length <= 8 * 1024 * 1024) bufs.push(buf)
        }
        if (!bufs.length) {
          return ctx.reply(`❌ Found results for "${query}" but could not download any image.`)
        }
        for (let i = 0; i < bufs.length; i++) {
          await sock.sendMessage(
            ctx.jid,
            {
              image: bufs[i],
              caption: i === 0 ? `🖼️ *Results for:* ${query}` : undefined,
            },
            { quoted: msg }
          )
        }
      }),
    },
    {
      pattern: 'tts',
      fromMe: false,
      desc: 'text → voice note. .tts [lang] <text>',
      usage: '.tts <text> — or .tts ur <text> for a language code',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const raw = (args || '').trim()
        if (!raw) return ctx.reply('❌ *Use:* .tts [lang] <text>\n◦ *Example:* .tts ur Assalam o Alaikum')
        let lang = 'en'
        let text = raw
        const tokens = raw.split(/\s+/)
        if (tokens.length > 1 && /^[a-z]{2}$/i.test(tokens[0])) {
          lang = tokens[0].toLowerCase()
          text = tokens.slice(1).join(' ')
        }
        const chunks = splitTtsText(text)
        if (!chunks) return ctx.reply('❌ That text is too long for one voice note. Send it in smaller parts.')
        try {
          return await runMediaJob(mediaSessionId(sock), async () => {
            const voice = await buildTtsVoiceNote({ lang, chunks, ffmpegPath })
            await sock.sendMessage(ctx.jid, voice, { quoted: msg })
          })
        } catch (e) {
          if (e?.code === 'MEDIA_BUSY') return ctx.reply('Media is busy. Try again in a moment.')
          return ctx.reply('❌ Voice note could not be created right now. Please try again.')
        }
      }),
    },
    {
      pattern: 'setschedule',
      fromMe: false,
      desc: 'schedule a message in this chat. .setschedule 2h <text>',
      usage: '.setschedule <10m|2h|1d> <text> — sent by the bot at that time (PKT)',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const m = /^(\d+)\s*(s|m|h|d)\s+([\s\S]+)$/.exec((args || '').trim())
        if (!m) {
          return ctx.reply('❌ *Use:* .setschedule <10m|2h|1d> <text>\n◦ *Example:* .setschedule 2h Meeting in the group')
        }
        const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000 }[m[2]]
        const ms = Number(m[1]) * mult
        if (!ms || ms < 10000 || ms > 30 * 86400000) {
          return ctx.reply('❌ Schedule time must be between 10 seconds and 30 days.')
        }
        const text = m[3].trim()
        const { enqueueSchedule } = require('../lib/schedule-runner')
        const fireAt = Date.now() + ms
        if (!text) return ctx.reply('❌ Enter the message you want to schedule.')
        const saved = await enqueueSchedule(ctx.session, {
          id: crypto.randomUUID(),
          state: 'pending',
          chatJid: ctx.jid,
          fireAt,
          text,
        })
        if (!saved) {
          return ctx.reply(`❌ Could not confirm that the message was scheduled. Check ${ctx.prefix}getschedule before trying again.`)
        }
        await ctx.reply(`✅ *Message scheduled*\n◦ *At:* ${pktTimeString(fireAt)}\n◦ *Text:* ${text}`)
      }),
    },
    {
      pattern: 'getschedule',
      fromMe: false,
      desc: 'list scheduled messages in this chat',
      usage: '.getschedule',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const { visibleSchedules } = require('../lib/schedule-runner')
        const list = visibleSchedules(ctx.session.settings, ctx.jid)
        if (!list.length) {
          return ctx.reply(`🗓️ No scheduled messages in this chat.\n◦ *Set one:* ${ctx.prefix}setschedule 2h <text>`)
        }
        const lines = ['┌──── *sᴄʜᴇᴅᴜʟᴇᴅ* ────┐']
        list.forEach((x, i) => {
          const status = x.state === 'unknown' ? ' [delivery unconfirmed; not retried]' :
            x.state === 'failed' ? ' [not sent]' : x.state === 'sending' ? ' [sending]' : ''
          lines.push(`│ ${i + 1}. *${pktTimeString(x.fireAt)}* — ${String(x.text).slice(0, 60)}${status}`)
        })
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        lines.push(`◦ *Cancel:* ${ctx.prefix}delschedule <number>`)
        await ctx.reply(lines.join('\n'))
      }),
    },
    {
      pattern: 'delschedule',
      fromMe: false,
      desc: 'cancel a scheduled message by number. .delschedule 1',
      usage: '.delschedule <number> — see numbers with .getschedule',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const { cancelSchedule, visibleSchedules } = require('../lib/schedule-runner')
        const mine = visibleSchedules(ctx.session.settings, ctx.jid)
        const n = parseInt((args || '').trim(), 10)
        if (!mine.length) return ctx.reply('🗓️ No scheduled messages in this chat.')
        if (!Number.isInteger(n) || n < 1 || n > mine.length) {
          return ctx.reply(`❌ *Use:* .delschedule <1-${mine.length}>`)
        }
        const target = mine[n - 1]
        const outcome = await cancelSchedule(ctx.session, target)
        if (outcome === 'sending') return ctx.reply('❌ This message is already being sent and cannot be cancelled.')
        if (outcome === 'missing') return ctx.reply('❌ That scheduled message is no longer in this chat’s queue.')
        if (outcome === 'unconfirmed') return ctx.reply('❌ Could not confirm the cancellation.')
        await ctx.reply(`🗑️ *Schedule cancelled:* ${String(target.text).slice(0, 60)}`)
      }),
    },
    {
      pattern: 'ocr',
      fromMe: false,
      desc: 'read the text inside a photo (offline OCR)',
      usage: '.ocr — reply to an image',
      type: 'tools',
      handler: safe(async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        const target = q || msg
        const tm = ctx.unwrap(target)
        if (getContentType(tm) !== 'imageMessage') {
          return ctx.reply('❌ *Use:* .ocr — reply to an *image*')
        }
        return processOrdinaryMedia(sock, ctx, async () => {
          const buf = await downloadOrdinaryMedia(target, tm.imageMessage, 8 * MiB)
          if (!buf) return ctx.reply('❌ Failed to download that image.')
          await checkImageBudget(buf)
          await ctx.reply('🔎 Reading the text in that image…')
          const text = await ocrImage(buf).catch(() => null)
          if (!text) return ctx.reply('❌ I could not read any text from that image.')
          return ctx.reply(`📝 *Text found:*\n\n${text.slice(0, 3500)}`)
        })
      }),
    },
  ],
}

// Shared with the .vv keyword engine (lib/xmd-features.js
// vvKeywordTry): a keyword reply opens the view-once through this
// exact opener with delivery redirected to the owner's inbox —
// never a second open/download path.
module.exports.vvOpen = vvOpen
