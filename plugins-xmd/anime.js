// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/anime.js
// ============================================================
'use strict'

/*
 * .anime — anime search, details, episode list and stream /
 * download links, built on the X Casper Anime API
 * (anime.xcasper.space, Server 1 — Search & MP4). Free, no key.
 * Live-verified 2026-12-05 before building (owner order
 * 2026-12-05: "many anime wali api de the, wo bhi add kro"):
 *
 *   Search   GET /s1/apis/search?q=<name>
 *            -> { success, count, data: [{ id, url (slug),
 *               judul, cover, studio, sinopsis, ... }] }
 *   Details  GET /s1/apis/detail/<slug>
 *            -> { success, data: { id, judul, studio, score,
 *               type, status, rilis, genre[], sinopsis,
 *               total_episode, episodes[] } }
 *   Episodes GET /s1/apis/episodes/<series id>
 *            -> { success, count, data: [{ episode, url,
 *               reso[] }] } (Black Clover: 170 episodes)
 *   Stream   GET /s1/apis/stream/<series id>/<episode>
 *            -> { success, data: { stream: [{ reso,
 *               video_data: [{ data: <direct mp4 / download
 *               url> }] }] } }; a missing episode answers
 *               success:false with an Indonesian error string —
 *               that raw text is NEVER shown to the user.
 *
 * Flow:
 *   .anime <name>            -> best match (an exact title hit
 *      wins, otherwise the API's first result) -> details card
 *      (title, year, studio, status, type, score, genres,
 *      short story) + total episode count and the first page
 *      of episode numbers, with the .anime <name> <ep> hint.
 *      The cover image carries the card when it loads, plain
 *      text otherwise.
 *   .anime <name> <episode>  -> that episode's stream/download
 *      links, grouped by quality, exactly as the API returned
 *      them — no invented links.
 *
 * Every failure ends in a clean English card — never throws,
 * never shows a raw error (owner NO-ERROR rule).
 */

const API = 'https://anime.xcasper.space/s1/apis'
const UA = 'AHMEDXMD/1.0'
const MAX_GLOBAL = 4
const EP_PREVIEW = 15 // episode numbers shown on the details card
const MAX_LINKS_PER_RES = 4

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `${BANNER}\n\n┌──── *${tt(title)}* ────┐\n${lines.map((l) => `│ ${l}`).join('\n')}\n└──────────────────────┘\n\n${FOOTER}`
}

let activeGlobal = 0
const activeUsers = new Set()

// Raw JSON fetch — callers inspect `success` themselves,
// because the stream route answers success:false for a
// missing episode and that case gets its own clean card.
async function fetchJsonRaw(url, timeoutMs) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (!data) throw new Error('Empty response')
  return data
}

function yearOf(rilis) {
  const m = String(rilis || '').match(/(?:19|20)\d{2}/)
  return m ? m[0] : ''
}

function shortText(s, max) {
  const t = String(s || '').replace(/\s+/g, ' ').trim()
  if (!t || t === 'N/A') return ''
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const sp = cut.lastIndexOf(' ')
  return `${(sp > 40 ? cut.slice(0, sp) : cut).trim()}…`
}

function hostLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'Link'
  }
}

function cleanField(v) {
  const s = String(v == null ? '' : v).trim()
  return s && s !== 'N/A' ? s : ''
}

// ".anime black clover 1" -> { name: 'black clover', episode: 1 }
// ".anime black clover"   -> { name: 'black clover' }
function parseArgs(text) {
  const t = String(text || '').trim().replace(/\s+/g, ' ')
  if (!t) return { name: '' }
  const parts = t.split(' ')
  const last = parts[parts.length - 1]
  if (parts.length > 1 && /^\d{1,4}$/.test(last)) {
    const ep = parseInt(last, 10)
    if (ep >= 1) return { name: parts.slice(0, -1).join(' '), episode: ep }
  }
  return { name: t }
}

async function searchBest(name) {
  const data = await fetchJsonRaw(`${API}/search?q=${encodeURIComponent(name)}&limit=10`, 20000)
  const list = Array.isArray(data.data) ? data.data : []
  if (!list.length) return null
  const q = name.trim().toLowerCase()
  return list.find((a) => String(a.judul || '').trim().toLowerCase() === q) || list[0]
}

async function getDetail(hit) {
  const slug = hit && (hit.url || hit.id)
  if (!slug) return hit || null
  try {
    const data = await fetchJsonRaw(`${API}/detail/${encodeURIComponent(slug)}`, 20000)
    const d = data && data.data
    if (d && d.id && d.judul) return d
  } catch {
    // fall through — the search hit still carries title/studio/story
  }
  return hit || null
}

async function getEpisodes(detail) {
  try {
    const data = await fetchJsonRaw(`${API}/episodes/${detail.id}`, 20000)
    if (Array.isArray(data.data) && data.data.length) return data.data
  } catch {
    // fall through to the detail payload's own list
  }
  return Array.isArray(detail.episodes) ? detail.episodes : []
}

async function animeDetails(ctx, name) {
  const hit = await searchBest(name)
  if (!hit) {
    return ctx.reply(box('ANIME', [
      '◦ 🔍 *Not found:* no anime matched that name.',
      '◦ Try the English or Japanese title.',
    ]))
  }
  const detail = await getDetail(hit)
  const eps = await getEpisodes(detail)
  const total = eps.length || Number(detail.total_episode) || 0

  const lines = [`◦ 📺 *Title:* ${detail.judul}`]
  const year = yearOf(detail.rilis)
  if (year) lines.push(`◦ 📅 *Year:* ${year}`)
  const studio = cleanField(detail.studio)
  if (studio) lines.push(`◦ 🏢 *Studio:* ${studio}`)
  const status = cleanField(detail.status)
  if (status) lines.push(`◦ 📡 *Status:* ${status}`)
  const type = cleanField(detail.type)
  if (type) lines.push(`◦ 🎞️ *Type:* ${type}`)
  const score = cleanField(detail.score)
  if (score) lines.push(`◦ ⭐ *Score:* ${score}`)
  const genres = (Array.isArray(detail.genre) ? detail.genre : [])
    .map((g) => (typeof g === 'string' ? g : (g && g.name) || ''))
    .filter(Boolean)
  if (genres.length) lines.push(`◦ 🎭 *Genre:* ${genres.join(', ')}`)
  const story = shortText(detail.sinopsis, 240)
  if (story) lines.push(`◦ 📖 *Story:* ${story}`)
  lines.push(`◦ 📚 *Episodes:* ${total || '—'} total`)
  if (eps.length) {
    const nums = eps
      .slice(0, EP_PREVIEW)
      .map((e) => String(e.episode || '').replace(/\s*\(End\)\s*/i, '').trim())
      .filter(Boolean)
    if (nums.length) lines.push(`◦ 🔢 ${nums.join(' · ')}`)
    if (total > nums.length) lines.push(`◦ …and ${total - nums.length} more`)
  }
  lines.push(`◦ ⬇️ *Watch / download:* .anime ${name} <episode number>`)

  const card = box('ANIME', lines)
  const cover = cleanField(detail.cover)
  if (cover) {
    try {
      await ctx.send({ image: { url: cover }, caption: card })
      return
    } catch {
      // cover failed to load — plain card below
    }
  }
  return ctx.reply(card)
}

async function animeEpisode(ctx, name, episode) {
  const hit = await searchBest(name)
  if (!hit) {
    return ctx.reply(box('ANIME', [
      '◦ 🔍 *Not found:* no anime matched that name.',
      '◦ Try the English or Japanese title.',
    ]))
  }
  const detail = await getDetail(hit)
  const total = Number(detail.total_episode) || 0

  let sdata = null
  try {
    sdata = await fetchJsonRaw(`${API}/stream/${detail.id}/${episode}`, 25000)
  } catch {
    sdata = null
  }
  const groups = sdata && sdata.success && sdata.data ? sdata.data.stream : null
  const usable = Array.isArray(groups)
    ? groups.filter((g) => Array.isArray(g.video_data) && g.video_data.some((v) => v && v.data))
    : []
  if (!usable.length) {
    const lines = [
      `◦ 📺 *Title:* ${detail.judul}`,
      `◦ 🎞️ *Episode:* ${episode}`,
      '◦ ❌ No stream or download links for this episode yet.',
    ]
    if (total) lines.push(`◦ 📚 *Episodes so far:* ${total}`)
    return ctx.reply(box('ANIME EPISODE', lines))
  }

  const lines = [
    `◦ 📺 *Title:* ${detail.judul}`,
    `◦ 🎞️ *Episode:* ${episode}`,
  ]
  for (const g of usable) {
    lines.push(`◦ 🎬 *${g.reso || 'Video'}*`)
    for (const v of g.video_data.filter((x) => x && x.data).slice(0, MAX_LINKS_PER_RES)) {
      lines.push(`◦ 🔗 ${hostLabel(v.data)}: ${v.data}`)
    }
  }
  lines.push('◦ ⏳ Links are live from the source — if one fails, try the next.')
  return ctx.reply(box('ANIME EPISODE', lines))
}

module.exports = {
  commands: [
    {
      pattern: 'anime',
      aliases: [],
      fromMe: false,
      desc: 'anime search, details, episodes & stream/download links (X Casper Anime API)',
      usage: '.anime <name>  •  .anime <name> <episode number>',
      type: 'search',
      handler: async (sock, msg, args, ctx) => {
        const userKey = String(ctx.sender || msg?.key?.participant || ctx.jid || '')
        if (activeUsers.has(userKey)) {
          return ctx.reply(box('ANIME', ['◦ ⏳ Your previous anime request is still running.']))
        }
        if (activeGlobal >= MAX_GLOBAL) {
          return ctx.reply(box('ANIME', ['◦ ⏳ Too many anime requests right now.', '◦ Please try again in a moment.']))
        }
        activeUsers.add(userKey)
        activeGlobal++
        try {
          const { name, episode } = parseArgs(args)
          if (!name) {
            return ctx.reply(box('ANIME', [
              '◦ 📌 *Usage:* .anime <name>',
              '◦ 🔗 *Episode links:* .anime <name> <episode number>',
              '◦ 💡 *Example:* .anime black clover',
              '◦ 💡 *Example:* .anime black clover 1',
            ]))
          }
          if (episode) return await animeEpisode(ctx, name, episode)
          return await animeDetails(ctx, name)
        } catch (e) {
          console.error('[anime]', e && e.message)
          return ctx.reply(box('ANIME', [
            '◦ ❌ Something went wrong while fetching that anime.',
            '◦ Please try again in a moment.',
          ]))
        } finally {
          activeUsers.delete(userKey)
          activeGlobal--
        }
      },
    },
  ],
}
