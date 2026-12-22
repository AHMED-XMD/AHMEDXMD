'use strict'

const { XCASPER_ORIGIN } = require('./xcasper-song')

const XCASPER_SEARCH_ENDPOINT = new URL('/api/search', XCASPER_ORIGIN).href
const XCASPER_TIMEOUT_MS = 3500
const XCASPER_BACKOFF_MS = 30000
const APPLE_TITLE_ENDPOINT = 'https://itunes.apple.com/search'
const MAX_RESPONSE_BYTES = 256 * 1024
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const MAX_QUERY = 180
const APPLE_TTL_MS = 5 * 60 * 1000
const APPLE_INTERVAL_MS = 3250
const METADATA_DEADLINE_MS = 5000
const sharedClients = new WeakMap()

function tidy(value, n = 120) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001F\u007F\r\n]+/g, ' ').trim().slice(0, n) : ''
}

function safeLink(value, hosts) {
  if (typeof value !== 'string' || value.length > 600) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && hosts.has(url.hostname) ? url.href : ''
  } catch {
    return ''
  }
}

const APPLE_LINK_HOSTS = new Set(['music.apple.com', 'itunes.apple.com'])
const YT_THUMB_HOSTS = new Set(['i.ytimg.com', 'i9.ytimg.com', 'img.youtube.com', 'yt3.ggpht.com', 'yt3.googleusercontent.com'])
const YT_LINK_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'])

function parseYouTubeInput(input) {
  if (!/^(?:https?:\/\/|(?:(?:www|m|music)\.)?youtube\.com(?:\/|$)|youtu\.be(?:\/|$))/i.test(input)) {
    return { kind: 'title' }
  }
  try {
    const supplied = /^https?:\/\//i.test(input) ? input : 'https://' + input
    const url = new URL(supplied)
    if (!YT_LINK_HOSTS.has(url.hostname) || url.username || url.password || url.port) return { kind: 'invalid' }
    const paths = url.pathname.split('/').filter(Boolean)
    let id
    if (url.hostname === 'youtu.be' && paths.length === 1) id = paths[0]
    else if (url.pathname === '/watch') {
      const ids = url.searchParams.getAll('v')
      if (ids.length === 1) id = ids[0]
    } else if (['shorts', 'embed', 'v', 'live'].includes(paths[0]) && paths.length === 2) id = paths[1]
    if (typeof id === 'string' && VIDEO_ID.test(id)) return { kind: 'video', id }
  } catch {}
  return { kind: 'invalid' }
}

function viewLabel(value) {
  if (Number.isSafeInteger(value) && value >= 0) return value.toLocaleString('en-US')
  const label = tidy(value, 32)
  return /^\d[\d,.]*(?:\s?[KMB])?(?:\s+(?:views|plays))?$/i.test(label) ? label.replace(/\s+views$/i, '') : ''
}

function formatVideo(raw, fixedID) {
  if (!raw || typeof raw !== 'object') return null
  const id = raw.videoId ?? fixedID
  if (typeof id !== 'string' || !VIDEO_ID.test(id) || fixedID && fixedID !== id) return null
  const title = tidy(raw.title)
  if (!title) return null
  const seconds = Number(raw.seconds ?? raw.duration?.seconds)
  return {
    id, title, views: viewLabel(raw.views ?? raw.viewCount), description: tidy(raw.description, 220), url: `https://www.youtube.com/watch?v=${id}`,
    author: tidy(raw.author?.name) || tidy(raw.author),
    thumbnail: safeLink(raw.thumbnail ?? raw.image, YT_THUMB_HOSTS),
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : 0,
    timestamp: tidy(raw.timestamp ?? raw.duration?.timestamp, 12),
  }
}

const CASPER_PLAYABLE = new Set(['song', 'video', 'track', 'musicvideo'])

function xcasperSeconds(raw) {
  const seconds = Number(raw.duration_seconds ?? raw.seconds ?? raw.duration?.seconds)
  if (Number.isFinite(seconds) && seconds > 0) return seconds
  const stamp = raw.timestamp ?? raw.duration
  if (typeof stamp !== 'string' || !/^\d{1,4}(?::[0-5]\d){1,2}$/.test(stamp)) return 0
  return stamp.split(':').reduce((total, unit) => total * 60 + Number(unit), 0)
}

function normalizeXCasper(data) {
  if (!data || typeof data !== 'object' || data.error || data.success === false || data.status === false) {
    return { status: 'unavailable' }
  }

  // Observed responses expose topResult/results directly. Older wrappers
  // may put the same shape under result/result or result/results.
  const containers = [data, data.result, data.result?.result]
  let sawEmpty = false
  let sawNonempty = false
  for (const container of containers) {
    if (!container || typeof container !== 'object') continue
    if (container.error || container.success === false || container.status === false) continue
    const rows = Array.isArray(container) ? container : Array.isArray(container.results) ? container.results : null
    const top = Array.isArray(container) ? null : container.topResult
    sawEmpty ||= rows?.length === 0 && top == null
    sawNonempty ||= Boolean(top || rows?.length || container.videoId)
    const candidates = Array.isArray(container)
      ? container.slice(0, 20)
      : [top, ...(rows || []).slice(0, 20), container]
    for (const raw of candidates) {
      if (!raw || typeof raw !== 'object') continue
      const type = tidy(raw.type, 24).toLowerCase().replace(/[-_ ]/g, '')
      if (type && !CASPER_PLAYABLE.has(type)) continue
      // An untyped wrapper must supply videoId, not a generic browse ID.
      const videoId = raw.videoId ?? (type && CASPER_PLAYABLE.has(type) ? raw.id : undefined)
      if (typeof videoId !== 'string' || !VIDEO_ID.test(videoId)) continue
      const info = tidy(raw.subtitle, 240).split(' • ').map(part => part.trim())
      const views = info.find(part => / views$/i.test(part))
      const stamp = info.find(part => /^\d{1,3}(?::[0-5]\d){1,2}$/.test(part))
      const hit = formatVideo({
        videoId, title: raw.title, thumbnail: raw.thumbnail, description: raw.description,
        views: raw.views ?? raw.viewCount ?? views,
        author: tidy(raw.author?.name) || tidy(raw.author) ||
          tidy(raw.artist?.name) || tidy(raw.artist) || tidy(raw.artists?.[0]?.name) || (info[0] === 'Video' && info[1] !== views && info[1] !== stamp ? info[1] : ''),
        seconds: xcasperSeconds(raw) || (stamp ? xcasperSeconds({ timestamp: stamp }) : 0),
        timestamp: raw.timestamp ?? (typeof raw.duration === 'string' && raw.duration ? raw.duration : stamp),
      })
      if (hit) return { status: 'match', hit }
    }
  }
  return { status: sawEmpty && !sawNonempty ? 'empty' : 'unavailable' }
}

function retryAt(response, now) {
  const header = response?.headers?.['retry-after']
  if (typeof header === 'number' || typeof header === 'string' && /^\d+$/.test(header)) {
    const ms = Number(header) * 1000
    if (Number.isSafeInteger(ms) && ms >= 0) return now + ms
  }
  if (typeof header === 'string') {
    const date = Date.parse(header)
    if (Number.isFinite(date)) return Math.max(now, date)
  }
  return now + XCASPER_BACKOFF_MS
}

function normalizeApple(data) {
  if (!data || !Number.isSafeInteger(data.resultCount) || !Array.isArray(data.results) || data.resultCount !== data.results.length) {
    return { status: 'unavailable' }
  }
  if (!data.resultCount) return { status: 'empty' }
  for (const item of data.results.slice(0, 3)) {
    if (item?.kind !== 'song' || !Number.isSafeInteger(item.trackId) || item.trackId <= 0) continue
    const title = tidy(item.trackName)
    const link = safeLink(item.trackViewUrl, APPLE_LINK_HOSTS)
    if (title && link) return { status: 'link', hit: { title, artist: tidy(item.artistName), link } }
  }
  return { status: 'unavailable' }
}

function createSongTitleSearch(http, { youtubeSearch, now = Date.now, metadataDeadlineMs = METADATA_DEADLINE_MS } = {}) {
  const options = { timeout: 4000, maxContentLength: MAX_RESPONSE_BYTES, maxRedirects: 0, responseType: 'json' }
  const cached = new Map()
  let nextAppleAt = -Infinity
  let applePending = false
  let youtubePending = false

  let xcasperPending = false
  let nextXCasperAt = -Infinity

  async function findXCasper(query) {
    if (xcasperPending || now() < nextXCasperAt) return { status: 'unavailable' }
    xcasperPending = true
    const signal = AbortSignal.timeout(XCASPER_TIMEOUT_MS)
    try {
      const response = await http.get(XCASPER_SEARCH_ENDPOINT, {
        ...options, timeout: XCASPER_TIMEOUT_MS, signal, params: { q: query },
        headers: { Accept: 'application/json' },
      })
      return normalizeXCasper(response?.data)
    } catch (error) {
      const response = error?.response
      // A broken upstream should not get hammered by all active users.
      if (!response || response.status === 429 || response.status >= 500) {
        nextXCasperAt = retryAt(response, now())
      }
      return { status: 'unavailable' }
    } finally {
      xcasperPending = false
    }
  }

  async function findYouTube(query, id) {
    if (youtubePending || typeof youtubeSearch !== 'function') return { status: 'unavailable' }
    youtubePending = true
    // yt-search does not abort its underlying HTTP request. Keep its slot
    // reserved until it settles even when the caller has moved on.
    const work = Promise.resolve().then(() => youtubeSearch({
      ...(id ? { videoId: id } : { query, pages: 1 }),
      MAX_RETRY_ATTEMPTS: -1, // locked yt-search treats 0 as its default retry count
    })).then(result => {
      if (id) {
        const hit = formatVideo(result, id)
        return hit ? { status: 'match', hit } : { status: 'unavailable' }
      }
      if (!Array.isArray(result?.videos)) return { status: 'unavailable' }
      for (const entry of result.videos.slice(0, 20)) {
        const hit = formatVideo(entry)
        if (hit) return { status: 'match', hit }
      }
      return { status: result.videos.length ? 'unavailable' : 'empty' }
    }).catch(() => ({ status: 'unavailable' })).finally(() => { youtubePending = false })
    let deadline
    try {
      return await Promise.race([
        work,
        new Promise(resolve => {
          deadline = setTimeout(() => resolve({ status: 'unavailable' }), metadataDeadlineMs)
        }),
      ])
    } finally {
      clearTimeout(deadline)
    }
  }

  return async function searchTitle(input) {
    const text = typeof input === 'string' ? input.trim() : ''
    if (!text) return { status: 'empty' }
    const link = parseYouTubeInput(text)
    if (link.kind === 'invalid') return { status: 'invalid' }
    if (link.kind === 'video') {
      const primary = await findYouTube('', link.id)
      if (primary.status === 'match') return { ...primary, fromLink: true }
      return { status: 'link-only', hit: { id: link.id, url: `https://www.youtube.com/watch?v=${link.id}` } }
    }

    const q = tidy(text, MAX_QUERY)
    if (!q) return { status: 'empty' }
    const xcasper = await findXCasper(q)
    if (xcasper.status === 'match') return xcasper
    const primary = await findYouTube(q)
    if (primary.status === 'match') return primary
    const confirmedEmpty = xcasper.status === 'empty' || primary.status === 'empty'

    const key = q.toLowerCase()
    const previous = cached.get(key)
    if (previous && previous.expiresAt > now() && (previous.result.status === 'link' || confirmedEmpty)) {
      return previous.result
    }
    if (previous) cached.delete(key)
    // The public Search API has an approximate 20 calls/minute allowance.
    // No waiting jobs or retry loops; this only searches catalogue metadata.
    if (applePending || now() < nextAppleAt) return { status: 'unavailable' }
    applePending = true
    nextAppleAt = now() + APPLE_INTERVAL_MS
    try {
      const response = await http.get(APPLE_TITLE_ENDPOINT, {
        ...options, params: { term: q, media: 'music', entity: 'song', limit: 3 },
      })
      const alternate = normalizeApple(response?.data)
      if (alternate.status === 'link' || alternate.status === 'empty' && confirmedEmpty) {
        cached.set(key, { result: alternate, expiresAt: now() + APPLE_TTL_MS })
        while (cached.size > 32) cached.delete(cached.keys().next().value)
        return alternate
      }
      return { status: 'unavailable' }
    } catch {
      return { status: 'unavailable' }
    } finally {
      applePending = false
    }
  }
}

function sharedSongTitleSearch(http, youtubeSearch) {
  if (!sharedClients.has(http)) sharedClients.set(http, createSongTitleSearch(http, { youtubeSearch }))
  return sharedClients.get(http)
}

module.exports = { createSongTitleSearch, sharedSongTitleSearch }
