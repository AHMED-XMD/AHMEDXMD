'use strict'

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
      desc: 'clear all messages in this chat (owner)',
      usage: '.clear — run it inside the chat or group to clear',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        // Baileys rc13 ChatModification clear shape (verified in
        // Types/Chat.d.ts + Utils/chat-utils.js): { clear: true,
        // lastMessages } — the command message itself is the latest
        // message, so its range covers everything up to now. This is
        // a CLEAR (chat stays, messages go), never a chat delete.
        try {
          await sock.chatModify({ clear: true, lastMessages: [msg] }, ctx.jid)
        } catch {
          return ctx.reply('❌ Could not clear this chat. Please try again.')
        }
        await ctx.reply('🧹 *Chat cleared*')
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
            `\u{1F524} Your prefix is currently *${cur === '' ? 'none \u2014 commands run bare' : cur}*\n\u25E6 *Change:* .setprefix <anything> \u2014 e.g. .setprefix ! or .setprefix ahmed\n\u25E6 *Remove:* .setprefix null`
          )
        }
        if (p.toLowerCase() === 'null') {
          ctx.session.settings.prefix = ''
          ctx.saveSettings()
          return ctx.reply('\u2705 *Prefix removed* \u2014 commands now work without any prefix.\n\u25E6 *Example:* menu, ping, alive\n\u25E6 *Bring it back:* type `setprefix .` (bare, no prefix)')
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
            `🔐 Your mode is currently *${ctx.session.settings.mode}*.\n◦ *public* — anyone can use your bot's commands\n◦ *self* — only you (the paired number)\n◦ *Use:* .mode public / .mode self`
          )
        }
        ctx.session.settings.mode = m
        ctx.saveSettings()
        await ctx.reply(`✅ Your bot mode is now *${m}*`)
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
          `┌─── ❖ *𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒* ❖ ───┐\n│ 🤖 *Bot name:* ${s.botName}\n│ ⚡ *Prefix:* ${s.prefix === '' ? 'none (commands run bare)' : s.prefix}\n│ 🔐 *Mode:* ${s.mode}\n│ 🔗 *Antilink:* ON in ${antilinkOn} group(s)\n│ 👋 *Welcome:* ON in ${welcomeOn} group(s)\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n\n◦ *Change:* ${s.prefix}setprefix <anything — name, number, symbols — or null for no prefix> • ${s.prefix}mode public|self\n\n⚡ 𝐏𝐎𝐖𝐄𝐑𝐄𝐃 𝐁𝐘 𝐀𝐇𝐌𝐄𝐃 𝐗`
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
      pattern: 'ban',
      fromMe: true,
      desc: 'ban a user — the bot ignores their commands (owner)',
      usage: '.ban — reply to or tag the user to ban',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ *Use:* .ban — reply to or tag the user to ban.')
        const target = targets[0]
        if (digits(target) === digits(ctx.session.number)) {
          return ctx.reply('❌ You cannot ban yourself.')
        }
        const s = ctx.session.settings
        if (!Array.isArray(s.banned)) s.banned = []
        if (s.banned.some((b) => digits(b) === digits(target))) {
          return ctx.reply(`⚠️ @${digits(target)} is already banned.`, { mentions: [target] })
        }
        s.banned.push(target)
        ctx.saveSettings()
        await ctx.reply(`🚫 @${digits(target)} banned — I will ignore their commands.`, {
          mentions: [target],
        })
      },
    },
    {
      pattern: 'unban',
      fromMe: true,
      desc: 'unban a user (owner)',
      usage: '.unban — reply to or tag the user to unban',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ *Use:* .unban — reply to or tag the user to unban.')
        const target = targets[0]
        const s = ctx.session.settings
        if (!Array.isArray(s.banned)) s.banned = []
        const before = s.banned.length
        s.banned = s.banned.filter((b) => digits(b) !== digits(target))
        if (s.banned.length === before) {
          return ctx.reply(`⚠️ @${digits(target)} is not banned.`, { mentions: [target] })
        }
        ctx.saveSettings()
        await ctx.reply(`✅ @${digits(target)} unbanned.`, { mentions: [target] })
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
            `┌─── ❖ *𝐒𝐔𝐃𝐎* ❖ ───┐\n│ No sudo numbers set.\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ *Add:* ${ctx.prefix}setsudo <number>`
          )
        }
        const rows = s.sudo.map((n) => `│ ◦ ${n}`).join('\n')
        await ctx.reply(
          `┌─── ❖ *𝐒𝐔𝐃𝐎 𝐍𝐔𝐌𝐁𝐄𝐑𝐒* ❖ ───┐\n${rows}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ These numbers can use owner commands on this bot.`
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
      pattern: 'setbio',
      fromMe: true,
      desc: 'set the bot about text (owner)',
      usage: '.setbio <text>',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const text = (args || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .setbio <text>')
        try {
          await sock.updateProfileStatus(text)
        } catch {
          return ctx.reply('❌ Could not update the about text. Please try again.')
        }
        await ctx.reply('✅ *About updated*')
      },
    },
    {
      pattern: 'setstatus',
      fromMe: true,
      desc: 'post a WhatsApp status on the bot account (owner)',
      usage: '.setstatus — reply to an image, video, audio or text, or type .setstatus <text>',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        if (!resolveStatusContent || !postStatus || !allGroupsAudience) {
          return ctx.reply('❌ Status tools are unavailable right now.')
        }
        const resolved = await resolveStatusContent(sock, msg, ctx)
        if (!resolved) {
          return ctx.reply('❌ *Use:* .setstatus — reply to an image, video, audio or text, or type .setstatus <text>')
        }
        if (resolved.error) return ctx.reply(resolved.error)
        // A status needs an explicit audience: the deduped union of
        // all joined groups' participants (same helper as .gst).
        const audience = await allGroupsAudience(sock)
        if (!audience) return ctx.reply('❌ Could not fetch the group list.')
        if (!audience.length) return ctx.reply('❌ This bot is not in any group — a status needs an audience.')
        try {
          await postStatus(sock, resolved.content, resolved.isText, audience)
        } catch (e) {
          const reason = (e && e.message) || String(e || 'unknown error')
          console.log('[status]', JSON.stringify({ feature: 'setstatus', fired: false, reason }))
          return ctx.reply(`❌ Could not post the status. (${reason.length > 120 ? reason.slice(0, 120) + '…' : reason})`)
        }
        console.log('[status]', JSON.stringify({ feature: 'setstatus', fired: true, audience: audience.length }))
        await ctx.reply('✅ Status posted')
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
