'use strict'

/*
 * AHMED XMD — link previews for bot replies.
 *
 * Ahmed: "bot link load kar kay nahi send karta, aisay he text send
 * kar deta hai" — replies that carry a link must go out WITH the
 * WhatsApp preview card (thumbnail + title + description), not as
 * bare text.
 *
 * Mechanism (verified in the installed Baileys 7.0.0-rc13):
 * sendMessage content for text accepts `linkPreview?: WAUrlInfo`
 * (lib/Types/Message.d.ts:172), and generateWAMessageContent
 * (lib/Utils/messages.js:278) copies it into the outgoing
 * extendedTextMessage as matchedText / jpegThumbnail / description /
 * title / previewType 0. WAUrlInfo (Message.d.ts:63) is:
 *   { 'canonical-url', 'matched-text', title, description?,
 *     jpegThumbnail?: Buffer, ... }
 *
 * This module fetches a URL's Open Graph data itself, shrinks the
 * og:image to a small JPEG thumbnail with sharp, and returns a
 * WAUrlInfo — or null on ANY failure, so callers fall back to a
 * plain text send. A link reply must never fail or go silent
 * because a preview could not be built.
 */

const sharp = require('sharp')

const FETCH_TIMEOUT_MS = 4000
const MAX_HTML_BYTES = 256 * 1024
const CACHE_MAX = 50
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

// First URL in a text: full http(s) URLs, the scheme-less hosts the
// bot itself prints (WhatsApp invite/channel links, TinyURL), any
// www. host, any domain with a path, and the bare ahmedxmd.com the
// .support box shows.
const URL_RE =
  /(https?:\/\/[^\s]+|(?:chat\.whatsapp\.com|whatsapp\.com|wa\.me|tinyurl\.com)\/[^\s]+|www\.[^\s]+|[a-z0-9-]+\.[a-z]{2,}\/[^\s]+|ahmedxmd\.com)/i

/** First URL found in text (trailing chat punctuation stripped), or null. */
function findFirstUrl(text) {
  if (typeof text !== 'string') return null
  const m = URL_RE.exec(text)
  if (!m) return null
  const url = m[1].replace(/[*`.,;:]+$/, '')
  return url || null
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .trim()
}

/** content="..." of a <meta> tag selected by property/name, either attribute order. */
function metaContent(html, key) {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${esc}["'][^>]*content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${esc}["']`, 'i'),
  ]
  for (const re of patterns) {
    const m = re.exec(html)
    if (m && m[1]) return decodeEntities(m[1])
  }
  return null
}

async function fetchWithTimeout(url, timeout = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    return await fetch(url, {
      signal: ctrl.signal,
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*' },
    })
  } finally {
    clearTimeout(t)
  }
}

async function buildPreview(matchedText) {
  const pageUrl = /^https?:\/\//i.test(matchedText) ? matchedText : `https://${matchedText}`
  const res = await fetchWithTimeout(pageUrl)
  if (!res || !res.ok) return null
  const html = (await res.text()).slice(0, MAX_HTML_BYTES)
  if (!html) return null

  const title =
    metaContent(html, 'og:title') ||
    metaContent(html, 'twitter:title') ||
    (() => {
      const m = /<title[^>]*>([^<]*)<\/title>/i.exec(html)
      return m ? decodeEntities(m[1]) : null
    })()
  const description =
    metaContent(html, 'og:description') ||
    metaContent(html, 'twitter:description') ||
    metaContent(html, 'description')
  if (!title && !description) return null

  const info = {
    'canonical-url': res.url || pageUrl,
    'matched-text': matchedText,
    title: title || '',
  }
  if (description) info.description = description

  // Fallback thumbnail (only used when Baileys' own getUrlInfo
  // could not run): og:image shrunk to a 320px JPEG, aspect kept.
  const img = metaContent(html, 'og:image') || metaContent(html, 'twitter:image')
  if (img) {
    try {
      const imgUrl = new URL(img, res.url || pageUrl).toString()
      const ires = await fetchWithTimeout(imgUrl)
      if (ires && ires.ok) {
        const raw = Buffer.from(await ires.arrayBuffer())
        if (raw.length) {
          const thumb = await sharp(raw)
            .resize({ width: 320, height: 320, fit: 'inside' })
            .jpeg({ quality: 82 })
            .toBuffer()
            .catch(() => null)
          if (thumb && thumb.length) info.jpegThumbnail = thumb
        }
      }
    } catch {}
  }
  return info
}

// Per-URL memo (successes AND failures — a dead URL should not be
// re-fetched for every reply). Insertion-ordered Map, oldest
// evicted past the cap; a hit refreshes its position.
const cache = new Map()

/**
 * WAUrlInfo for the given matched text (the URL exactly as it
 * appears in the message), or null when no preview can be built.
 * Never throws.
 *
 * With `upload` (the socket's waUploadToServer) the preview comes
 * from Baileys' OWN getUrlInfo with uploadImage — the exact
 * pipeline a phone uses: the preview image is uploaded to
 * WhatsApp's media servers and the message carries a
 * highQualityThumbnail, so phones render the NORMAL WhatsApp link
 * preview (owner order 2026-11-30: "jasy whatsapp mai normal link
 * preview hota hai" — hand-built thumbnails rendered wrong: first
 * a circle-cropped DP, then a padded canvas he rejected). Without
 * an upload function (or if getUrlInfo fails) the OG-scraper
 * fallback above is used.
 */
async function fetchLinkPreview(matchedText, upload) {
  if (!matchedText || typeof matchedText !== 'string') return null
  const cacheKey = (upload ? 'hq:' : 'std:') + matchedText
  if (cache.has(cacheKey)) {
    const v = cache.get(cacheKey)
    cache.delete(cacheKey)
    cache.set(cacheKey, v)
    return v
  }
  let result = null
  if (upload) {
    try {
      const { getUrlInfo } = require('@whiskeysockets/baileys')
      const pageUrl = /^https?:\/\//i.test(matchedText) ? matchedText : `https://${matchedText}`
      result = await getUrlInfo(pageUrl, {
        thumbnailWidth: 192,
        fetchOpts: { timeout: 5000 },
        uploadImage: upload,
      })
      if (result && !result.title) result = null
      if (result && result['matched-text'] !== matchedText) {
        result = { ...result, 'matched-text': matchedText }
      }
    } catch {
      result = null
    }
  }
  if (!result) {
    try {
      result = await buildPreview(matchedText)
    } catch {
      result = null
    }
  }
  cache.set(cacheKey, result)
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
  return result
}

module.exports = { fetchLinkPreview, findFirstUrl, _cache: cache }
