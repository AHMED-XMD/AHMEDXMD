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

const CATEGORY_ORDER = ['general', 'owner', 'system', 'settings', 'group', 'groupadmin', 'protection', 'download', 'audio', 'ai', 'fun', 'games', 'image', 'channel', 'reactions', 'sticker', 'video', 'media', 'search', 'notes', 'tools', 'islamic']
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
  pay: 'system', payall: 'system', setbio: 'system', setpp: 'system',
  setprefix: 'system', setstatus: 'system',
  addkeyword: 'settings', afk: 'settings', alwaysonline: 'settings',
  alink: 'settings', autojoin: 'settings',
  astatus: 'settings', autoreact: 'settings', autorecording: 'settings',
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
  enhance: 'image', pencil: 'image', sketch: 'image', wanted: 'image',
  // channel / reactions
  chr: 'channel', chreact: 'channel', addchannel: 'channel',
  removechannel: 'channel', updatechannels: 'channel', listchannels: 'channel',
  cid: 'channel', followch: 'channel',
  angry: 'reactions', confused: 'reactions', happy: 'reactions',
  heart: 'reactions', hot: 'reactions', moon: 'reactions', nikal: 'reactions',
  sad: 'reactions', shy: 'reactions',
  // tools splits
  circle: 'sticker', exif: 'sticker', sticker: 'sticker', take: 'sticker',
  ttp: 'sticker', vsticker: 'sticker',
  mp4: 'video', vcompress: 'video', vnote: 'video', vreverse: 'video',
  vrotate: 'video', vtrim: 'video',
  img: 'media', photo: 'media', setvv: 'media', toimg: 'media',
  tomp3: 'media', toptt: 'media', vv: 'media', vv2: 'media',
  define: 'search', fullss: 'search', ip: 'search', ison: 'search',
  linkinfo: 'search', shortlink: 'search', ss: 'search', url: 'search',
  weather: 'search', whois: 'search', wiki: 'search',
  delnote: 'notes', delschedule: 'notes', getschedule: 'notes',
  note: 'notes', notes: 'notes', remind: 'notes', setschedule: 'notes',
  // general / tools fix-ups
  runtime: 'general', online: 'general', connect: 'general', jid: 'general', getjid: 'general',
  getpp: 'tools', allpp: 'tools', savepp: 'tools',
}
function canonType(pattern, type) {
  const t = String(type || 'misc').toLowerCase()
  return MENU_CATEGORY_OVERRIDES[pattern] || TYPE_SYNONYMS[t] || t
}

const MENU_TITLES = { ...CATEGORY_TITLES, owner: 'OWNER' }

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

function menuList(ctx) {
  const list = [...(ctx.registry?.list || [])].map((r) => ({ ...r, type: canonType(r.pattern, r.type) }))
  // Also list the base engine's plugin commands (owner order 2026-11-26:
  // his plugins must show in the menu too). Ours win name collisions;
  // 'pair' stays hidden — it points at a dead external API and our
  // .connect replaces it (no fake listings).
  const seen = new Set(list.map((r) => r.pattern))
  try {
    const all = require('../xmd').commands || []
    const SKIP = new Set(['menu', 'pair'])
    for (const c of all) {
      const p = String(c.pattern || '').toLowerCase()
      if (p === 'undefined') continue
      if (!p || seen.has(p) || SKIP.has(p) || c.dontAddCommandList) continue
      seen.add(p)
      list.push({ pattern: p, type: canonType(p, c.category || 'misc'), desc: c.desc || '' })
    }
  } catch (e) {}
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
      '┌─── ❖ *𝐒𝐘𝐒𝐓𝐄𝐌 𝐈𝐍𝐅𝐎* ❖ ───┐',
      `│ 👤 *User:* ${ctx.pushName}`,
      `│ 📱 *Bot No:* ${ctx.session.number}`,
      `│ 📍 *Prefix:* \` ${prefix === '' ? 'none' : prefix} \``,
      `│ 🔐 *Mode:* ${s.mode === 'self' ? 'PRIVATE' : 'PUBLIC'}`,
      `│ ⏳ *Uptime:* ${uptimeStr}`,
      `│ 📅 *Date:* ${dateStr}`,
      `│ 📊 *Total Cmds:* ${list.length}`,
      '└━━━━━━━━━━━━━━━━━━━━━━━━┘'
    )
  }
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  for (const cat of cats) {
    if (onlyCat && cat !== onlyCat) continue
    const regs = list.filter((r) => r.type === cat).sort((a, b) => a.pattern.localeCompare(b.pattern))
    if (!regs.length) continue
    lines.push('', `┌───〔 *${boldSerif(MENU_TITLES[cat] || cat.toUpperCase())}* 〕───`)
    for (const r of regs) lines.push(`│ ${prefix}${smallCaps(r.pattern)}`)
    lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━━━━┈')
  }
  lines.push(
    '',
    onlyCat
      ? `_Type \`${prefix}menu\` for all sections._`
      : `_Use \`${prefix}help <command>\` for detailed usage info._`,
    '',
    '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
  )
  return lines.join('\n')
}

// Short menu for the .menu IMAGE CAPTION — Arslan's form (owner order
// 2026-11-26: "jaisa Arslan ka aata tha, menu mai image waisa karo"):
// one image message whose caption is the menu. WhatsApp cuts image
// captions at ~1,000 chars, so the caption carries the system info and
// the category index with real counts; the full command list is one
// command away (.allmenu, plain text).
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
    cells.push(`${MENU_TITLES[cat] || cat.toUpperCase()} ${n}`)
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
    '┌─── ❖ *𝐒𝐘𝐒𝐓𝐄𝐌 𝐈𝐍𝐅𝐎* ❖ ───┐',
    `│ 👤 *User:* ${ctx.pushName}`,
    `│ 🔐 *Mode:* ${s.mode === 'self' ? 'PRIVATE' : 'PUBLIC'}`,
    `│ ⏳ *Uptime:* ${uptimeStr}`,
    `│ 📊 *Commands:* ${list.length}`,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
    '',
    '┌─── ❖ *𝐂𝐀𝐓𝐄𝐆𝐎𝐑𝐈𝐄𝐒* ❖ ───┐',
    ...catRows,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
    '',
    `_Type ${prefix}menu <section> — e.g. ${prefix}menu download — for one section, or ${prefix}allmenu for everything._`,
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
    '┌─── ❖ *𝐂𝐎𝐌𝐌𝐀𝐍𝐃 𝐆𝐔𝐈𝐃𝐄* ❖ ───┐',
    `│ 📊 *Total Commands:* ${list.length}`,
    '│ Every command shows what it does.',
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
  ]
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  for (const cat of cats) {
    const regs = list.filter((r) => r.type === cat).sort((a, b) => a.pattern.localeCompare(b.pattern))
    if (!regs.length) continue
    lines.push('', `┌───〔 *${MENU_TITLES[cat] || cat.toUpperCase()}* 〕───`)
    for (const r of regs) lines.push(`│ ${prefix}${r.pattern} — ${cleanDesc(r.desc)}`)
    lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━━━━┈')
  }
  lines.push('', '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !')
  return lines.join('\n')
}

// Levanter-style: .menu <section> shows ONLY that section.
const SECTION_ALIASES = { botsettings: 'settings', audioeffects: 'audio', videotools: 'video', groupadmins: 'groupadmin' }
function menuSectionArg(args) {
  const want = String(args || '').trim().toLowerCase().replace(/\s+/g, '')
  if (!want) return null
  const key = SECTION_ALIASES[want] || want
  return CATEGORY_ORDER.includes(key) ? key : null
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
        const onlyCat = menuSectionArg(args)
        if (onlyCat) return ctx.reply(buildMenu(ctx, onlyCat))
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
          if (sent) return
        }
        await ctx.reply(buildMenu(ctx))
      },
    },
    {
      pattern: 'allmenu',
      aliases: ['fullmenu', 'allcmds'],
      fromMe: false,
      desc: 'full command list as text',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply(buildMenu(ctx, menuSectionArg(args) || undefined))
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
          .sendMessage(ctx.jid, { text: '⚡ Pinging...' }, { quoted: msg })
          .catch(() => null)
        const ms = Date.now() - start
        const pong = `⚡ *Pong!* ${ms} ms`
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
          `┌─── ❖ *𝐒𝐓𝐀𝐓𝐔𝐒* ❖ ───┐\n│ ✅ *Status:* AHMED XMD is alive\n│ 📱 *Number:* ${ctx.session.number}\n│ ⏱️ *Session uptime:* ${h}h ${min}m ${s}s\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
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
          'TEL;type=CELL;type=VOICE;waid=923714628395:+92 371 4628395',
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
            '┌─── ❖ *𝐇𝐄𝐋𝐏* ❖ ───┐',
            '│ ❓ *AHMED XMD — Help*',
            `│ ◦ Details for a command: ${prefix}help <command>`,
            `│ ◦ Full command list: ${prefix}menu`,
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
            '',
            '┌───〔 *CATEGORIES* 〕───',
          ]
          for (const cat of cats) {
            const n = list.filter((r) => r.type === cat).length
            lines.push(`│ ${CATEGORY_TITLES[cat] || cat.toUpperCase()} — ${n} commands`)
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
            `❌ Command *${name}* not found. See the full list with ${prefix}menu.`
          )
        }
        const lines = [
          '┌─── ❖ *𝐇𝐄𝐋𝐏* ❖ ───┐',
          `│ ❓ *${prefix}${reg.pattern}*`,
          `│ 📝 ${reg.desc || '—'}`,
          `│ 📂 *Category:* ${CATEGORY_TITLES[reg.type] || reg.type.toUpperCase()}`,
          `│ 👥 *Access:* ${reg.fromMe ? 'Owner only (own number)' : 'Everyone'}`,
          `│ ⌨️ *Usage:* ${reg.usage || `${prefix}${reg.pattern}`}`,
          '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
        ]
        return ctx.reply(lines.join('\n'))
      },
    },
    {
      pattern: 'uptime',
      fromMe: false,
      desc: 'bot uptime of this session',
      usage: '.uptime',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        const upSec = Math.floor((Date.now() - ctx.session.startedAt) / 1000)
        const connectedAt = ctx.session.meta?.connectedAt
        const since = connectedAt
          ? new Date(connectedAt).toLocaleString()
          : '—'
        await ctx.reply(
          `┌─── ❖ *𝐔𝐏𝐓𝐈𝐌𝐄* ❖ ───┐\n│ 📱 *Number:* ${ctx.session.number}\n│ 🟢 *Session uptime:* ${fmtDur(upSec)}\n│ 🔌 *Connected since:* ${since}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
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
          `┌─── ❖ *𝐓𝐎𝐓𝐀𝐋 𝐆𝐑𝐎𝐔𝐏𝐒* ❖ ───┐\n│ 👥 *Total Groups:* ${n}${communities ? `\n│ 🏘️ *Communities:* ${communities} (not counted above)` : ''}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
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
  let ours = []
  try { ours = require('../lib/xmd-adapter').getFacade('0').registry.list || [] } catch (e) {}
  const list = [...ours].map((r) => ({ ...r, type: canonType(r.pattern, r.type) }))
  const seen = new Set(list.map((r) => r.pattern))
  try {
    const all = require('../xmd').commands || []
    const SKIP = new Set(['pair'])
    for (const c of all) {
      const p = String(c.pattern || '').toLowerCase()
      if (p === 'undefined') continue
      if (!p || seen.has(p) || SKIP.has(p) || c.dontAddCommandList) continue
      seen.add(p)
      list.push({ pattern: p, type: canonType(p, c.category || 'misc'), desc: c.desc || '', fromMe: !!c.fromMe, aliases: Array.isArray(c.alias) ? c.alias : [] })
    }
  } catch (e) {}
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
