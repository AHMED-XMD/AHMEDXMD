// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/nsfw.js
// ============================================================
'use strict'

/*
 * NSFW commands ported from Toxic-MD (test build, 2026-11-29) —
 * the menu's separate NSFW section. Toxic's insults are replaced
 * with plain AHMED XMD wording; the logic is his.
 *
 * Live-verified 2026-11-29 (see BUILD-REPORT.md):
 *  - nekobot.xyz API works (success:true + real image URL).
 *  - xvideos.com search + video pages scrape fine, BUT Toxic's
 *    own extraction regexes are broken as shipped (a stray
 *    backtick in each pattern means they can never match the
 *    real page code). This port uses corrected regexes, verified
 *    against a live video page.
 */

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
const { makeXnxxHandler } = require('../lib/xnxx-source-links')
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'

const commands = [
  {
    pattern: 'ass',
    fromMe: false,
    desc: 'NSFW image (nekobot, type=ass)',
    usage: '.ass',
    type: 'nsfw',
    handler: async (sock, msg, args, ctx) => {
      try {
        const res = await fetch('https://nekobot.xyz/api/image?type=ass', { signal: AbortSignal.timeout(30000) })
        if (!res.ok) throw new Error(`nekobot HTTP ${res.status}`)
        const data = await res.json().catch(() => null)
        if (!data?.success || !data?.message) throw new Error('nekobot returned no image')
        await ctx.send({
          image: { url: data.message },
          caption: box('𝐍𝐒𝐅𝐖', ['🔞 *Type:* ass']),
        })
      } catch (e) {
        return fail(ctx, '𝐍𝐒𝐅𝐖', e)
      }
    },
  },
  {
    pattern: 'xvideos',
    fromMe: false,
    desc: 'search and download an XVideos clip',
    usage: '.xvideos <search words>',
    type: 'nsfw',
    handler: async (sock, msg, args, ctx) => {
      const q = (args || '').trim()
      if (!q) return ctx.reply('❌ *Use:* .xvideos <search words>')
      if (q.length > 150) return ctx.reply('❌ Keep the search under 150 characters.')
      try {
        await ctx.reply(`⏳ Searching XVideos for "${q}"…`)
        const sres = await fetch(`https://www.xvideos.com/?k=${encodeURIComponent(q)}&sort=new`, {
          headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
          signal: AbortSignal.timeout(30000),
        })
        if (!sres.ok) throw new Error(`xvideos search HTTP ${sres.status}`)
        const shtml = await sres.text()
        const cheerio = require('cheerio')
        const $ = cheerio.load(shtml)
        let firstHref = null
        $('div.thumb-block a[href^="/video"]').each((i, el) => {
          if (!firstHref) firstHref = $(el).attr('href')
        })
        if (!firstHref) return ctx.reply(`❌ Nothing found on XVideos for "${q}".`)
        const videoUrl = `https://www.xvideos.com${firstHref}`
        const vres = await fetch(videoUrl, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) })
        if (!vres.ok) throw new Error(`xvideos page HTTP ${vres.status}`)
        const html = await vres.text()
        // corrected patterns — Toxic's carry a stray backtick and
        // can never match (verified against a live page 2026-11-29)
        const high = /html5player\.setVideoUrlHigh\('([^']+)'\)/.exec(html)?.[1]
        const low = /html5player\.setVideoUrlLow\('([^']+)'\)/.exec(html)?.[1]
        const thumb = /html5player\.setThumbUrl169\('([^']+)'\)/.exec(html)?.[1]
        const title = /html5player\.setVideoTitle\('([^']+)'\)/.exec(html)?.[1] || 'XVideos'
        const mp4 = high || low
        if (!mp4) return ctx.reply('❌ Found the video but no MP4 link could be extracted.')
        const cleanTitle = title.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 60)
        // VISIBILITY FIX (2026-12-05): no externalAdReply here. This was
        // the only media send in the bot carrying an ad-reply card, and
        // receiving clients rendered the card instead of the video (the
        // bot's own phone showed the composed card, the other person got
        // nothing playable). The plain shape below is byte-for-byte the
        // .video send, which shows for everyone. (The messageSecret /
        // relay theory was checked first: this command goes through
        // ctx.send → sendMessage, which stamps the secret — harness-
        // verified — so the ad card was the remaining difference.)
        await ctx.send({
          video: { url: mp4 },
          mimetype: 'video/mp4',
          fileName: `${cleanTitle}.mp4`,
          caption: box('𝐗𝐕𝐈𝐃𝐄𝐎𝐒', [`🔞 *Title:* ${title.slice(0, 80)}`]),
        })
      } catch (e) {
        return fail(ctx, '𝐗𝐕𝐈𝐃𝐄𝐎𝐒', e)
      }
    },
  },
  {
    pattern: 'xnxx',
    fromMe: true,
    desc: 'owner self-chat only; source page links (adult opt-in required)',
    usage: '.xnxx <search words>',
    type: 'nsfw',
    handler: makeXnxxHandler(),
  },
  {
    pattern: 'boobs',
    aliases: ['tits', 'boobies'],
    fromMe: false,
    desc: 'NSFW image (nekobot, type=boobs)',
    usage: '.boobs',
    type: 'nsfw',
    handler: async (sock, msg, args, ctx) => {
      try {
        const res = await fetch('https://nekobot.xyz/api/image?type=boobs', { signal: AbortSignal.timeout(30000) })
        if (!res.ok) throw new Error(`nekobot HTTP ${res.status}`)
        const data = await res.json().catch(() => null)
        if (!data?.success || !data?.message) throw new Error('nekobot returned no image')
        await ctx.send({
          image: { url: data.message },
          caption: box('𝐍𝐒𝐅𝐖', ['🔞 *Type:* boobs']),
        })
      } catch (e) {
        return fail(ctx, '𝐍𝐒𝐅𝐖', e)
      }
    },
  },
  {
    pattern: 'hentai',
    fromMe: false,
    desc: 'search hentai images (Konachan / Yande.re)',
    usage: '.hentai <search words>',
    type: 'nsfw',
    handler: async (sock, msg, args, ctx) => {
      const term = (args || '').trim()
      if (!term) return ctx.reply('❌ *Use:* .hentai <search words> — e.g. .hentai hinata')
      // Toxic-MD's search design: the term becomes a booru tag,
      // explicit rating only, Konachan first (random order),
      // Yande.re as fallback; two attempts per provider.
      const tag = term.toLowerCase().replace(/\s+/g, '_')
      const providers = [
        { name: 'Konachan', base: 'https://konachan.com/post.json', random: true },
        { name: 'Yande.re', base: 'https://yande.re/post.json', random: false },
      ]
      const attempts = [`${tag} rating:explicit`, `*${tag}* rating:explicit`]
      try {
        await ctx.reply(`⏳ Searching hentai for "${term}"…`)
        let found = null
        for (const p of providers) {
          for (const tags of attempts) {
            const q = p.random ? `${tags} order:random` : tags
            try {
              const res = await fetch(`${p.base}?tags=${encodeURIComponent(q)}&limit=30`, {
                headers: { 'User-Agent': UA, Accept: 'application/json' },
                signal: AbortSignal.timeout(20000),
              })
              if (!res.ok) continue
              const posts = await res.json().catch(() => null)
              if (!Array.isArray(posts)) continue
              const usable = posts.filter((x) => x.file_url && /\.(jpe?g|png)$/i.test(x.file_url))
              if (usable.length) { found = { provider: p.name, posts: usable }; break }
            } catch { /* try the next attempt */ }
          }
          if (found) break
        }
        if (!found) return ctx.reply(`❌ Nothing found for "${term}". Try a different search.`)
        const picked = [...found.posts].sort(() => Math.random() - 0.5).slice(0, 2)
        for (const post of picked) {
          const tags = String(post.tags || '').split(' ').slice(0, 8).join(', ')
          await ctx.send({
            image: { url: post.file_url },
            caption: box('𝐇𝐄𝐍𝐓𝐀𝐈', [
              `🔍 *Search:* ${term}`,
              `🏷️ *Tags:* ${tags || '—'}`,
              `📦 *Source:* ${found.provider}`,
            ]),
          })
        }
      } catch (e) {
        return fail(ctx, '𝐇𝐄𝐍𝐓𝐀𝐈', e)
      }
    },
  },
]

module.exports = { commands }
