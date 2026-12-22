// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/mediatoolsx.js
// ============================================================
'use strict'

/*
 * Media / AI / search tools ported from Toxic-MD (test build,
 * 2026-11-29), restyled to the AHMED XMD house style.
 *
 * Live-verified 2026-11-29 (see BUILD-REPORT.md):
 *  - removal.ai free web-token flow WORKS end-to-end, but only
 *    when every homepage nonce is tried (the first nonce on the
 *    page is stale) and the homepage cookies are sent back.
 *  - sticker.ly smartSearch WORKS, but Toxic's request body is
 *    outdated: the API now requires six more filter fields and
 *    searchBy must be "ALL" (verified live, real packs returned).
 *  - levanter.onrender.com/emix answers HTTP 200 with
 *    status:false for real emoji pairs — the service side looks
 *    dead; .emix is ported faithfully and will report honestly.
 *  - .movie uses TMDB since 2026-12-14 (owner order): OMDB key was
 *    never set so the command never worked. TMDB_API_KEY env wins.
 *  - uhdpaper.com search scrape works (41 result blocks live).
 *  - thum.io screenshot service works (real PNG returned).
 */

const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const sharp = require('sharp')
const { injectStickerExif, STICKER_EXIF_META } = require('../lib/webpExif')

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  // Panel title style (Ahmed's pick 2026-11-29): small-caps font.
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `${BANNER}\n\n┌──── *${tt(title)}* ────┐\n${lines.map((l) => `│ ${l}`).join('\n')}\n└──────────────────────┘\n\n${FOOTER}`
}
const { cleanLine } = require('../lib/no-error')
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}
function firstUrl(text) {
  const m = String(text || '').match(/https?:\/\/[^\s]+/i)
  return m ? m[0].replace(/[)\]]+$/, '') : ''
}
async function fetchBuf(url, { timeout = 30000, headers = {} } = {}) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(timeout) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

// image buffer → AHMED XMD sticker webp (house conversion route)
async function toSticker(buf) {
  const webp = await sharp(buf)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp()
    .toBuffer()
  return injectStickerExif(webp, STICKER_EXIF_META)
}

// video buffer → WhatsApp GIF (short muted MP4, gifPlayback) via
// ffmpeg — added 2026-11-29 on Ahmed's order (video → GIF).
async function videoToGif(buf) {
  const fs = require('fs')
  const os = require('os')
  const path = require('path')
  const { execFile } = require('child_process')
  const ffmpegPath = require('@ffmpeg-installer/ffmpeg').path
  const id = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`
  const inP = path.join(os.tmpdir(), `togif-${id}.mp4`)
  const outP = path.join(os.tmpdir(), `togif-${id}-out.mp4`)
  fs.writeFileSync(inP, buf)
  try {
    await new Promise((resolve, reject) => {
      execFile(
        ffmpegPath,
        ['-y', '-i', inP, '-t', '15', '-an', '-vf', "fps=15,scale='min(480,iw)':-2", '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outP],
        { timeout: 90000 },
        (e) => (e ? reject(e) : resolve())
      )
    })
    const out = fs.readFileSync(outP)
    return out.length ? out : null
  } catch {
    return null
  } finally {
    fs.unlink(inP, () => {})
    fs.unlink(outP, () => {})
  }
}

// the media target: quoted message first, else the command message
function mediaTarget(ctx, msg) {
  const q = ctx.quoted()
  if (q && q.message) return q
  if (msg && msg.message) return { key: msg.key, message: msg.message }
  return null
}

// Legal watch providers for .movie (owner order 2026-12-15): TMDB
// watch/providers only — legal platforms, never download sources.
// Pakistan first; US fallback is labelled so it is not misleading.
function providerNames(list, cap = 6) {
  const seen = new Map()
  const names = []
  const sorted = [...(Array.isArray(list) ? list : [])].sort(
    (a, b) => (a?.display_priority ?? 999) - (b?.display_priority ?? 999)
  )
  for (const p of sorted) {
    const name = String(p?.provider_name || '').trim()
    if (!name) continue
    const at = seen.get(name.toLowerCase())
    if (at !== undefined) {
      // keep the properly-cased spelling of a duplicate
      if (names[at] === names[at].toLowerCase() && name !== name.toLowerCase()) names[at] = name
      continue
    }
    if (names.length >= cap) break
    seen.set(name.toLowerCase(), names.length)
    names.push(name)
  }
  return names
}
function watchProviderLines(results) {
  const groups = [
    ['flatrate', '📺 *Stream:*'],
    ['free', '🆓 *Free:*'],
    ['ads', '🆓 *Free (ads):*'],
    ['rent', '🎟️ *Rent:*'],
    ['buy', '🛒 *Buy:*'],
  ]
  for (const region of ['PK', 'US']) {
    const r = results?.[region]
    if (!r) continue
    const lines = []
    for (const [key, label] of groups) {
      const names = providerNames(r[key])
      if (names.length) lines.push(`${label} ${names.join(', ')}`)
    }
    if (!lines.length) continue
    const head =
      region === 'PK'
        ? '🇵🇰 *Where to Watch (Pakistan):*'
        : '🌍 *Where to Watch (US — not listed for Pakistan):*'
    if (r.link) lines.push(`🔗 *Watch:* ${r.link}`)
    return [head, ...lines]
  }
  return ['📺 *Where to Watch:* No legal streaming provider found yet']
}

const commands = [
  {
    pattern: 'emix',
    fromMe: false,
    desc: 'mix two emojis into one sticker',
    usage: '.emix 😀 🔥',
    type: 'sticker',
    handler: async (sock, msg, args, ctx) => {
      const emojis = String(args || '').match(/\p{Extended_Pictographic}(?:️|\u200d\p{Extended_Pictographic})*/gu) || []
      if (emojis.length < 2) return ctx.reply('❌ *Use:* .emix 😀 🔥 — give me two emojis')
      try {
        await ctx.reply('⏳ Mixing your emojis…')
        // Levanter's /emix endpoint is dead (status:false, verified
        // 2026-11-29) — use Google's own Emoji Kitchen CDN instead:
        // predictable gstatic paths per emoji pair + date folder.
        const cp = (e) => 'u' + [...e].filter((c) => c !== '️' && c !== '‍').map((c) => c.codePointAt(0).toString(16)).join('-')
        const a = cp(emojis[0])
        const b = cp(emojis[1])
        let buf = null
        outer: for (const d of ['20201001', '20210521', '20220815', '20230301', '20240530']) {
          for (const [x, y] of [[a, b], [b, a]]) {
            try {
              const r = await fetch(`https://www.gstatic.com/android/keyboard/emojikitchen/${d}/${x}/${x}_${y}.png`, { signal: AbortSignal.timeout(20000) })
              if (r.ok) { buf = Buffer.from(await r.arrayBuffer()); break outer }
            } catch {}
          }
        }
        if (!buf) throw new Error('is jori ka emoji mix nahi bana — koi aur jori try kro')
        const sticker = await toSticker(buf)
        await ctx.send({ sticker })
      } catch (e) {
        return fail(ctx, '𝐄𝐌𝐎𝐉𝐈 𝐌𝐈𝐗', e)
      }
    },
  },
  {
    pattern: 'removebg',
    fromMe: false,
    desc: 'remove an image background (reply to an image)',
    usage: '.removebg — reply to an image',
    type: 'image',
    handler: async (sock, msg, args, ctx) => {
      const target = mediaTarget(ctx, msg)
      if (!target) return ctx.reply('❌ *Use:* .removebg — reply to an image')
      const t = getContentType(ctx.unwrap(target))
      if (t !== 'imageMessage' && t !== 'stickerMessage') {
        return ctx.reply('❌ *Use:* .removebg — reply to an *image*')
      }
      try {
        await ctx.reply('⏳ Removing the background…')
        const img = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!img) throw new Error('could not download that image')
        // removal.ai free web-token flow (verified live 2026-11-29):
        // homepage (keep cookies) → try every nonce → webtoken → POST.
        const home = await fetch('https://removal.ai/', {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(30000),
        })
        const cookie = (home.headers.getSetCookie ? home.headers.getSetCookie() : [])
          .map((c) => c.split(';')[0])
          .join('; ')
        const html = await home.text()
        const nonces = [...new Set([...html.matchAll(/security["']?\s*[:=]\s*["']([a-f0-9]{10})["']/g)].map((m) => m[1]))]
        if (!nonces.length) throw new Error('removal.ai page changed — no security nonce found')
        let token = null
        for (const nonce of nonces) {
          try {
            const tr = await fetch(
              `https://removal.ai/wp-admin/admin-ajax.php?action=ajax_get_webtoken&security=${nonce}`,
              { headers: { 'User-Agent': UA, Cookie: cookie }, signal: AbortSignal.timeout(30000) }
            )
            const tj = await tr.json().catch(() => null)
            if (tj?.data?.webtoken) {
              token = tj.data.webtoken
              break
            }
          } catch {}
        }
        if (!token) throw new Error('removal.ai refused to issue a web token')
        const form = new FormData()
        form.append('image_file', new Blob([img], { type: 'image/png' }), 'image.png')
        const pr = await fetch('https://api.removal.ai/3.0/remove', {
          method: 'POST',
          headers: { 'Web-Token': token },
          body: form,
          signal: AbortSignal.timeout(90000),
        })
        const pj = await pr.json().catch(() => null)
        const outUrl = pj?.url || pj?.high_resolution || pj?.low_resolution
        if (!outUrl) throw new Error(pj?.message || 'removal.ai returned no result image')
        const out = await fetchBuf(outUrl, { timeout: 60000 })
        await ctx.send({
          document: out,
          mimetype: 'image/png',
          fileName: 'removed-bg.png',
          caption: box('𝐑𝐄𝐌𝐎𝐕𝐄 𝐁𝐆', ['✅ *Done:* background removed', '🖼️ Sent as a PNG file so the transparency stays intact.']),
        })
      } catch (e) {
        return fail(ctx, '𝐑𝐄𝐌𝐎𝐕𝐄 𝐁𝐆', e)
      }
    },
  },
  {
    pattern: 'togif',
    fromMe: false,
    desc: 'video to GIF (reply to a video) — or an emoji as a big picture (.togif 😀)',
    usage: '.togif — reply to a video • .togif 😀',
    type: 'fun',
    handler: async (sock, msg, args, ctx) => {
      // Video → GIF (Ahmed's order 2026-11-29): a replied video is
      // converted with ffmpeg and sent back as a WhatsApp GIF.
      const target = mediaTarget(ctx, msg)
      if (target && getContentType(ctx.unwrap(target)) === 'videoMessage') {
        try {
          await ctx.reply('⏳ Making your GIF…')
          const buf = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
          if (!buf) return ctx.reply('❌ Could not download that video.')
          const gif = await videoToGif(buf)
          if (!gif) return ctx.reply('❌ Could not convert that video to a GIF.')
          return await ctx.send({ video: gif, gifPlayback: true, caption: box('𝐆𝐈𝐅', ['🎞️ *Video → GIF*']) })
        } catch (e) {
          return fail(ctx, '𝐆𝐈𝐅', e)
        }
      }
      // Emoji art (Toxic's original .togif): renders one emoji via
      // the Twemoji CDN and sends it as an image.
      const emojis = String(args || '').match(/\p{Extended_Pictographic}(?:️|\u200d\p{Extended_Pictographic})*/gu) || []
      if (!emojis.length) return ctx.reply('❌ *Use:* .togif 😀 — give me one emoji')
      try {
        const emoji = emojis[0]
        const cps = [...emoji]
          .map((c) => c.codePointAt(0).toString(16))
          .filter((h) => h !== 'fe0f')
          .join('-')
        const buf = await fetchBuf(`https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/72x72/${cps}.png`)
        await ctx.send({
          image: buf,
          caption: box('𝐄𝐌𝐎𝐉𝐈 𝐀𝐑𝐓', [`😀 *Emoji:* ${emoji}`]),
        })
      } catch (e) {
        return fail(ctx, '𝐄𝐌𝐎𝐉𝐈 𝐀𝐑𝐓', e)
      }
    },
  },
  {
    pattern: 'screenshot',
    fromMe: false,
    desc: 'full-page screenshot of a website',
    usage: '.screenshot <website link>',
    type: 'tools',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .screenshot <website link>')
      try {
        await ctx.reply('⏳ Taking the screenshot…')
        const buf = await fetchBuf(`https://image.thum.io/get/fullpage/${url}`, { timeout: 90000 })
        await ctx.send({
          image: buf,
          caption: box('𝐒𝐂𝐑𝐄𝐄𝐍𝐒𝐇𝐎𝐓', [`🌐 *Site:* ${url.slice(0, 80)}`]),
        })
      } catch (e) {
        return fail(ctx, '𝐒𝐂𝐑𝐄𝐄𝐍𝐒𝐇𝐎𝐓', e)
      }
    },
  },
  {
    pattern: 'cloneweb',
    fromMe: false,
    desc: 'download a web page source as an HTML file',
    usage: '.cloneweb <website link>',
    type: 'tools',
    handler: async (sock, msg, args, ctx) => {
      const url = firstUrl(args) || firstUrl(ctx.quotedText)
      if (!url) return ctx.reply('❌ *Use:* .cloneweb <website link>')
      try {
        await ctx.reply('⏳ Cloning the page…')
        const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) })
        if (!res.ok) throw new Error(`page HTTP ${res.status}`)
        const html = await res.text()
        if (html.length > 10 * 1024 * 1024) throw new Error('page source is larger than 10 MB')
        let host = 'page'
        try {
          host = new URL(url).hostname.replace(/^www\./, '')
        } catch {}
        await ctx.reply(
          box('𝐂𝐋𝐎𝐍𝐄 𝐖𝐄𝐁', [
            `🌐 *Site:* ${host}`,
            `📄 *Source size:* ${(html.length / 1024).toFixed(1)} KB`,
            '◦ The full page source is attached as an HTML file.',
          ])
        )
        await ctx.send({
          document: Buffer.from(html, 'utf8'),
          mimetype: 'text/html',
          fileName: `${host}.html`,
        })
      } catch (e) {
        return fail(ctx, '𝐂𝐋𝐎𝐍𝐄 𝐖𝐄𝐁', e)
      }
    },
  },
  {
    pattern: 'movie',
    aliases: ['mp4moviez', 'film', 'moviez', 'mp4m', 'searchmovie', 'movies'],
    fromMe: false,
    desc: 'movie details + legal where to watch (TMDB)',
    usage: '.movie <movie name>',
    type: 'search',
    handler: async (sock, msg, args, ctx) => {
      const title = (args || '').trim()
      if (!title) return ctx.reply('❌ *Use:* .movie <movie name>')
      // TMDB (owner order 2026-12-14): OMDB needed a key that was never
      // set, so .movie never worked. TMDB key from env only (TMDB_API_KEY), never hardcoded.
      // Search first, then details+credits.
      const key = process.env.TMDB_API_KEY
      if (!key) return ctx.reply('❌ Movie search is not available right now. Please try again later.')
      try {
        const sRes = await fetch(
          `https://api.themoviedb.org/3/search/movie?language=en-US&include_adult=false&query=${encodeURIComponent(title)}&api_key=${key}`,
          { signal: AbortSignal.timeout(30000) }
        )
        const sData = await sRes.json().catch(() => null)
        const hit = sData?.results?.[0]
        if (!hit) throw new Error('movie not found')
        const dRes = await fetch(
          `https://api.themoviedb.org/3/movie/${hit.id}?language=en-US&append_to_response=credits,videos&api_key=${key}`,
          { signal: AbortSignal.timeout(30000) }
        )
        const d = await dRes.json().catch(() => null)
        if (!d || !d.title) throw new Error('movie not found')
        const director = (d.credits?.crew || []).find((c) => c.job === 'Director')?.name
        const actors = (d.credits?.cast || []).slice(0, 5).map((c) => c.name).join(', ')
        const trailer = (d.videos?.results || []).find((v) => v.site === 'YouTube' && v.type === 'Trailer')
        const lines = [
          `🎬 *Title:* ${d.title} (${String(d.release_date || '').slice(0, 4) || '—'})`,
          `⭐ *TMDB:* ${d.vote_average ? Number(d.vote_average).toFixed(1) : '—'}/10`,
          `⏱️ *Runtime:* ${d.runtime ? d.runtime + ' min' : '—'}`,
          `🎭 *Genre:* ${(d.genres || []).map((g) => g.name).join(', ') || '—'}`,
          `🎬 *Director:* ${director || '—'}`,
          `👥 *Actors:* ${actors || '—'}`,
        ]
        if (trailer) lines.push(`▶️ *Trailer:* https://youtu.be/${trailer.key}`)
        // Legal providers (owner order 2026-12-15): separate bounded
        // fetch — if it fails, the movie card still sends as before.
        let watchLines
        try {
          const pRes = await fetch(
            `https://api.themoviedb.org/3/movie/${hit.id}/watch/providers?api_key=${key}`,
            { signal: AbortSignal.timeout(15000) }
          )
          if (!pRes.ok) throw new Error(`providers HTTP ${pRes.status}`)
          const pData = await pRes.json().catch(() => null)
          watchLines = watchProviderLines(pData?.results)
        } catch (e) {
          console.error('[MOVIE-PROVIDERS]', String(e?.message || e))
          watchLines = ['📺 *Where to Watch:* Not available right now']
        }
        lines.push('', ...watchLines)
        lines.push('', `📖 *Plot:* ${String(d.overview || '—').slice(0, 600)}`)
        const text = box('𝐌𝐎𝐕𝐈𝐄', lines)
        if (d.poster_path) {
          try {
            const img = await fetchBuf(`https://image.tmdb.org/t/p/w500${d.poster_path}`)
            return await ctx.send({ image: img, caption: text })
          } catch {}
        }
        return ctx.reply(text)
      } catch (e) {
        return fail(ctx, '𝐌𝐎𝐕𝐈𝐄', e)
      }
    },
  },
  {
    pattern: 'stickersearch',
    fromMe: false,
    desc: 'search Sticker.ly packs and send one as stickers',
    usage: '.stickersearch <word> [pack number]',
    type: 'sticker',
    handler: async (sock, msg, args, ctx) => {
      const raw = (args || '').trim()
      if (!raw) return ctx.reply('❌ *Use:* .stickersearch <word> — add a number (1-10) to pick a pack, e.g. .stickersearch cat 2')
      const nm = raw.match(/^(.*?)\s+(\d{1,2})$/)
      const keyword = nm ? nm[1].trim() : raw
      const pick = nm ? Math.max(1, Math.min(10, parseInt(nm[2], 10))) : 1
      try {
        await ctx.reply(`⏳ Searching sticker packs for "${keyword}"…`)
        // Body verified live 2026-11-29: Toxic's original body is
        // rejected by sticker.ly now (six filter fields went
        // mandatory, and searchBy must be "ALL").
        const res = await fetch('https://api.sticker.ly/v4/stickerPack/smartSearch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'androidapp.stickerly/3.31.0 (Pixel 8 Pro; U; Android 14; en-US; en-US; en-US;)',
          },
          body: JSON.stringify({
            keyword,
            filter: {
              isAnimated: false,
              isManuallySearchable: true,
              packType: 0,
              languages: ['en'],
              extendSearchResult: false,
              stickerType: 'ALL',
              sortBy: 'RECOMMENDED',
              minStickerCount: 1,
              searchBy: 'ALL',
            },
          }),
          signal: AbortSignal.timeout(40000),
        })
        const d = await res.json().catch(() => null)
        const packs = d?.result?.stickerPacks || []
        if (!packs.length) return ctx.reply(`❌ No sticker packs found for "${keyword}".`)
        const lines = [`🔎 *Keyword:* ${keyword}`, '']
        packs.slice(0, 10).forEach((p, i) => {
          lines.push(`${i + 1}. *${String(p.name || 'Pack').slice(0, 40)}* — ${p.authorName || 'unknown'}`)
        })
        lines.push('', `◦ Sending pack #${pick} now. Run .stickersearch ${keyword} <number> for another.`)
        await ctx.reply(box('𝐒𝐓𝐈𝐂𝐊𝐄𝐑 𝐒𝐄𝐀𝐑𝐂𝐇', lines))
        const pack = packs[pick - 1] || packs[0]
        const files = String(pack.resourceFiles || '').split(',').filter(Boolean).slice(0, 10)
        const prefixUrl = pack.resourceUrlPrefix || ''
        let sent = 0
        for (const f of files) {
          try {
            const buf = await fetchBuf(prefixUrl + f)
            const sticker = await toSticker(buf)
            await ctx.send({ sticker })
            sent++
          } catch {}
        }
        if (!sent) return ctx.reply('❌ Found the pack but its stickers could not be downloaded.')
      } catch (e) {
        return fail(ctx, '𝐒𝐓𝐈𝐂𝐊𝐄𝐑 𝐒𝐄𝐀𝐑𝐂𝐇', e)
      }
    },
  },
  {
    pattern: 'wallpaper',
    fromMe: false,
    desc: 'search HD wallpapers on uhdpaper',
    usage: '.wallpaper <word> — or .wallpaper <word>, <count> for more',
    type: 'search',
    handler: async (sock, msg, args, ctx) => {
      const raw = (args || '').trim()
      if (!raw) return ctx.reply('❌ *Use:* .wallpaper <word> — e.g. .wallpaper anime, 5')
      let q = raw
      let count = 3
      const cm = raw.match(/^(.*?)[,\s]+(\d{1,2})$/)
      if (cm) {
        q = cm[1].trim()
        count = Math.max(1, Math.min(20, parseInt(cm[2], 10)))
      }
      try {
        await ctx.reply(`⏳ Searching wallpapers for "${q}"…`)
        const res = await fetch(`https://www.uhdpaper.com/search?q=${encodeURIComponent(q)}&by-date=true`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(40000),
        })
        if (!res.ok) throw new Error(`uhdpaper HTTP ${res.status}`)
        const cheerio = require('cheerio')
        const $ = cheerio.load(await res.text())
        const items = []
        $('.post-outer').each((i, el) => {
          if (items.length >= count) return
          const title = $(el).find('h2').first().text().trim()
          const res2 = $(el).find('b').first().text().trim()
          const img = $(el).find('img').first().attr('data-src') || $(el).find('img').first().attr('src') || ''
          if (img) items.push({ title, res: res2, img })
        })
        if (!items.length) return ctx.reply(`❌ No wallpapers found for "${q}".`)
        let sent = 0
        for (const it of items) {
          try {
            const buf = await fetchBuf(it.img)
            await ctx.send({
              image: buf,
              caption:
                sent === 0
                  ? box('𝐖𝐀𝐋𝐋𝐏𝐀𝐏𝐄𝐑', [
                      `🔎 *Query:* ${q}`,
                      `🖼️ *Title:* ${it.title.slice(0, 70)}`,
                      `📐 *Resolution:* ${it.res || '—'}`,
                    ])
                  : `🖼️ *${it.title.slice(0, 70)}* • 📐 ${it.res || '—'}`,
            })
            sent++
          } catch {}
        }
        if (!sent) return ctx.reply('❌ Found wallpapers but none of the images could be downloaded.')
      } catch (e) {
        return fail(ctx, '𝐖𝐀𝐋𝐋𝐏𝐀𝐏𝐄𝐑', e)
      }
    },
  },
]

module.exports = { commands, watchProviderLines }
