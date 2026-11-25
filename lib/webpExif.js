'use strict'

/*
 * AHMED XMD — WhatsApp sticker EXIF for WebP (pure JS, no deps).
 *
 * Mirrors the injector used for the channel sticker packs: the EXIF
 * chunk payload is a fixed 22-byte TIFF-style header followed by the
 * sticker-pack JSON, the chunk is appended at the end of the RIFF, and
 * the VP8X EXIF flag (0x08) is set. If the WebP has no VP8X chunk
 * (plain VP8/VP8L stills from sharp), one is synthesized with the
 * canvas size parsed from the image chunk.
 */

const EXIF_HEADER_HEX = '49492a0008000000010041570700' // 14 bytes
const EXIF_OFFSET_HEX = '16000000' // JSON starts at byte 22

function buildExifPayload({ packId, packName, publisher, emojis }) {
  const json = JSON.stringify({
    'sticker-pack-id': packId,
    'sticker-pack-name': packName,
    'sticker-pack-publisher': publisher,
    emojis: emojis || [],
  })
  const jsonBuf = Buffer.from(json, 'utf8')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32LE(jsonBuf.length, 0)
  return Buffer.concat([
    Buffer.from(EXIF_HEADER_HEX, 'hex'),
    lenBuf,
    Buffer.from(EXIF_OFFSET_HEX, 'hex'),
    jsonBuf,
  ])
}

function parseChunks(buf) {
  const chunks = []
  let off = 12
  while (off + 8 <= buf.length) {
    const size = buf.readUInt32LE(off + 4)
    chunks.push({ fourcc: buf.toString('ascii', off, off + 4), off, size })
    off += 8 + size + (size % 2)
  }
  return chunks
}

/** Canvas size + alpha/animation hints from a VP8/VP8L/ANIM chunk set. */
function canvasInfo(chunks, buf) {
  let width = 512
  let height = 512
  let alpha = false
  let animated = false
  for (const c of chunks) {
    const p = c.off + 8
    if (c.fourcc === 'VP8L' && c.size >= 5) {
      const v = buf.readUInt32LE(p + 1)
      width = (v & 0x3fff) + 1
      height = ((v >>> 14) & 0x3fff) + 1
      alpha = ((v >>> 28) & 1) === 1
    } else if (c.fourcc === 'VP8 ' && c.size >= 10) {
      width = buf.readUInt16LE(p + 6) & 0x3fff
      height = buf.readUInt16LE(p + 8) & 0x3fff
    } else if (c.fourcc === 'ALPH') {
      alpha = true
    } else if (c.fourcc === 'ANIM') {
      animated = true
    }
  }
  return { width, height, alpha, animated }
}

function makeVp8xChunk({ width, height, alpha, animated }) {
  const payload = Buffer.alloc(10)
  payload[0] = 0x08 | (alpha ? 0x10 : 0) | (animated ? 0x02 : 0) // EXIF | alpha | animation
  payload.writeUIntLE(Math.max(0, width - 1), 4, 3)
  payload.writeUIntLE(Math.max(0, height - 1), 7, 3)
  const head = Buffer.alloc(8)
  head.write('VP8X', 0, 'ascii')
  head.writeUInt32LE(10, 4)
  return Buffer.concat([head, payload])
}

function chunkBuffer(buf, c) {
  return buf.subarray(c.off, c.off + 8 + c.size + (c.size % 2))
}

/**
 * Return a new Buffer with the sticker EXIF injected.
 * Any existing EXIF chunk is replaced.
 */
function injectStickerExif(buf, meta) {
  if (
    !Buffer.isBuffer(buf) ||
    buf.length < 12 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new Error('not a webp buffer')
  }
  const payload = buildExifPayload(meta)
  const chunks = parseChunks(buf)
  const hasVp8x = chunks.some((c) => c.fourcc === 'VP8X')

  const parts = [buf.subarray(0, 12)]
  let total = 12
  if (!hasVp8x) {
    const vp8x = makeVp8xChunk(canvasInfo(chunks, buf))
    parts.push(vp8x)
    total += vp8x.length
  }
  let vp8xFlagsPos = -1
  for (const c of chunks) {
    if (c.fourcc === 'EXIF') continue // replaced below
    const raw = chunkBuffer(buf, c)
    if (c.fourcc === 'VP8X') vp8xFlagsPos = total + 8 // first payload byte
    parts.push(raw)
    total += raw.length
  }
  const exifHead = Buffer.alloc(8)
  exifHead.write('EXIF', 0, 'ascii')
  exifHead.writeUInt32LE(payload.length, 4)
  parts.push(exifHead, payload)
  total += 8 + payload.length
  if (payload.length % 2) {
    parts.push(Buffer.from([0]))
    total += 1
  }
  const out = Buffer.concat(parts, total)
  if (vp8xFlagsPos >= 0) out[vp8xFlagsPos] |= 0x08 // EXIF flag
  out.writeUInt32LE(out.length - 8, 4) // RIFF size
  return out
}

/** Parse the sticker-pack JSON back out of a WebP buffer (or null). */
function readStickerExif(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null
  for (const c of parseChunks(buf)) {
    if (c.fourcc !== 'EXIF') continue
    const payload = buf.subarray(c.off + 8, c.off + 8 + c.size)
    if (payload.length <= 22) return null
    try {
      return JSON.parse(payload.subarray(22).toString('utf8'))
    } catch {
      return null
    }
  }
  return null
}

const STICKER_EXIF_META = {
  packId: 'ahmedxmd.sticker.maker',
  packName: "'. '/ Aʜᴍᴇᴅ — 玄 <",
  publisher: 'AHMED XMD',
  emojis: ['🔥'],
}

module.exports = { injectStickerExif, readStickerExif, STICKER_EXIF_META }
