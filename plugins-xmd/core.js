'use strict'

/*
 * AHMED XMD — core commands plugin (General category).
 * .menu is built live from the plugin registry, grouped by category,
 * so any plugin added later shows up in the menu automatically.
 */

// Owner banner (assets/start-banner.jpg) shown on top of the menu,
// cached once at load. Falls back to a text-only menu if missing.
let MENU_BANNER = null
try { MENU_BANNER = require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'start-banner.jpg')) } catch (e) {}

// Menu audios (owner order 2026-12-05): clips in assets/menu-audio/
// (audio extracted from the 12 Instagram reels he picked). After every
// .menu, ONE clip goes out as an audio message — picked at random,
// never the same one twice in a row for a number. Only the file list
// is scanned at load; each clip is read + sanity-checked at send time,
// so a missing/corrupt file is skipped silently and the menu itself
// can never fail because of this.
const MENU_AUDIO_FILES = (() => {
  try {
    const fs = require('fs')
    const dir = require('path').join(__dirname, '..', 'assets', 'menu-audio')
    return fs
      .readdirSync(dir)
      .filter((n) => /\.mp3$/i.test(n))
      .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
      .map((n) => require('path').join(dir, n))
  } catch (e) {
    return []
  }
})()
// Last clip index sent per bot number — RAM only, bounded.
const menuAudioLast = new Map()
async function sendMenuAudio(sock, ctx, quotedMsg) {
  try {
    const total = MENU_AUDIO_FILES.length
    if (!total) return
    const key = String((sock && sock.user && sock.user.id) || 'default').split(/[:@]/)[0]
    const last = menuAudioLast.has(key) ? menuAudioLast.get(key) : -1
    let start = Math.floor(Math.random() * total)
    if (total > 1 && start === last) start = (start + 1) % total
    for (let k = 0; k < total; k++) {
      const idx = (start + k) % total
      if (total > 1 && idx === last) continue
      let buf = null
      try { buf = require('fs').readFileSync(MENU_AUDIO_FILES[idx]) } catch (e) {}
      // Sanity: real MP3 (ID3 tag or frame sync), sane size.
      const looksMp3 =
        buf &&
        buf.length > 10000 &&
        ((buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
          (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0))
      if (!looksMp3) continue
      // Owner order 2026-12-05 (23:53 correction): the audio rides
      // AS A REPLY to the USER's .menu command message — the caller
      // passes that original message (ctx msg); if it is unavailable,
      // send the audio plain (quoting must never cost the audio or
      // the menu).
      const opts = quotedMsg && quotedMsg.key ? { quoted: quotedMsg } : undefined
      const sent = await sock
        .sendMessage(ctx.jid, { audio: buf, mimetype: 'audio/mpeg', fileName: 'AHMED XMD Menu.mp3' }, opts)
        .catch(() => null)
      if (sent) {
        if (menuAudioLast.size > 200) menuAudioLast.clear()
        menuAudioLast.set(key, idx)
      }
      return
    }
  } catch (e) {}
}

const CATEGORY_ORDER = ['general', 'owner', 'system', 'settings', 'group', 'groupadmin', 'protection', 'download', 'audio', 'ai', 'fun', 'games', 'image', 'reactions', 'sticker', 'video', 'media', 'search', 'notes', 'tools', 'islamic', 'privacy', 'nsfw']
const CATEGORY_TITLES = {
  general: 'GENERAL',
  owner: 'OWNER',
  system: 'SYSTEM',
  settings: 'BOT SETTINGS',
  group: 'GROUP',
  groupadmin: 'GROUP ADMIN',
  protection: 'PROTECTION',
  download: 'DOWNLOAD',
  audio: 'AUDIO EFFECTS',
  ai: 'AI',
  fun: 'FUN',
  games: 'GAMES',
  image: 'IMAGE',
  channel: 'CHANNEL',
  reactions: 'REACTIONS',
  sticker: 'STICKER',
  video: 'VIDEO TOOLS',
  media: 'MEDIA',
  search: 'SEARCH',
  notes: 'NOTES',
  tools: 'TOOLS',
  islamic: 'ISLAMIC',
  privacy: 'PRIVACY',
  nsfw: 'NSFW',
  misc: 'MISC',
}

// Menu tidy-up (owner order 2026-11-26): every command sits under the
// section its WORK belongs to, whatever category its plugin declared.
// Declared-type synonyms fold stray buckets into the canonical ones;
// the per-pattern overrides move commands whose declared category is
// wrong for what they do (audio effects declared 'tools', the global
// toggles declared 'settings', channel tools declared 'owner', ...).
const TYPE_SYNONYMS = { music: 'download', utility: 'tools', main: 'general', info: 'tools', misc: 'tools' }
const MENU_CATEGORY_OVERRIDES = {
  // owner / system / settings
  tsend: 'owner', settings: 'system', inspect: 'system', msgtype: 'system',
  pay: 'system', payall: 'system', setpp: 'system',
  setprefix: 'system',
  addkeyword: 'settings', afk: 'settings', alwaysonline: 'settings',
  autojoin: 'settings', stickerreact: 'fun', setcover: 'profile',
  astatus: 'settings', autoreact: 'settings', autostickerreact: 'settings', autorecording: 'settings',
  autoseen: 'settings', autostatus: 'settings', autotyping: 'settings',
  call: 'settings', heartreact: 'settings',
  readmessage: 'settings', removekeyword: 'settings', statusreact: 'settings',
  statusreply: 'settings', vvkeywords: 'settings',
  // group admin (member actions) vs group (info/settings)
  acceptall: 'groupadmin', add: 'groupadmin', amute: 'groupadmin',
  approve: 'groupadmin', aunmute: 'groupadmin', demote: 'groupadmin',
  dll: 'groupadmin', dlt: 'groupadmin', invite: 'groupadmin',
  kall: 'groupadmin', kick: 'groupadmin', left: 'groupadmin',
  lockgc: 'groupadmin', mute: 'groupadmin', newgc: 'groupadmin',
  out: 'groupadmin', pdm: 'groupadmin', promote: 'groupadmin',
  reject: 'groupadmin', rejectall: 'groupadmin', removeadmins: 'groupadmin',
  removeall2: 'groupadmin', removemembers: 'groupadmin',
  requestlist: 'groupadmin', requests: 'groupadmin', revoke: 'groupadmin',
  stop: 'groupadmin', unlockgc: 'groupadmin', unmute: 'groupadmin',
  gfilter: 'group', gstop: 'group',
  // protection
  antilink: 'protection', antigm: 'protection', antistatus: 'protection',
  antidelete: 'protection', antiedit: 'protection', antibad: 'protection',
  antilinkstatus: 'protection', resetwarnings: 'protection',
  antibot: 'protection', antifake: 'protection', antiword: 'protection',
  filter: 'protection',
  // download / audio
  ytmovietrailer: 'download',
  bass: 'audio', deep: 'audio', fast: 'audio', slow: 'audio', robot: 'audio',
  // fun splits
  quiz: 'games', slot: 'games', ttt: 'games',
  bokeh: 'image', cartoon: 'image', color: 'image', dark: 'image',
  enhance: 'image', remini: 'image', pencil: 'image', sketch: 'image', wanted: 'image',
  // channel / reactions
  angry: 'reactions', confused: 'reactions', happy: 'reactions',
  heart: 'reactions', hot: 'reactions', moon: 'reactions', nikal: 'reactions',
  sad: 'reactions', shy: 'reactions',
  // tools splits
  circle: 'sticker', exif: 'sticker', sticker: 'sticker', take: 'sticker',
  ttp: 'sticker', vsticker: 'sticker',
  mp4: 'video', vcompress: 'video', vnote: 'video', vreverse: 'video',
  vrotate: 'video', vtrim: 'video',
  img: 'media', photo: 'media', setvv: 'media', toimg: 'media',
  tomp3: 'media', toptt: 'media', vv: 'media', vv2: 'media', antivv: 'media',
  define: 'search', fullss: 'search', ip: 'search', ison: 'search', check: 'search',
  linkinfo: 'search', shortlink: 'search', ss: 'search', url: 'search',
  weather: 'search', whois: 'search', wiki: 'search',
  delnote: 'notes', delschedule: 'notes', getschedule: 'notes',
  note: 'notes', notes: 'notes', remind: 'notes', setschedule: 'notes',
  // general / tools fix-ups
  runtime: 'general', online: 'general', connect: 'general', pair: 'general', jid: 'general', getjid: 'general',
  getpp: 'tools', allpp: 'tools', savepp: 'tools',
}
function canonType(pattern, type) {
  const t = String(type || 'misc').toLowerCase()
  return MENU_CATEGORY_OVERRIDES[pattern] || TYPE_SYNONYMS[t] || t
}

const MENU_TITLES = { ...CATEGORY_TITLES, owner: 'OWNER' }

// i18n (owner order 2026-12-11, TEST): menu headings/labels follow
// the number's chosen language; command names stay English.
// Non-Latin titles skip the mathematical-bold styling (it only
// covers A-Z) and print as-is.
function T(ctx, key, vars) {
  try { return ctx.t(key, vars) } catch { return require('../lib/i18n').t('en', key, vars) }
}
function catTitle(ctx, cat) {
  const title = T(ctx, 'cat_' + cat)
  const shown = title === 'cat_' + cat ? (MENU_TITLES[cat] || cat.toUpperCase()) : title
  return /^[\x00-\x7F]+$/.test(shown) ? boldSerif(shown) : shown
}
function heading(ctx, key) {
  const title = T(ctx, key)
  return /^[\x00-\x7F]+$/.test(title) ? smallCaps(title) : title
}

// Small caps (ᴀʟɪᴠᴇ style) for menu command names — owner pick
// 2026-11-30 (sample 2 of 4). s/x have no small-cap glyph and stay
// as-is, same quirk as the channel template.
const SMALL_CAPS = { a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ', k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 's', t: 'ᴛ', u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ' }
function smallCaps(str) {
  return [...String(str).toLowerCase()].map((c) => SMALL_CAPS[c] || c).join('')
}

// Mathematical bold (𝐆𝐄𝐍𝐄𝐑𝐀𝐋 style) for menu section titles
// (owner order 2026-11-30: font change — the commands themselves,
// their order and the layout stay untouched).
function boldSerif(str) {
  return [...String(str)]
    .map((ch) => {
      const c = ch.codePointAt(0)
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d400 + c - 65)
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d41a + c - 97)
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ce + c - 48)
      return ch
    })
    .join('')
}

// Mathematical bold sans (𝗔𝗛𝗠𝗘𝗗 style) for the menu banner title.
function boldSans(str) {
  return [...String(str)]
    .map((ch) => {
      const c = ch.codePointAt(0)
      if (c >= 65 && c <= 90) return String.fromCodePoint(0x1d5d4 + c - 65)
      if (c >= 97 && c <= 122) return String.fromCodePoint(0x1d5ee + c - 97)
      if (c >= 48 && c <= 57) return String.fromCodePoint(0x1d7ec + c - 48)
      return ch
    })
    .join('')
}

function menuList(ctx, { includeMenu = false } = {}) {
  const { effectiveAliases, registeredCommand } = require('../lib/command-dispatch-policy')
  const commands = require('../xmd').commands || []
  const descriptions = new Map((ctx.registry?.list || []).map((entry) => [entry.pattern, entry]))
  const seen = new Set()
  const list = []
  for (const command of commands) {
    if (!command || typeof command.pattern !== 'string') continue
    const pattern = command.pattern.toLowerCase()
    if (!pattern || seen.has(pattern) || pattern === 'pair' || (pattern === 'menu' && !includeMenu)) continue
    if (registeredCommand(commands, pattern) !== command) continue
    seen.add(pattern)
    const extra = descriptions.get(pattern)
    if (extra?.hidden || command.dontAddCommandList) continue
    list.push({
      ...(extra || {}),
      pattern,
      type: canonType(pattern, extra?.type || command.category || 'misc'),
      desc: extra?.desc || command.desc || '',
      fromMe: Boolean(command.fromMe),
      aliases: effectiveAliases(commands, pattern, command.alias),
    })
  }
  return list
}

function buildMenu(ctx, onlyCat) {
  const list = menuList(ctx).filter((r) => r.pattern !== 'menu' && r.pattern !== 'allmenu')
  const s = ctx.session.settings
  const prefix = typeof s.prefix === 'string' ? s.prefix : '.'
  const upSec = Math.max(
    0,
    Math.floor((Date.now() - (ctx.session.startedAt || Date.now())) / 1000)
  )
  const uptimeStr = `${Math.floor(upSec / 3600)}h ${Math.floor((upSec % 3600) / 60)}m`
  const dateStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Karachi',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date())
  const title = `✨ ${boldSans((s.botName || 'AHMED XMD').toUpperCase())} ✨`
  const titleLen = [...title].length
  const bannerMid =
    '┃' + ' '.repeat(6) + title + ' '.repeat(Math.max(0, 28 - 6 - titleLen)) + '┃'
  const lines = [
    '┏━━━━━━━━━━━━━━━━━━━━━━━━┓',
    bannerMid,
    '┗━━━━━━━━━━━━━━━━━━━━━━━━┛',
  ]
  if (!onlyCat) {
    lines.push(
      '',
      '┌──── *' + heading(ctx, 'system_info') + '* ────┐',
      `│ 👤 *${T(ctx, 'user')}:* ${ctx.pushName}`,
      `│ 📱 *${T(ctx, 'bot_no')}:* ${ctx.session.number}`,
      `│ 📍 *${T(ctx, 'prefix')}:* \` ${prefix === '' ? 'none' : prefix} \``,
      `│ 🔐 *${T(ctx, 'mode')}:* ${T(ctx, s.mode === 'self' ? 'private' : 'public')}`,
      `│ ⏳ *${T(ctx, 'uptime')}:* ${uptimeStr}`,
      `│ 📅 *${T(ctx, 'date')}:* ${dateStr}`,
      `│ 📊 *${T(ctx, 'total_cmds')}:* ${list.length}`,
      '└━━━━━━━━━━━━━━━━━━━━━━━━┘'
    )
  }
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  for (const cat of cats) {
    if (onlyCat && cat !== onlyCat) continue
    const regs = list.filter((r) => r.type === cat).sort((a, b) => a.pattern.localeCompare(b.pattern))
    if (!regs.length) continue
    lines.push('', `┌───〔 *${catTitle(ctx, cat)}* 〕───`)
    for (const r of regs) lines.push(`│ ${prefix}${smallCaps(r.pattern)}`)
    lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━━━━┈')
  }
  lines.push(
    '',
    onlyCat
      ? `_${T(ctx, 'type_menu_all', { prefix })}_`
      : `_${T(ctx, 'use_help', { prefix })}_`,
    '',
    '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
  )
  return lines.join('\n')
}

// AHMED XMD short menu: use a single image caption.
// one image message whose caption is the menu. WhatsApp cuts image
// captions at ~1,000 chars, so the caption carries the system info and
// the category index with real counts; the full command list is one
// command away (.list, plain text).
function buildMenuCaption(ctx) {
  const list = menuList(ctx)
  const s = ctx.session.settings
  const prefix = typeof s.prefix === 'string' ? s.prefix : '.'
  const upSec = Math.max(
    0,
    Math.floor((Date.now() - (ctx.session.startedAt || Date.now())) / 1000)
  )
  const uptimeStr = `${Math.floor(upSec / 3600)}h ${Math.floor((upSec % 3600) / 60)}m`
  const title = `✨ ${boldSans((s.botName || 'AHMED XMD').toUpperCase())} ✨`
  const titleLen = [...title].length
  const bannerMid =
    '┃' + ' '.repeat(6) + title + ' '.repeat(Math.max(0, 28 - 6 - titleLen)) + '┃'
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  const cells = []
  for (const cat of cats) {
    const n = list.filter((r) => r.type === cat).length
    if (!n) continue
    cells.push(`${T(ctx, 'cat_' + cat) === 'cat_' + cat ? (MENU_TITLES[cat] || cat.toUpperCase()) : T(ctx, 'cat_' + cat)} ${n}`)
  }
  const catRows = []
  for (let i = 0; i < cells.length; i += 3) {
    catRows.push(`│ ${i === 0 ? '📂 ' : '   '}${cells.slice(i, i + 3).join(' • ')}`)
  }
  return [
    '┏━━━━━━━━━━━━━━━━━━━━━━━━┓',
    bannerMid,
    '┗━━━━━━━━━━━━━━━━━━━━━━━━┛',
    '',
    '┌──── *' + heading(ctx, 'system_info') + '* ────┐',
    `│ 👤 *${T(ctx, 'user')}:* ${ctx.pushName}`,
    `│ 🔐 *${T(ctx, 'mode')}:* ${T(ctx, s.mode === 'self' ? 'private' : 'public')}`,
    `│ ⏳ *${T(ctx, 'uptime')}:* ${uptimeStr}`,
    `│ 📊 *${T(ctx, 'commands')}:* ${list.length}`,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
    '',
    '┌──── *' + heading(ctx, 'categories') + '* ────┐',
    ...catRows,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
    '',
    `_${T(ctx, 'type_menu_section', { prefix })}_`,
    '',
    '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !',
  ].join('\n')
}

// .list — the full guide: every command with a one-line "what it does",
// grouped in the same sections as the menu (owner order 2026-11-26).
function cleanDesc(d) {
  let t = String(d || '').replace(/\s+/g, ' ').trim()
  t = t.replace(/^[\s\p{Extended_Pictographic}\uFE0F•\-—:]+/u, '').trim()
  if (t.length > 72) t = t.slice(0, 69).trimEnd() + '...'
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'No description'
}
function buildList(ctx) {
  const list = menuList(ctx)
  const s = ctx.session.settings
  const prefix = typeof s.prefix === 'string' ? s.prefix : '.'
  const title = `✨ ${boldSans((s.botName || 'AHMED XMD').toUpperCase())} ✨`
  const titleLen = [...title].length
  const bannerMid =
    '┃' + ' '.repeat(6) + title + ' '.repeat(Math.max(0, 28 - 6 - titleLen)) + '┃'
  const lines = [
    '┏━━━━━━━━━━━━━━━━━━━━━━━━┓',
    bannerMid,
    '┗━━━━━━━━━━━━━━━━━━━━━━━━┛',
    '',
    '┌──── *' + heading(ctx, 'command_guide') + '* ────┐',
    `│ 📊 *${T(ctx, 'total_cmds')}:* ${list.length}`,
    `│ ${T(ctx, 'guide_line')}`,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
  ]
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  for (const cat of cats) {
    const regs = list.filter((r) => r.type === cat).sort((a, b) => a.pattern.localeCompare(b.pattern))
    if (!regs.length) continue
    lines.push('', `┌───〔 *${catTitle(ctx, cat)}* 〕───`)
    for (const r of regs) lines.push(`│ ${prefix}${r.pattern} — ${require('../lib/i18n').desc(ctx.lang, r.pattern, cleanDesc(r.desc))}`)
    lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━━━━┈')
  }
  lines.push('', '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !')
  return lines.join('\n')
}

// Levanter-style: .menu <section> shows ONLY that section.
const SECTION_ALIASES = { botsettings: 'settings', audioeffects: 'audio', videotools: 'video', groupadmins: 'groupadmin' }
function menuSectionArg(args, ctx) {
  const want = String(args || '').trim().toLowerCase().replace(/\s+/g, '')
  if (!want) return null
  const key = SECTION_ALIASES[want] || want
  if (CATEGORY_ORDER.includes(key) || CATEGORY_TITLES[key]) return key
  // Sections that exist only through the overrides (e.g. profile) sit
  // outside both lists — accept any section the menu actually shows,
  // so a .menus card button for it lands on its own list too.
  try {
    if (ctx && menuList(ctx).some((r) => r.type === key)) return key
  } catch (e) {}
  return null
}

function fmtDur(totalSec) {
  const d = Math.floor(totalSec / 86400)
  const h = Math.floor((totalSec % 86400) / 3600)
  const min = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  const parts = []
  if (d) parts.push(`${d}d`)
  if (h || d) parts.push(`${h}h`)
  if (min || h || d) parts.push(`${min}m`)
  parts.push(`${s}s`)
  return parts.join(' ')
}

module.exports = {
  commands: [
    {
      pattern: 'menu',
      fromMe: false,
      desc: 'show this menu',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        const onlyCat = menuSectionArg(args, ctx)
        if (onlyCat) {
          await ctx.reply(buildMenu(ctx, onlyCat)).catch(() => null)
          await sendMenuAudio(sock, ctx, msg)
          return
        }
        // Owner order 2026-11-26 (evening): ONE message — the DP
        // image with the FULL command list inside it as the caption.
        if (MENU_BANNER) {
          const sent = await sock
            .sendMessage(
              ctx.jid,
              { image: MENU_BANNER, caption: buildMenu(ctx) },
              { quoted: msg }
            )
            .catch(() => null)
          if (sent) {
            // Owner order 2026-12-05: a rotating reel audio rides
            // at the end of every menu — as a reply to the USER's
            // .menu command message (owner correction 2026-12-05
            // 23:53: quote his command, not the bot's menu message).
            await sendMenuAudio(sock, ctx, msg)
            return
          }
        }
        await ctx.reply(buildMenu(ctx)).catch(() => null)
        await sendMenuAudio(sock, ctx, msg)
      },
    },
    {
      pattern: 'list',
      fromMe: false,
      desc: 'Full command guide — every command with what it does',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply(buildList(ctx))
      },
    },
    {
      pattern: 'ping',
      fromMe: false,
      desc: 'speed test',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        const start = Date.now()
        const sent = await sock
          .sendMessage(ctx.jid, { text: T(ctx, 'pinging') }, { quoted: msg })
          .catch(() => null)
        const ms = Date.now() - start
        const pong = T(ctx, 'pong', { ms })
        if (sent) {
          await sock
            .sendMessage(ctx.jid, { text: pong, edit: sent.key })
            .catch(() => ctx.reply(pong))
        } else {
          await ctx.reply(pong)
        }
      },
    },
    {
      pattern: 'alive',
      fromMe: false,
      desc: 'bot status',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        const up = Math.floor((Date.now() - ctx.session.startedAt) / 1000)
        const h = Math.floor(up / 3600)
        const min = Math.floor((up % 3600) / 60)
        const s = up % 60
        await ctx.reply(
          `┌──── *${heading(ctx, 'status')}* ────┐\n│ ✅ *${T(ctx, 'status')}:* ${T(ctx, 'alive_line')}\n│ 📱 *${T(ctx, 'number')}:* ${ctx.session.number}\n│ ⏱️ *${T(ctx, 'session_uptime')}:* ${h}h ${min}m ${s}s\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      },
    },
    {
      pattern: 'owner',
      fromMe: false,
      desc: 'Owner contact card',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        // Ahmed's public AHMED X number as a tappable contact card.
        const vcard = [
          'BEGIN:VCARD',
          'VERSION:3.0',
          'FN:AHMED X',
          'TEL;type=CELL;type=VOICE;waid=923216479192:+92 321 6479192',
          'END:VCARD',
        ].join('\n')
        await sock.sendMessage(
          ctx.jid,
          { contacts: { displayName: 'AHMED X', contacts: [{ vcard }] } },
          { quoted: msg }
        )
      },
    },
    {
      pattern: 'help',
      fromMe: false,
      desc: 'command help. .help <command>',
      usage: '.help [command] — e.g. .help sticker',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        const prefix = ctx.session.settings.prefix || '.'
        const list = ctx.registry?.list || []
        const name = (args || '').trim().replace(/^\.+/, '').toLowerCase()
        if (!name) {
          const cats = []
          for (const r of list) if (!cats.includes(r.type)) cats.push(r.type)
          const lines = [
            '┌──── *' + heading(ctx, 'help') + '* ────┐',
            `│ ❓ *AHMED XMD — ${T(ctx, 'help')}*`,
            `│ ◦ ${T(ctx, 'help_details')}: ${prefix}help <command>`,
            `│ ◦ ${T(ctx, 'full_list')}: ${prefix}menu`,
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
            '',
            `┌───〔 *${heading(ctx, 'categories')}* 〕───`,
          ]
          for (const cat of cats) {
            const n = list.filter((r) => r.type === cat).length
            lines.push(`│ ${T(ctx, 'cat_' + cat) === 'cat_' + cat ? (CATEGORY_TITLES[cat] || cat.toUpperCase()) : T(ctx, 'cat_' + cat)} — ${n} ${T(ctx, 'commands')}`)
          }
          lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━━━━┈')
          return ctx.reply(lines.join('\n'))
        }
        let reg = ctx.registry?.map.get(name)
        if (!reg) {
          // Fall back to the base engine's registry so his commands get
          // the same styled help (owner order 2026-11-26, GPT rechecked).
          // Ours sit first in that array, so collisions still show ours.
          // His dead 'pair' entry stays hidden — our .connect replaces
          // it (no fake listings).
          try {
            const all = require('../xmd').commands || []
            const hit = all.find((c) => {
              if (!c || String(c.pattern || '').toLowerCase() === 'pair') return false
              if (String(c.pattern || '').toLowerCase() === name) return true
              return (Array.isArray(c.alias) ? c.alias : []).some(
                (a) => String(a).toLowerCase() === name
              )
            })
            if (hit) {
              const use = typeof hit.use === 'string' ? hit.use.trim() : ''
              reg = {
                pattern: hit.pattern,
                desc: hit.desc || '',
                type: hit.category || 'misc',
                fromMe: !!hit.fromMe,
                usage: use
                  ? use.startsWith('.')
                    ? use
                    : `${prefix}${hit.pattern} ${use}`
                  : undefined,
              }
            }
          } catch (e) {}
        }
        if (!reg) {
          return ctx.reply(
            T(ctx, 'not_found', { name, prefix })
          )
        }
        const lines = [
          '┌──── *' + heading(ctx, 'help') + '* ────┐',
          `│ ❓ *${prefix}${reg.pattern}*`,
          `│ 📝 ${require('../lib/i18n').desc(ctx.lang, reg.pattern, reg.desc || '—')}`,
          `│ 📂 *${T(ctx, 'category')}:* ${T(ctx, 'cat_' + reg.type) === 'cat_' + reg.type ? (CATEGORY_TITLES[reg.type] || reg.type.toUpperCase()) : T(ctx, 'cat_' + reg.type)}`,
          `│ 👥 *${T(ctx, 'access')}:* ${reg.fromMe ? T(ctx, 'owner_only') : T(ctx, 'everyone')}`,
          `│ ⌨️ *${T(ctx, 'usage')}:* ${reg.usage || `${prefix}${reg.pattern}`}`,
          '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
        ]
        return ctx.reply(lines.join('\n'))
      },
    },
    {
      pattern: 'uptime',
      alias: ['runtime'],
      fromMe: false,
      desc: 'bot runtime live card',
      usage: '.uptime',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        // Owner order 2026-12-16: text/link nahi — un ke bot jaisa
        // HTML card WhatsApp chat ke ANDAR. Ye Meta AI rich-response
        // envelope hai (lib/html-card.js): WhatsApp Android bubble
        // ke andar HTML/JS chala deta hai, seconds live tick karte
        // hain. Android-only + offline sandbox, is liye send fail ho
        // to video card, phir image, phir text fallback. Har number
        // asal, fake kuch nahi.
        const uc = require('../lib/uptime-card')
        const upSec = Math.floor((Date.now() - ctx.session.startedAt) / 1000)
        let pingMs = null
        try {
          const t0 = Date.now()
          const r = await Promise.race([
            sock.onWhatsApp(ctx.session.number).catch(() => null),
            new Promise((res) => setTimeout(() => res(null), 4000)),
          ])
          if (r) pingMs = Date.now() - t0
        } catch (e) {}
        const stats = uc.gatherStats({
          upSec,
          pingMs,
          commands: menuList(ctx).length,
          clock: new Date().toLocaleTimeString('en-GB', { timeZone: 'Asia/Karachi' }),
        })
        const liveUrl =
          process.env.XMD_PUBLIC_URL ||
          'https://ahmedxmd-test1-f97050d095aa.herokuapp.com/uptime'
        const caption =
          `┌──── *${heading(ctx, 'uptime')}* ────┐\n` +
          `│ ⏳ *${T(ctx, 'session_uptime')}:* ${fmtDur(upSec)}\n` +
          `│ 🌐 *Live page:* ${liveUrl}\n` +
          `└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        try {
          const hc = require('../lib/html-card')
          await hc.sendHtmlCard(sock, ctx.jid, {
            title: '⏱️ AHMED XMD — Bot Runtime',
            html: hc.uptimeCardHtml(stats),
            quoted: msg,
          })
          return
        } catch (e) {}
        try {
          const video = await uc.cardVideo(stats)
          await sock.sendMessage(
            ctx.jid,
            { video, mimetype: 'video/mp4', gifPlayback: true, caption },
            { quoted: msg }
          )
          return
        } catch (e) {}
        try {
          const image = await uc.cardImage(stats)
          await sock.sendMessage(ctx.jid, { image, caption }, { quoted: msg })
          return
        } catch (e) {}
        await ctx.reply(caption)
      },
    },
    {
      pattern: 'game',
      alias: ['games', 'play'],
      fromMe: false,
      desc: 'play Snake, Tic Tac Toe and 2048 in chat',
      usage: '.game',
      type: 'games',
      handler: async (sock, msg, args, ctx) => {
        // Owner order 2026-12-17: HTML card games. Same envelope as
        // .uptime — WhatsApp Android par card chat ke andar chalta
        // hai, teeno games offline card ke andar playable hain
        // (touch + swipe, score in-card). iOS/Web par card render
        // nahi hota, wahan clean text fallback. Koi fake score ya
        // server save nahi.
        try {
          const hc = require('../lib/html-card')
          const { gameCardHtml } = require('../lib/game-card')
          await hc.sendHtmlCard(sock, ctx.jid, {
            title: '🎮 AHMED XMD — Game Zone',
            html: gameCardHtml(),
            quoted: msg,
          })
          return
        } catch (e) {}
        await ctx.reply(
          '┌──── *ɢᴀᴍᴇ ᴢᴏɴᴇ* ────┐\n' +
            '│ 🎮 *Games chat ke andar hain*\n' +
            '│ 🐍 Snake · ❌ Tic Tac Toe · 🔢 2048\n' +
            '│ 📱 WhatsApp Android par .game chalao\n' +
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
        )
      },
    },
    {
      pattern: 'totalgc',
      fromMe: true,
      desc: 'total groups this bot is in (owner)',
      usage: '.totalgc',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        let groups = null
        try {
          groups = await sock.groupFetchAllParticipating()
        } catch {
          groups = null
        }
        if (!groups) return ctx.reply('❌ Could not count the groups right now.')
        const allGroups = Object.values(groups)
        const communities = allGroups.filter((g) => g.isCommunity || g.isCommunityAnnounce).length
        const n = allGroups.length - communities
        await ctx.reply(
          `┌──── *ᴛᴏᴛᴀʟ ɢʀᴏᴜᴘs* ────┐\n│ 👥 *Total Groups:* ${n}${communities ? `\n│ 🏘️ *Communities:* ${communities} (not counted above)` : ''}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      },
    },
  ],
}
// ── Public command catalog for the website docs (Ahmed's order
// 2026-12-01) ─────────────────────────────────────────────────────
// The SAME merge menuList() serves the bot menu from, exposed for
// the website's Commands page: a command added, removed or changed
// in the bot shows up in the catalog by itself — the site can never
// drift from the bot. Usage strings live in lib/commands-usage.json
// (pattern -> how to use it, without the prefix); a command with no
// entry there is served with usage=null and the site shows the bare
// command form.
let USAGE_MAP = null
function usageFor(pattern) {
  if (USAGE_MAP === null) {
    try { USAGE_MAP = require('../lib/commands-usage.json') } catch (e) { USAGE_MAP = {} }
  }
  return USAGE_MAP[pattern] || null
}

function getCatalog() {
  let registry
  try { registry = require('../lib/xmd-adapter').getFacade('0').registry } catch {}
  const list = menuList({ registry }, { includeMenu: true })
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  const sections = []
  for (const cat of cats) {
    const regs = list.filter((r) => r.type === cat).sort((a, b) => a.pattern.localeCompare(b.pattern))
    if (!regs.length) continue
    sections.push({
      id: cat,
      title: CATEGORY_TITLES[cat] || cat.toUpperCase(),
      commands: regs.map((r) => ({
        name: r.pattern,
        desc: r.desc || '',
        usage: usageFor(r.pattern),
        ownerOnly: !!r.fromMe,
        aliases: Array.isArray(r.aliases) ? r.aliases : (Array.isArray(r.alias) ? r.alias : []),
      })),
    })
  }
  return { total: list.length, sections }
}

module.exports.getCatalog = getCatalog

// Shared menu styling kit for plugins that render menu data in other
// shapes (the .menus cards): the same banner image .menu sends and
// the same title/name typography, so the shapes can never drift.
module.exports.menuKit = { boldSerif, boldSans, smallCaps, getBanner: () => MENU_BANNER }
module.exports.sendMenuAudio = sendMenuAudio
module.exports.menuAudioFiles = MENU_AUDIO_FILES
module.exports.menuSectionArg = menuSectionArg
