'use strict'

// ============================================================
// AHMED XMD — lib/upload-host.js
// ONE upload helper for .tourl / .url / .upload / .uploadurl
// (Ahmed's order 2026-12-05: "dono ka kam 1 he ho ga").
//
// ROUTE EVIDENCE (2026-12-05, one-off dynos run ON the
// ahmedxmd-test app itself, output in the app logs):
//  • Direct Catbox — POST https://catbox.moe/user/api.php —
//    from a Heroku dyno: HTTP 412 "Invalid uploader" in ~0.3s,
//    with curl's default UA AND with a full Chrome UA. Catbox
//    blocks the datacenter IP range outright; no header fixes
//    it. (From the sandbox it is worse: total timeout, 000.)
//  • davidcyriltech proxy — POST
//    https://apis.davidcyriltech.my.id/uploader/catbox — from
//    the same dyno: HTTP 200 in ~0.5s, returns a genuine
//    https://files.catbox.moe/... URL.
// => The PROXY is the primary route; direct Catbox stays only
//    as a last-resort fallback. Every attempt is logged with an
//    [upload] tag — the previous handlers logged nothing on the
//    paths that mattered, which is why the 2026-12-05 21:47
//    .tourl failure left no trace in the logs.
// ============================================================

const axios = require('axios')
const FormData = require('form-data')

const CATBOX_API = 'https://catbox.moe/user/api.php'
const CATBOX_PROXY = 'https://apis.davidcyriltech.my.id/uploader/catbox'
const ROUTE_TIMEOUT_MS = 60000

const _ok = (u) => /^https:\/\//i.test(String(u || '').trim())

async function viaProxy(buffer, filename, mimeType) {
  const form = new FormData()
  form.append('file', buffer, { filename, contentType: mimeType || 'application/octet-stream' })
  const res = await axios.post(CATBOX_PROXY, form, {
    headers: { ...form.getHeaders(), Accept: 'application/json' },
    timeout: ROUTE_TIMEOUT_MS,
  })
  const data = res.data || {}
  const url = data.success ? String(data.url || '').trim() : ''
  if (_ok(url)) return url
  throw new Error('proxy returned no url')
}

async function viaDirect(buffer, filename, mimeType) {
  const form = new FormData()
  form.append('reqtype', 'fileupload')
  form.append('fileToUpload', buffer, { filename, contentType: mimeType || 'application/octet-stream' })
  const res = await axios.post(CATBOX_API, form, {
    headers: form.getHeaders(),
    timeout: ROUTE_TIMEOUT_MS,
    responseType: 'text',
  })
  const url = String(res.data || '').trim()
  if (_ok(url)) return url
  throw new Error('catbox returned no url')
}

// Upload a buffer and resolve with the full direct URL.
// Order: proxy (proven from the dyno) → proxy retry on a pure
// network failure → direct Catbox (last resort). Throws an
// Error with .tooLarge set on an HTTP 413 from either route.
async function uploadBuffer(buffer, filename, mimeType) {
  const t0 = Date.now()
  try {
    const url = await viaProxy(buffer, filename, mimeType)
    console.log(`[upload] proxy ok in ${Date.now() - t0}ms -> ${url}`)
    return url
  } catch (e1) {
    if (e1.response && e1.response.status === 413) {
      const err = new Error('file too large')
      err.tooLarge = true
      throw err
    }
    console.error(`[upload] proxy failed: ${e1.message}`)
    // One retry — network failures only (no HTTP response seen).
    if (!e1.response) {
      try {
        const url = await viaProxy(buffer, filename, mimeType)
        console.log(`[upload] proxy retry ok in ${Date.now() - t0}ms -> ${url}`)
        return url
      } catch (e2) {
        if (e2.response && e2.response.status === 413) {
          const err = new Error('file too large')
          err.tooLarge = true
          throw err
        }
        console.error(`[upload] proxy retry failed: ${e2.message}`)
      }
    }
  }
  try {
    const url = await viaDirect(buffer, filename, mimeType)
    console.log(`[upload] direct ok in ${Date.now() - t0}ms -> ${url}`)
    return url
  } catch (e3) {
    if (e3.response && e3.response.status === 413) {
      const err = new Error('file too large')
      err.tooLarge = true
      throw err
    }
    console.error(`[upload] direct failed: ${e3.message}`)
  }
  throw new Error('host returned no link')
}

// ── Shared presentation helpers (AHMED XMD house style) ──
const XMD_BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const XMD_FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const _SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function smallCaps(title) {
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? _SC[c.toUpperCase()] : c)).join('')
}
function xmdBox(title, lines) {
  return `${XMD_BANNER}\n┌──── *${smallCaps(title)}* ────┐\n${lines.join('\n')}\n└──────────────┘\n${XMD_FOOTER}`
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n === 0) return '0 Bytes'
  const k = 1024
  const sizes = ['Bytes', 'KB', 'MB', 'GB']
  const i = Math.min(Math.floor(Math.log(n) / Math.log(k)), sizes.length - 1)
  return parseFloat((n / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
}

const MIME_EXT = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/wav': 'wav',
  'application/pdf': 'pdf', 'application/zip': 'zip',
}
function extForMime(mime) {
  const m = String(mime || '').split(';')[0].trim().toLowerCase()
  if (MIME_EXT[m]) return MIME_EXT[m]
  const sub = (m.split('/')[1] || '').replace(/[^a-z0-9]/g, '')
  return sub || 'bin'
}
function fileNameFor(node, mimeType) {
  const raw = node && (node.fileName || node.filename)
  if (raw && String(raw).trim()) return String(raw).trim().slice(0, 120)
  return `file.${extForMime(mimeType)}`
}

// ── Shared media resolution for the base-dispatcher handlers ──
// Finds the first uploadable media node in a WhatsApp message
// content object (one wrapper level: view-once / ephemeral /
// document-with-caption). Returns { node, kind, mimeType } with
// kind ∈ image|video|sticker|audio|document (the exact type
// strings downloadContentFromMessage expects), or null.
const MEDIA_KEYS = [
  ['imageMessage', 'image'],
  ['videoMessage', 'video'],
  ['stickerMessage', 'sticker'],
  ['audioMessage', 'audio'],
  ['documentMessage', 'document'],
]
function mediaOf(content) {
  if (!content || typeof content !== 'object') return null
  let c = content
  const inner =
    (c.viewOnceMessage && c.viewOnceMessage.message) ||
    (c.viewOnceMessageV2 && c.viewOnceMessageV2.message) ||
    (c.ephemeralMessage && c.ephemeralMessage.message) ||
    (c.documentWithCaptionMessage && c.documentWithCaptionMessage.message)
  if (inner) c = inner
  for (const [key, kind] of MEDIA_KEYS) {
    if (c[key]) return { node: c[key], kind, mimeType: c[key].mimetype || '' }
  }
  // The object IS the media node itself (dispatcher quoted.data).
  if (c.mimetype) {
    const m = String(c.mimetype).split(';')[0].trim().toLowerCase()
    const kind = m.startsWith('video')
      ? 'video'
      : m.startsWith('audio')
        ? 'audio'
        : m === 'image/webp'
          ? 'sticker'
          : m.startsWith('image')
            ? 'image'
            : 'document'
    return { node: c, kind, mimeType: c.mimetype }
  }
  return null
}

async function streamToBuffer(stream) {
  const chunks = []
  for await (const ch of stream) chunks.push(ch)
  return Buffer.concat(chunks)
}

module.exports = {
  uploadBuffer,
  xmdBox,
  formatBytes,
  extForMime,
  fileNameFor,
  mediaOf,
  streamToBuffer,
  CATBOX_API,
  CATBOX_PROXY,
}
