'use strict'
const i18n = require('../lib/i18n')

/*
 * AHMED XMD — owner commands plugin.
 * fromMe: true — only the paired number itself (the session owner)
 * can run these. Includes the per-user settings commands:
 * .setprefix, .mode, .settings — each session has its own settings,
 * changing them here never touches any other user's bot.
 */

const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const sharp = require('sharp')
const groupxPlugin = require('./groupx')

const { resolveStatusContent, postStatus, allGroupsAudience } = groupxPlugin._internals || {}

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]

/*
 * .setsudo/.delsudo target resolution (Levanter's order): the
 * replied-to user, then a mention, then the typed argument. Returns
 * phone-number digits or null. A @lid identity is resolved through
 * Baileys' LID mapping — a LID's own digits are NOT a phone number,
 * and an unresolvable LID yields no target.
 */
async function resolveSudoTarget(sock, ctx, args) {
  const q = ctx.quoted()
  let jid = q?.key?.participant || null
  if (!jid) {
    const ci =
      ctx.m.extendedTextMessage?.contextInfo ||
      ctx.m.imageMessage?.contextInfo ||
      ctx.m.videoMessage?.contextInfo ||
      null
    if (Array.isArray(ci?.mentionedJid) && ci.mentionedJid.length) jid = ci.mentionedJid[0]
  }
  if (jid) {
    if (jid.endsWith('@s.whatsapp.net')) return digits(jid)
    if (jid.endsWith('@lid') && sock.signalRepository?.lidMapping?.getPNForLID) {
      const pn = await sock.signalRepository.lidMapping.getPNForLID(jid).catch(() => null)
      if (pn) return digits(pn)
    }
    return null
  }
  const num = (args || '').replace(/\D/g, '')
  return num || null
}

/** Sudo targets must look like real phone numbers (7–15 digits). */
const isPhoneNumber = (num) => !!num && /^\d{7,15}$/.test(num)

const sudoListText = (s) =>
  Array.isArray(s.sudo) && s.sudo.length ? s.sudo.map((n) => `◦ ${n}`).join('\n') : '◦ (none)'

module.exports = {
  commands: [
    {
      pattern: 'restart',
      fromMe: true,
      desc: 'reconnect this session',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply('🔄 Restarting this session...')
        // Restart AFTER the handler returns: tearing the socket down
        // mid-command made the dispatcher send a second "something went
        // wrong" message (owner report 2026-11-30). One clean message only.
        const id = ctx.session.id
        const mgr = ctx.manager
        setTimeout(() => {
          try {
            mgr.restartSession(id).catch(() => {})
          } catch {}
        }, 1000)
      },
    },
    {
      pattern: 'logout',
      fromMe: true,
      desc: 'end this session',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        await ctx.reply('👋 Logging out this session. Bye!')
        ctx.manager.removeSession(ctx.session.id, { logout: true }).catch(() => {})
      },
    },
    {
      pattern: 'clear',
      fromMe: true,
      desc: 'clear all messages in a chat (owner) — this chat, a number, a JID, or a group by invite link',
      usage: '.clear • .clear 92300xxxxxxx • .clear <group invite link> — add "keepstarred" to keep starred messages',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        // Baileys rc13 ChatModification clear shape (verified in
        // Types/Chat.d.ts + Utils/chat-utils.js): { clear: true,
        // lastMessages } — the command message itself is the latest
        // message, so its range covers everything up to now. This is
        // a CLEAR (chat stays, messages go), never a chat delete.
        // TEST BUILD (2026-11-29): Toxic's .clear targeting added —
        // bare/.clear here keeps the original behaviour exactly;
        // a number, JID or group invite link clears that chat, and
        // "keepstarred" keeps starred messages.
        const raw = (args || '').trim()
        const keepStarred = /keepstarred/i.test(raw)
        const targetArg = raw.replace(/keepstarred/gi, '').trim()
        let target = ctx.jid
        try {
          if (targetArg && targetArg.toLowerCase() !== 'here') {
            if (targetArg.includes('chat.whatsapp.com/')) {
              const code = targetArg.split('chat.whatsapp.com/')[1].split(/[\s?#]/)[0]
              const info = await sock.groupGetInviteInfo(code)
              target = info.id
            } else if (targetArg.includes('@')) {
              target = targetArg
            } else if (/^\d{7,15}$/.test(targetArg.replace(/\D/g, ''))) {
              target = `${targetArg.replace(/\D/g, '')}@s.whatsapp.net`
            } else {
              return ctx.reply('❌ I could not read that target. Use .clear, a number, a JID, or a group invite link.')
            }
          }
          const mod = { clear: true, lastMessages: [msg] }
          if (keepStarred) mod.clear = { deleteStarredMessages: false }
          await sock.chatModify(mod, target)
        } catch {
          return ctx.reply('❌ Could not clear this chat. Please try again.')
        }
        await ctx.reply(`🧹 *Chat cleared*${target !== ctx.jid ? `: ${target}` : ''}${keepStarred ? ' (starred messages kept)' : ''}`)
      },
    },
    {
      pattern: 'setprefix',
      fromMe: true,
      desc: 'set your command prefix — anything you like, or null for no prefix (owner)',
      usage: '.setprefix <prefix> — name, number or symbols; .setprefix null = no prefix',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        // Owner spec 2026-11-30: ANY prefix the user wants (name,
        // number, 4-5 symbols — no symbol-only/length-3 limit), and
        // ".setprefix null" removes the prefix entirely so commands
        // run bare (ping, alive, menu).
        const p = (args || '').trim()
        const cur = typeof ctx.session.settings.prefix === 'string' ? ctx.session.settings.prefix : '.'
        if (!p) {
          return ctx.reply(
            `\u{1F524} Your prefix is currently *${cur === '' ? 'none \u2014 commands work bare AND with a dot' : cur}*\n\u25E6 *Change:* .setprefix <anything> \u2014 e.g. .setprefix ! or .setprefix ahmed\n\u25E6 *Remove:* .setprefix null`
          )
        }
        if (p.toLowerCase() === 'null') {
          ctx.session.settings.prefix = ''
          ctx.saveSettings()
          return ctx.reply('\u2705 *Prefix removed* \u2014 commands now work BOTH ways: without any prefix AND with a dot.\n\u25E6 *Example:* menu or .menu \u2022 ping or .ping \u2022 alive or .alive\n\u25E6 *Bring it back:* type `setprefix .` (bare, no prefix)')
        }
        if (p.length > 10 || /\s/.test(p)) {
          return ctx.reply('\u274C Prefix must be 1-10 characters with no spaces.\n\u25E6 *Example:* .setprefix ! / .setprefix ahmed / .setprefix null')
        }
        ctx.session.settings.prefix = p
        ctx.saveSettings()
        await ctx.reply(`\u2705 Your prefix is now *${p}*\n\u25E6 *Example:* ${p}menu`)
      },
    },
    {
      pattern: 'mode',
      fromMe: true,
      desc: 'mode public|self — who can use your bot',
      usage: '.mode public / .mode self',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const m = (args || '').trim().toLowerCase()
        if (m !== 'public' && m !== 'self') {
          return ctx.reply(
            `${ctx.t('mode_current', { mode: ctx.session.settings.mode })}\n◦ *public* — ${ctx.t('mode_public_desc')}\n◦ *self* — ${ctx.t('mode_self_desc')}\n◦ *${ctx.t('use')}:* .mode public / .mode self`
          )
        }
        ctx.session.settings.mode = m
        ctx.saveSettings()
        await ctx.reply(ctx.t('mode_set', { mode: m }))
      },
    },
    {
      pattern: 'settings',
      fromMe: true,
      desc: 'show your current settings',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const groups = Object.values(s.groups || {})
        const antilinkOn = groups.filter((g) => g.antilink).length
        const welcomeOn = groups.filter((g) => g.welcome).length
        await ctx.reply(
          `┌──── *${ctx.t('settings_title')}* ────┐\n│ 🤖 *${ctx.t('bot_name')}:* ${s.botName}\n│ 🌍 *${ctx.t('language_title')}:* ${i18n.languageName(s.language)}\n│ ⚡ *${ctx.t('prefix')}:* ${s.prefix === '' ? 'none (bare + dot both work)' : s.prefix}\n│ 🔐 *${ctx.t('mode')}:* ${s.mode}\n│ 🔗 *${ctx.t('antilink')}:* ${ctx.t('common_on')} in ${antilinkOn} ${ctx.t('group_s')}\n│ 👋 *${ctx.t('welcome')}:* ${ctx.t('common_on')} in ${welcomeOn} ${ctx.t('group_s')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n◦ *${ctx.t('change')}:* ${s.prefix}setprefix <anything — name, number, symbols — or null for no prefix> • ${s.prefix}mode public|self\n\n⚡ 𝐏𝐎𝐖𝐄𝐑𝐄𝐃 𝐁𝐘 𝐀𝐇𝐌𝐄𝐃 𝐗`
        )
      },
    },
    {
      pattern: 'join',
      fromMe: true,
      desc: 'join a group from an invite link (owner)',
      usage: '.join <group link>',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        // The link may be mixed into the command text or live in the
        // quoted message (ctx.findLink searches both, in that order).
        const code = ctx.findLink('group')
        if (!code) return ctx.reply('❌ *Use:* .join <group link>')
        // Owner spec 2026-11-30: three clear outcomes — already joined,
        // request sent (approval groups), or joined. Fixed 2026-11-30
        // 22:33 after the owner's live test: the old code called the
        // nonexistent sock.groupInviteInfo (real name:
        // groupGetInviteInfo), so info was always null and every case
        // fell through to "Joined"; and ANY groupAcceptInvite error —
        // including the one approval groups return — was mislabeled
        // "link expired". Membership is now checked by GROUP ID in
        // the participating list (no participant/LID matching), and
        // link validity is decided by the invite-info fetch alone:
        // a dead link fails there; an accept that leaves the bot a
        // non-member means the request is pending approval.
        let info = null
        try {
          info = await sock.groupGetInviteInfo(code)
        } catch {
          return ctx.reply('❌ Could not join. The link may be invalid or expired.')
        }
        const gid = info && info.id ? info.id : null
        if (!gid) return ctx.reply('❌ Could not join. The link may be invalid or expired.')
        const isMember = async () => {
          const all = await sock.groupFetchAllParticipating().catch(() => null)
          return !!(all && all[gid])
        }
        if (await isMember()) return ctx.reply('✅ Already joined this group.')
        await sock.groupAcceptInvite(code).catch(() => {})
        await new Promise((r) => setTimeout(r, 1500))
        if (await isMember()) return ctx.reply('✅ Joined the group.')
        return ctx.reply('📩 Join request sent — an admin needs to approve it.')
      },
    },
    {
      pattern: 'leave',
      fromMe: true,
      desc: 'leave the current group (owner)',
      usage: '.leave — run it inside the group to leave',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.isGroup) return ctx.reply('❌ *Use:* .leave — run it inside the group to leave.')
        await ctx.reply('👋 Leaving this group. Bye!')
        await sock.groupLeave(ctx.jid).catch(() => {})
      },
    },
    {
      pattern: 'setsudo',
      fromMe: true,
      desc: 'give a number owner-level access to this bot (owner)',
      usage: '.setsudo <number> — or reply to / tag the user',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        // RAW owner only: the dispatcher lets sudo numbers through
        // the fromMe gate, but managing the sudo list itself is
        // reserved for the paired number — this second check is the
        // real one for this command.
        if (!ctx.fromMe) return ctx.reply('🔒 This command is for the bot owner only.')
        const num = await resolveSudoTarget(sock, ctx, args)
        if (!isPhoneNumber(num)) {
          return ctx.reply('❌ *Use:* .setsudo <number> — or reply to / tag the user')
        }
        const s = ctx.session.settings
        if (!Array.isArray(s.sudo)) s.sudo = []
        if (s.sudo.some((n) => digits(n) === num)) {
          return ctx.reply(`⚠️ ${num} is already a sudo number.\n\n*Sudo numbers:*\n${sudoListText(s)}`)
        }
        s.sudo.push(num)
        ctx.saveSettings()
        await ctx.reply(`✅ *Sudo added* — ${num}\n\n*Sudo numbers:*\n${sudoListText(s)}`)
      },
    },
    {
      pattern: 'delsudo',
      fromMe: true,
      desc: 'remove a sudo number (owner)',
      usage: '.delsudo <number> — or reply to / tag the user',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.fromMe) return ctx.reply('🔒 This command is for the bot owner only.')
        const num = await resolveSudoTarget(sock, ctx, args)
        if (!isPhoneNumber(num)) {
          return ctx.reply('❌ *Use:* .delsudo <number> — or reply to / tag the user')
        }
        const s = ctx.session.settings
        if (!Array.isArray(s.sudo)) s.sudo = []
        if (!s.sudo.some((n) => digits(n) === num)) {
          return ctx.reply(`⚠️ ${num} is not a sudo number.\n\n*Sudo numbers:*\n${sudoListText(s)}`)
        }
        s.sudo = s.sudo.filter((n) => digits(n) !== num)
        ctx.saveSettings()
        await ctx.reply(`✅ *Sudo removed* — ${num}\n\n*Sudo numbers:*\n${sudoListText(s)}`)
      },
    },
    {
      pattern: 'getsudo',
      fromMe: true,
      desc: 'list the sudo numbers (owner)',
      usage: '.getsudo',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.fromMe) return ctx.reply('🔒 This command is for the bot owner only.')
        const s = ctx.session.settings
        if (!Array.isArray(s.sudo) || !s.sudo.length) {
          return ctx.reply(
            `┌──── *sᴜᴅᴏ* ────┐\n│ No sudo numbers set.\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ *Add:* ${ctx.prefix}setsudo <number>`
          )
        }
        const rows = s.sudo.map((n) => `│ ◦ ${n}`).join('\n')
        await ctx.reply(
          `┌──── *sᴜᴅᴏ ɴᴜᴍʙᴇʀs* ────┐\n${rows}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ These numbers can use owner commands on this bot.`
        )
      },
    },
    {
      pattern: 'setpp',
      fromMe: true,
      desc: 'set the bot profile picture (owner)',
      usage: '.setpp — reply to an image',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .setpp — reply to an image.')
        const qm = ctx.unwrap(q)
        if (getContentType(qm) !== 'imageMessage') {
          return ctx.reply('❌ *Use:* .setpp — reply to an *image*.')
        }
        const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that image.')
        // Same normalization as .gpp: 640×640 cover JPEG.
        const img = await sharp(buf)
          .resize(640, 640, { fit: 'cover' })
          .jpeg()
          .toBuffer()
          .catch(() => null)
        if (!img) return ctx.reply('❌ Failed to process that image.')
        const ownJid = `${digits(String(sock.user?.id || '').split('@')[0].split(':')[0])}@s.whatsapp.net`
        try {
          await sock.updateProfilePicture(ownJid, img)
        } catch {
          return ctx.reply('❌ WhatsApp rejected that picture. Try a different image.')
        }
        await ctx.reply('✅ *Profile picture updated*')
      },
    },
    {
      pattern: 'astatus',
      fromMe: true,
      desc: 'auto-send your status when someone replies asking for it (owner)',
      usage: '.astatus — show state • .astatus on/off — toggle',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const arg = (args || '').trim().toLowerCase()
        const on = s.autoStatusSend !== false
        if (!arg) {
          return ctx.reply(
            `📤 *Auto status send is ${on ? 'ON' : 'OFF'}*\n◦ When someone replies to your status with "send", I send them that status in their inbox.\n◦ *Use:* ${ctx.prefix}astatus on / ${ctx.prefix}astatus off`
          )
        }
        if (arg === 'on') {
          s.autoStatusSend = true
          ctx.saveSettings()
          return ctx.reply('✅ *Auto status send ON*')
        }
        if (arg === 'off') {
          s.autoStatusSend = false
          ctx.saveSettings()
          return ctx.reply('✅ *Auto status send OFF*')
        }
        return ctx.reply('❌ *Use:* .astatus on / .astatus off')
      },
    },
    {
      pattern: 'afk',
      fromMe: true,
      desc: 'away mode — the bot answers DMs/mentions for you (owner)',
      usage: '.afk <reason> — turn on • .afk off — turn off • .afk — status',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const arg = (args || '').trim()
        if (!arg) {
          if (s.afk) {
            const since = s.afk.since ? new Date(s.afk.since).toLocaleString() : '—'
            return ctx.reply(`💤 *AFK is ON*\n◦ *Reason:* ${s.afk.reason}\n◦ *Since:* ${since}\n◦ Turn it off with ${ctx.prefix}afk off — or just send any message yourself.`)
          }
          return ctx.reply(`💤 *AFK is OFF*\n◦ *Use:* ${ctx.prefix}afk <reason> to turn it on`)
        }
        if (arg.toLowerCase() === 'off') {
          if (!s.afk) return ctx.reply('💤 AFK is already off.')
          delete s.afk
          ctx.saveSettings()
          return ctx.reply('✅ *AFK off* — welcome back!')
        }
        s.afk = { reason: arg, since: Date.now() }
        ctx.saveSettings()
        await ctx.reply(`💤 *AFK on*\n◦ *Reason:* ${arg}\n◦ I will answer DMs and group mentions for you. Send any message yourself to turn it off.`)
      },
    },
  ],
}
