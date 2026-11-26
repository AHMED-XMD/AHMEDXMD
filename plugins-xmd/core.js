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

const CATEGORY_ORDER = ['general', 'owner', 'group', 'protection', 'download', 'music', 'audio', 'ai', 'fun', 'channel', 'tools', 'islamic']
const CATEGORY_TITLES = {
  general: 'GENERAL',
  group: 'GROUP',
  download: 'DOWNLOAD',
  fun: 'FUN',
  islamic: 'ISLAMIC',
  tools: 'TOOLS',
  owner: 'OWNER (own number only)',
  protection: 'PROTECTION',
  music: 'MUSIC',
  audio: 'AUDIO EFFECTS',
  ai: 'AI',
  channel: 'CHANNEL',
  misc: 'MISC',
}

// Menu tidy-up (owner order 2026-11-26): every command sits under the
// section its WORK belongs to, whatever category its plugin declared.
// Declared-type synonyms fold stray buckets into the canonical ones;
// the per-pattern overrides move commands whose declared category is
// wrong for what they do (audio effects declared 'tools', the global
// toggles declared 'settings', channel tools declared 'owner', ...).
const TYPE_SYNONYMS = { settings: 'owner', media: 'tools', utility: 'tools', main: 'general', info: 'tools', misc: 'tools' }
const MENU_CATEGORY_OVERRIDES = {
  antilink: 'protection', antigm: 'protection', antistatus: 'protection',
  antidelete: 'protection', antiedit: 'protection', antibad: 'protection',
  antilinkstatus: 'protection', resetwarnings: 'protection',
  tsend: 'owner', call: 'owner',
  gfilter: 'group', gstop: 'group',
  ytmovietrailer: 'download',
  bass: 'audio', deep: 'audio', fast: 'audio', slow: 'audio', robot: 'audio',
  chr: 'channel', happy: 'channel', heart: 'channel', angry: 'channel',
  sad: 'channel', shy: 'channel', moon: 'channel', confused: 'channel',
  hot: 'channel', nikal: 'channel', chreact: 'channel',
  addchannel: 'channel', removechannel: 'channel', updatechannels: 'channel',
  listchannels: 'channel', cid: 'channel', followch: 'channel',
  runtime: 'general', online: 'general', connect: 'general', jid: 'general',
  getpp: 'tools', allpp: 'tools', savepp: 'tools',
}
function canonType(pattern, type) {
  const t = String(type || 'misc').toLowerCase()
  return MENU_CATEGORY_OVERRIDES[pattern] || TYPE_SYNONYMS[t] || t
}

const MENU_TITLES = { ...CATEGORY_TITLES, owner: 'OWNER' }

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
      list.push({ pattern: p, type: canonType(p, c.category || 'misc') })
    }
  } catch (e) {}
  return list
}

function buildMenu(ctx) {
  const list = menuList(ctx).filter((r) => r.pattern !== 'menu' && r.pattern !== 'allmenu')
  const s = ctx.session.settings
  const prefix = s.prefix || '.'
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
    '',
    '┌─── ❖ *𝐒𝐘𝐒𝐓𝐄𝐌 𝐈𝐍𝐅𝐎* ❖ ───┐',
    `│ 👤 *User:* ${ctx.pushName}`,
    `│ 📱 *Bot No:* ${ctx.session.number}`,
    `│ 📍 *Prefix:* \` ${prefix} \``,
    `│ 🔐 *Mode:* ${s.mode === 'self' ? 'PRIVATE' : 'PUBLIC'}`,
    `│ ⏳ *Uptime:* ${uptimeStr}`,
    `│ 📅 *Date:* ${dateStr}`,
    `│ 📊 *Total Cmds:* ${list.length}`,
    '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
  ]
  const cats = [...CATEGORY_ORDER]
  for (const reg of list) if (!cats.includes(reg.type)) cats.push(reg.type)
  for (const cat of cats) {
    const regs = list.filter((r) => r.type === cat).sort((a, b) => a.pattern.localeCompare(b.pattern))
    if (!regs.length) continue
    lines.push('', `┌───〔 *${MENU_TITLES[cat] || cat.toUpperCase()}* 〕───`)
    for (const r of regs) lines.push(`│ ${prefix}${r.pattern}`)
    lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━━━━┈')
  }
  lines.push(
    '',
    `_Use \`${prefix}help <command>\` for detailed usage info._`,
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
  const prefix = s.prefix || '.'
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
  const catRows = []
  for (const cat of cats) {
    const n = list.filter((r) => r.type === cat).length
    if (!n) continue
    catRows.push(`│ 📂 *${MENU_TITLES[cat] || cat.toUpperCase()}:* ${n}`)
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
    `_Type ${prefix}allmenu for the full command list._`,
    '',
    '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !',
  ].join('\n')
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
        await ctx.reply(buildMenu(ctx))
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
          .sendMessage(ctx.jid, { text: '🏓 Pinging...' }, { quoted: msg })
          .catch(() => null)
        const ms = Date.now() - start
        const pong = `🏓 *Pong!* ⚡ ${ms} ms`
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
      pattern: 'support',
      fromMe: false,
      desc: 'community links & support',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        await ctx.replyLink(
          [
            '┌─── ❖ *𝐒𝐔𝐏𝐏𝐎𝐑𝐓* ❖ ───┐',
            '│ 🤝 *AHMED XMD — Community & Support*',
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
            '',
            '*COMMUNITY:*',
            '',
            '◦ *Channel:*',
            '  whatsapp.com/channel/0029VbBXeYg545usuoSSqB1S',
            '',
            '◦ *Stickers Channel:*',
            '  whatsapp.com/channel/0029Vb8EK6l3gvWfrZpfOm23',
            '',
            '◦ *Website:* ahmedxmd.com',
            '',
            '⚡ 𝐏𝐎𝐖𝐄𝐑𝐄𝐃 𝐁𝐘 𝐀𝐇𝐌𝐄𝐃 𝐗',
          ].join('\n')
        )
      },
    },
    {
      pattern: 'feedback',
      fromMe: false,
      desc: 'send feedback to the bot owner',
      usage: '.feedback <message>',
      type: 'general',
      handler: async (sock, msg, args, ctx) => {
        const text = (args || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .feedback <message>')
        const digits = (jid) => (jid || '').split('@')[0].split(':')[0]
        const ownerJid = `${digits(String(sock.user?.id || '').split('@')[0].split(':')[0])}@s.whatsapp.net`
        let where = 'DM'
        if (ctx.isGroup) {
          const meta = await ctx.getGroupMeta().catch(() => null)
          where = meta?.subject || 'Group'
        }
        const from = `+${digits(ctx.sender)}${msg.pushName ? ` (${msg.pushName})` : ''}`
        const box = [
          '┌─── ❖ *𝐅𝐄𝐄𝐃𝐁𝐀𝐂𝐊* ❖ ───┐',
          `│ 👤 *From:* ${from}`,
          `│ 💬 *Where:* ${where}`,
          `│ ✉️ *Message:* ${text}`,
          '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
        ].join('\n')
        try {
          await sock.sendMessage(ownerJid, { text: box, mentions: [ctx.sender] })
        } catch {
          return ctx.reply('❌ Could not send your feedback right now. Please try again later.')
        }
        await ctx.reply('✅ *Feedback sent* — thank you!')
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
