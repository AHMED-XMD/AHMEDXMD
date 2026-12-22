'use strict'

const { MiB, downloadMediaBounded } = require('./media-budget')

const YTV_ORIGIN = 'https://ytv.xcasper.tech'
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const MAX_MP4_BYTES = 20 * MiB
const MAX_POSTER_BYTES = 256 * 1024
const QUALITY = '360'
const SEARCH_MS = 3500
const DOWNLOAD_MS = 30000
const THUMBNAIL_MS = 3000
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'])

class YTVError extends Error {
  constructor(code) { super(code); this.code = code }
}
const videoUrl = id => 'https://www.youtube.com/watch?v=' + id
const tidy = (value, max = 110) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max)
  : ''

function approvedIds(raw) {
  const text = typeof raw === 'string' ? raw : ''
  if (text.length > 4096) return new Set()
  return new Set(text.split(',').map(s => s.trim()).filter(s => VIDEO_ID.test(s)).slice(0, 250))
}

function parseInput(raw, allowed) {
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (!text) return { kind: 'empty' }
  if (text.length > 500) return { kind: 'invalid' }
  const old = text.match(/^\d{3,4}\s+([A-Za-z0-9_-]{11})$/)
  if (old) return { kind: 'id', id: old[1] }
  if (VIDEO_ID.test(text) && allowed.has(text)) return { kind: 'id', id: text }
  const linkForm = /^(?:https?:\/\/|(?:(?:www|m|music)\.)?youtube\.com(?:[/.]|$)|youtu\.be(?:[/.]|$))/i
  if (!linkForm.test(text)) {
    const query = tidy(text, 180)
    return query ? { kind: 'title', query } : { kind: 'empty' }
  }
  try {
    const u = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
    if (!HOSTS.has(u.hostname) || u.username || u.password || u.port) return { kind: 'invalid' }
    const parts = u.pathname.split('/').filter(Boolean)
    const ids = u.searchParams.getAll('v')
    const id = u.hostname === 'youtu.be' ? (parts.length === 1 ? parts[0] : '')
      : u.pathname === '/watch' ? (ids.length === 1 ? ids[0] : '')
      : parts.length === 2 && ['shorts', 'embed', 'live', 'v'].includes(parts[0]) ? parts[1] : ''
    if (typeof id === 'string' && VIDEO_ID.test(id)) return { kind: 'id', id }
  } catch {}
  return { kind: 'invalid' }
}

function normalizeSearch(data) {
  if (!data || data.success === false || data.error || !Array.isArray(data.results)) {
    throw new YTVError('SEARCH_UNAVAILABLE')
  }
  const byId = new Map()
  for (const raw of data.results.slice(0, 20)) {
    if (raw?.type !== 'video' || typeof raw.id !== 'string' || !VIDEO_ID.test(raw.id)) continue
    const title = tidy(raw.title)
    if (!title || byId.has(raw.id)) continue
    byId.set(raw.id, { id: raw.id, title, channel: tidy(raw.channel, 78), duration: tidy(raw.duration, 16) })
  }
  if (!byId.size && data.results.length) throw new YTVError('SEARCH_UNAVAILABLE')
  return [...byId.values()]
}

const normalizeTitle = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
function decideSearch(query, hits) {
  const sql = normalizeTitle(query)
  const matches = sql ? hits.filter(hit => normalizeTitle(hit.title) === sql) : []
  return matches.length === 1
    ? { match: matches[0], choices: [] }
    : { match: null, choices: (matches.length ? matches : hits).slice(0, 4) }
}

function scanBoxes(bytes, start, end, visitor) {
  let cursor = start
  let count = 0
  while (cursor < end) {
    if (end - cursor < 8 || ++count > 8192) return false
    const name = bytes.toString('latin1', cursor + 4, cursor + 8)
    const size32 = bytes.readUInt32BE(cursor)
    let header = 8
    let size = size32
    if (size32 === 1) {
      if (end - cursor < 16) return false
      const large = bytes.readBigUInt64BE(cursor + 8)
      if (large > BigInt(end - cursor)) return false
      size = Number(large)
      header = 16
    } else if (size32 === 0) {
      size = end - cursor
    }
    if (size < header || size > end - cursor) return false
    if (visitor(name, cursor + header, cursor + size) === false) return false
    cursor += size
  }
  return cursor === end
}

// Structural check: a complete ISO MP4 file with file-type box, media data,
// and a real video track. No decoding, fixture bytes are never auto-approved.
function isMp4Video(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 32) return false
  let videoTrack = false
  let mediaData = false
  let first = true
  const valid = scanBoxes(bytes, 0, bytes.length, (name, start, end) => {
    if (first) {
      first = false
      if (name !== 'ftyp' || end - start < 8 || end - start > 4096) return false
      const brands = new Set(['isom', 'iso2', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V '])
      let agrees = brands.has(bytes.toString('latin1', start, start + 4))
      for (let i = start + 8; !agrees && i + 4 <= end; i += 4) agrees = brands.has(bytes.toString('latin1', i, i + 4))
      if (!agrees) return false
    }
    if (name === 'mdat' && end > start) mediaData = true
    if (name !== 'moov') return
    return scanBoxes(bytes, start, end, (track, t0, t1) => {
      if (track !== 'trak') return
      return scanBoxes(bytes, t0, t1, (media, m0, m1) => {
        if (media !== 'mdia') return
        return scanBoxes(bytes, m0, m1, (handler, h0, h1) => {
          if (handler === 'hdlr' && h1 - h0 >= 12 && bytes.toString('latin1', h0 + 8, h0 + 12) === 'vide') videoTrack = true
        })
      })
    })
  })
  return valid && videoTrack && mediaData
}

function retryUntil(error, now) {
  const value = error?.response?.headers?.['retry-after']
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const delay = Number(value) * 1000
    if (Number.isSafeInteger(delay) && delay >= 0 && delay <= Number.MAX_SAFE_INTEGER - now) return now + delay
  }
  const date = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(date) && date > now ? date : now + 30000
}

function createYTVClient(http, { now = Date.now } = {}) {
  let searchPending = false
  let nextSearchAt = -Infinity
  let nextFileAt = -Infinity

  async function readBytes(url, { mime, byteLimit, timeoutMs, params }) {
    let announced
    const bytes = await downloadMediaBounded(async signal => {
      const response = await http.get(url, {
        params, responseType: 'stream', timeout: timeoutMs, signal,
        maxRedirects: 0, decompress: false, headers: { Accept: mime.join(', '), 'Accept-Encoding': 'identity' },
      })
      const size = Number(response?.headers?.['content-length'])
      const type = String(response?.headers?.['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      const encoding = String(response?.headers?.['content-encoding'] ?? '').trim().toLowerCase()
      if (size > byteLimit || response?.status !== 200 || !mime.includes(type) ||
          response?.headers?.['content-range'] || encoding && encoding !== 'identity') {
        response?.data?.destroy?.()
        throw new YTVError(size > byteLimit ? 'MEDIA_TOO_LARGE' : 'INVALID_MEDIA')
      }
      announced = Number.isSafeInteger(size) && size > 0 ? size : undefined
      return response.data
    }, { byteLimit, timeoutMs })
    if (!bytes || (announced !== undefined && announced !== bytes.length)) throw new YTVError('INVALID_MEDIA')
    return bytes
  }

  return {
    async search(query) {
      if (searchPending || now() < nextSearchAt) throw new YTVError('SEARCH_UNAVAILABLE')
      searchPending = true
      try {
        const response = await http.get(YTV_ORIGIN + '/api/search', {
          params: { q: tidy(query, 180), type: 'video' }, maxContentLength: 256 * 1024,
          responseType: 'json', timeout: SEARCH_MS, signal: AbortSignal.timeout(SEARCH_MS), maxRedirects: 0,
          headers: { Accept: 'application/json' },
        })
        return normalizeSearch(response?.data)
      } catch (error) {
        if (error?.response?.status === 429 || error?.response?.status >= 500 ||
            (!error?.response && !(error instanceof YTVError))) nextSearchAt = retryUntil(error, now())
        throw new YTVError('SEARCH_UNAVAILABLE')
      } finally {
        searchPending = false
      }
    },

    async mp4(id, allowed) {
      if (typeof id !== 'string' || !VIDEO_ID.test(id) || !allowed?.has(id)) throw new YTVError('NOT_APPROVED')
      if (now() < nextFileAt) throw new YTVError('VIDEO_UNAVAILABLE')
      try {
        const bytes = await readBytes(YTV_ORIGIN + '/api/download/' + id, {
          mime: ['video/mp4', 'application/octet-stream'], byteLimit: MAX_MP4_BYTES,
          timeoutMs: DOWNLOAD_MS, params: { format: 'mp4', quality: QUALITY },
        })
        if (!isMp4Video(bytes)) throw new YTVError('INVALID_MEDIA')
        return bytes
      } catch (error) {
        // Some Axios errors retain a response stream; close it on all failures.
        error?.response?.data?.destroy?.()
        if (error?.response?.status === 429) nextFileAt = retryUntil(error, now())
        if (error?.code === 'MEDIA_TOO_LARGE') throw error
        throw new YTVError('VIDEO_UNAVAILABLE')
      }
    },

    async poster(id) {
      if (typeof id !== 'string' || !VIDEO_ID.test(id)) throw new YTVError('INVALID_MEDIA')
      const bytes = await readBytes('https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', {
        mime: ['image/jpeg'], byteLimit: MAX_POSTER_BYTES, timeoutMs: THUMBNAIL_MS,
      })
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
        throw new YTVError('INVALID_MEDIA')
      }
      return bytes
    },
  }
}

module.exports = { approvedIds, createYTVClient, decideSearch, parseInput, videoUrl, isMp4Video }
