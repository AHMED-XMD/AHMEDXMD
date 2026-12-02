'use strict'

/*
 * AHMED XMD — Silva Tech Nexus downloader plugin.
 * .twitter and .capcut download videos through the Silva Tech
 * Nexus public API (https://downloader.silvatechs.com) — one
 * endpoint, no API key: GET /api/public/download?url=..&format=mp4
 * returns { status, result: { title, platform, type, quality,
 * download_url } }. download_url may be relative; it is resolved
 * against the API host. The result type is checked before
 * sending — a non-video result fails openly. Every failure ends
 * in an honest menu-style reply; this handler never throws.
 */

const axios = require('axios')

const SILVA_BASE = 'https://downloader.silvatechs.com'
const UA = { 'User-Agent': 'AHMEDXMD/1.0' }

// ---- house style helpers (same as .menu / .spotify) ----
function boldSans(str) {
  const A = 0x1d5d4, a = 0x1d5ee, n = 0x1d7ec
  return String(str).replace(/[A-Za-z0-9]/g, (c) => {
    if (c >= 'A' && c <= 'Z') return String.fromCodePoint(A + c.charCodeAt(0) - 65)
    if (c >= 'a' && c <= 'z') return String.fromCodePoint(a + c.charCodeAt(0) - 97)
    return String.fromCodePoint(n + c.charCodeAt(0) - 48)
  })
}
const SC_MAP = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function boldSerif(str) {
  const n = 0x1d7ce
  return String(str).replace(/[A-Za-z0-9]/g, (c) => {
    if (/[A-Za-z]/.test(c)) return SC_MAP[c.toUpperCase()]
    return String.fromCodePoint(n + c.charCodeAt(0) - 48)
  })
}
function menuCard(botName, section, rows) {
  const title = `✨ ${boldSans(String(botName || 'AHMED XMD').toUpperCase())} ✨`
  const inner = ('      ' + title).padEnd(28, ' ')
  let out = '┏━━━━━━━━━━━━━━━━━━━━━━━━┓\n'
  out += `┃${inner}┃\n`
  out += '┗━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n'
  out += `┌──── *${boldSerif(section)}* ────┐\n`
  for (const [emoji, label, value] of rows) out += `│ ${emoji} *${label}:* ${value}\n`
  out += '└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n'
  out += '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
  return out
}

function makeHandler(section, urlHint, usageExample) {
  return async (sock, msg, args, ctx) => {
    const botName = ctx.session?.settings?.botName || 'AHMED XMD'
    try {
      const text = (args || '').trim()
      const url = (text.match(/https?:\/\/\S+/) || [])[0] || ''
      if (!url || !urlHint.test(url)) {
        return ctx.reply(menuCard(botName, section, [
          ['⚠️', 'Status', 'No valid link given'],
          ['💡', 'Usage', usageExample],
        ]))
      }

      const apiUrl = `${SILVA_BASE}/api/public/download?url=${encodeURIComponent(url)}&format=mp4`
      const { data } = await axios.get(apiUrl, { timeout: 60000, headers: UA })
      const result = data && data.result
      if (!data || data.status !== true || !result || !result.download_url) {
        return ctx.reply(menuCard(botName, section, [
          ['❌', 'Status', 'Download failed'],
          ['💡', 'Note', 'The video could not be fetched. It may be private or removed.'],
        ]))
      }
      if (result.type && result.type !== 'video') {
        return ctx.reply(menuCard(botName, section, [
          ['❌', 'Status', 'That link did not return a video'],
        ]))
      }

      let dlUrl = result.download_url
      if (dlUrl.startsWith('/')) dlUrl = SILVA_BASE + dlUrl

      await sock.sendMessage(ctx.jid, {
        video: { url: dlUrl },
        mimetype: 'video/mp4',
        caption: menuCard(botName, section, [
          ['🎬', 'Title', result.title || 'Video'],
          ['🎞️', 'Quality', result.quality || 'HD'],
          ['✅', 'Status', 'Downloaded'],
        ]),
      }, { quoted: msg })
    } catch (err) {
      console.error(`[SILVA:${section}] handler error:`, err?.message || err)
      try {
        await ctx.reply(menuCard(botName, section, [
          ['❌', 'Status', 'Download failed'],
          ['💡', 'Note', 'Please try again in a moment'],
        ]))
      } catch {}
    }
  }
}

module.exports = {
  commands: [
    {
      pattern: 'twitter',
      aliases: ['xdl', 'tweet', 'tw'],
      fromMe: false,
      desc: 'download a Twitter / X video — .twitter <link>',
      usage: '.twitter <Twitter or X video link>',
      type: 'download',
      handler: makeHandler('TWITTER', /(twitter\.com|x\.com)/i, '.twitter https://x.com/...'),
    },
    {
      pattern: 'capcut',
      aliases: ['ccdl'],
      fromMe: false,
      desc: 'download a CapCut video — .capcut <link>',
      usage: '.capcut <CapCut video link>',
      type: 'download',
      handler: makeHandler('CAPCUT', /capcut\.com/i, '.capcut https://www.capcut.com/...'),
    },
  ],
}
