'use strict'

const { MiB, downloadMediaBounded } = require('./media-budget')
const { looksLikeMp3 } = require('./xcasper-song')
const ORIGIN = 'https://sportify.xcasper.tech'
const TRACK_ID = /^[a-zA-Z0-9]{22}$/
const COVER_HOSTS = new Set(['i.scdn.co', 'image-cdn-ak.spotifycdn.com', 'image-cdn-fa.spotifycdn.com'])
const trackUrl = id => 'https://open.spotify.com/track/' + id
const tidy = (s, n = 120) => typeof s === 'string' ? s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, n) : ''

function parseTrack(query) {
  try {
    const u = new URL(/^https?:\/\//i.test(query) ? query : 'https://' + query)
    if (u.protocol !== 'https:' || u.hostname !== 'open.spotify.com' || u.username || u.password || u.port) return ''
    return /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(u.pathname)?.[1] || ''
  } catch { return '' }
}
function coverUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol === 'https:' && COVER_HOSTS.has(u.hostname) && !u.username && !u.password && !u.port
        && /^\/image\/[a-f0-9]{32,80}$/i.test(u.pathname)) return u.origin + u.pathname
  } catch {}
  return ''
}
function normalize(raw, id) {
  if (typeof raw?.id !== 'string' || !TRACK_ID.test(raw.id) || (id && id !== raw.id) || !tidy(raw.title)) return null
  const ms = raw.duration_ms
  return {
    id: raw.id, title: tidy(raw.title), url: trackUrl(raw.id),
    author: tidy(raw.artist), album: tidy(raw.album), thumbnail: coverUrl(raw.thumbnail),
    seconds: Number.isSafeInteger(ms) && ms > 0 ? ms / 1000 : 0,
    timestamp: /^\d{1,3}:[0-5]\d$/.test(raw.duration) ? raw.duration : '',
  }
}
function createSpotifyClient(http, allowed, now = Date.now) {
  let searchPending = false
  let searchPause = 0
  let filePause = 0
  function resume(error) {
    const v = error?.response?.headers?.['retry-after']
    const seconds = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN
    const date = typeof v === 'string' ? Date.parse(v) : NaN
    return Math.max(now() + 30000, Number.isSafeInteger(seconds) ? now() + seconds * 1000 : Number.isFinite(date) ? date : 0)
  }
  async function read(url, max, timeout, types) {
    let expected
    try {
      const data = await downloadMediaBounded(async signal => {
        const r = await http.get(url, { responseType: 'stream', signal, timeout, maxRedirects: 0,
          decompress: false, headers: { Accept: types.join(', '), 'Accept-Encoding': 'identity' } })
        const h = r.headers || {}
        const size = Number(h['content-length'])
        const encoding = String(h['content-encoding'] || '').toLowerCase()
        const type = String(h['content-type'] || '').split(';')[0].trim().toLowerCase()
        if (r.status !== 200 || size > max || !types.includes(type) || h['content-range'] || (encoding && encoding !== 'identity')) {
          r.data?.destroy?.()
          throw Object.assign(new Error('invalid media'), { code: size > max ? 'MEDIA_TOO_LARGE' : 'INVALID_MEDIA' })
        }
        expected = Number.isSafeInteger(size) && size > 0 ? size : undefined
        return r.data
      }, { byteLimit: max, timeoutMs: timeout })
      if (!data || (expected !== undefined && data.length !== expected)) throw Error('invalid media')
      return data
    } catch (error) {
      error?.response?.data?.destroy?.()
      throw error
    }
  }
  return {
    async search(input) {
      const query = tidy(input, 400)
      const direct = /^(?:https?:\/\/|(?:open\.)?spotify\.com\b)/i.test(query)
      const id = direct ? parseTrack(query) : ''
      if (direct && !id) return { status: 'invalid-spotify' }
      if (!query) return { status: 'empty' }
      const unavailable = () => id ? {
        status: 'link', hit: { title: 'Spotify track', link: trackUrl(id), service: 'Spotify' },
      } : { status: 'unavailable' }
      if (searchPending || now() < searchPause) return unavailable()
      searchPending = true
      try {
        const r = await http.get(ORIGIN + (id ? '/api/track/' + id : '/api/search'), {
          params: id ? undefined : { q: query.slice(0, 180), type: 'track', limit: 5 },
          responseType: 'json', maxContentLength: 96 * 1024, maxRedirects: 0, timeout: 4500,
          signal: AbortSignal.timeout(4500), headers: { Accept: 'application/json' },
        })
        if (r.data?.success !== true) return unavailable()
        if (!id && Array.isArray(r.data.results) && !r.data.results.length) return { status: 'empty' }
        const hit = id ? normalize(r.data.track, id)
          : Array.isArray(r.data.results) ? r.data.results.slice(0, 5).map(row => normalize(row)).find(Boolean) : null
        return hit ? { status: 'match', hit } : unavailable()
      } catch (error) {
        if (!error?.response || error.response.status === 429 || error.response.status >= 500) searchPause = resume(error)
        return unavailable()
      } finally { searchPending = false }
    },
    async fetchMp3({ expectedVideoId: id }) {
      if (typeof id !== 'string' || !TRACK_ID.test(id) || !allowed.has(id) || now() < filePause) throw Error('audio unavailable')
      try {
        const bytes = await read(ORIGIN + '/api/download/' + id, 20 * MiB, 45000, ['audio/mpeg', 'audio/mp3', 'application/octet-stream'])
        if (!looksLikeMp3(bytes)) throw Error('invalid audio')
        return bytes
      } catch (error) {
        if (error?.response?.status === 429 || error?.response?.status >= 500 ||
            ['ECONNABORTED', 'ETIMEDOUT', 'ERR_CANCELED', 'ERR_NETWORK'].includes(error?.code)) filePause = resume(error)
        throw error
      }
    },
    async fetchPoster(_id, hit) {
      const url = coverUrl(hit?.thumbnail)
      if (!url) throw Error('cover unavailable')
      const bytes = await read(url, 256 * 1024, 3000, ['image/jpeg'])
      if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw Error('invalid cover')
      return bytes
    },
  }
}

module.exports = { createSpotifyClient, TRACK_ID }
