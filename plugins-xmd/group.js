'use strict'

/*
 * AHMED XMD — group management commands plugin.
 * Uses ctx.getGroupMeta() (cached per session, short TTL) so admin
 * checks stay fast even in big groups.
 */

const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const sharp = require('sharp')

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]
const userPart = (jid) => (jid || '').split('@')[0].split(':')[0]

/** True when the given JID is an admin of the current group (LID/PN robust). */
async function targetIsAdmin(ctx, target) {
  const meta = await ctx.getGroupMeta()
  if (!meta || !Array.isArray(meta.participants)) return false
  const p = meta.participants.find((x) => userPart(x.id) === userPart(target))
  return !!(p && (p.admin === 'admin' || p.admin === 'superadmin'))
}

async function needGroup(ctx) {
  if (!ctx.isGroup) {
    await ctx.reply('❌ Group only command.')
    return false
  }
  return true
}

async function needAdmin(ctx, { bot = false } = {}) {
  if (!(await ctx.senderIsAdmin())) {
    await ctx.reply('🔒 This command is for group admins only.')
    return false
  }
  if (bot && !(await ctx.botIsAdmin())) {
    await ctx.reply('🔒 This command is for group admins only.')
    return false
  }
  return true
}

const isAdminEntry = (p) => p && (p.admin === 'admin' || p.admin === 'superadmin')
const groupAdmins = (meta) => (meta?.participants || []).filter(isAdminEntry)

/**
 * Shared builder for .approve / .reject — identical mechanics, only
 * the Baileys action and the wording differ. The request list is
 * fetched FRESH on every call, so numbers always match the order
 * .requests showed (API order).
 */
function decideCommand(pattern, action) {
  const verb = action === 'approve' ? 'Approved' : 'Rejected'
  const icon = action === 'approve' ? '✅' : '❌'
  return {
    pattern,
    fromMe: false,
    desc: `${action} join requests (admin). .${pattern} <number> / .${pattern} all`,
    usage: `.${pattern} <number> — or .${pattern} all`,
    type: 'group',
    handler: async (sock, msg, args, ctx) => {
      if (!(await needGroup(ctx))) return
      if (!(await needAdmin(ctx, { bot: true }))) return
      const arg = (args || '').trim().toLowerCase()
      if (!arg) return ctx.reply(`❌ *Use:* .${pattern} <number> or .${pattern} all`)
      const list = await sock.groupRequestParticipantsList(ctx.jid).catch(() => null)
      if (!list) return ctx.reply('❌ Could not fetch join requests.')
      if (!list.length) return ctx.reply('✅ No pending join requests')
      if (arg === 'all') {
        const jids = list.map((r) => r.jid).filter(Boolean)
        const ok = await sock
          .groupRequestParticipantsUpdate(ctx.jid, jids, action)
          .then(() => true)
          .catch(() => false)
        if (!ok) return ctx.reply(`❌ Could not ${action} those requests.`)
        return ctx.reply(`${icon} *${verb} ${jids.length} join requests*`)
      }
      const n = parseInt(arg, 10)
      if (!Number.isInteger(n) || n < 1 || n > list.length) {
        return ctx.reply(`❌ Invalid number — choose 1 to ${list.length}, or use .${pattern} all`)
      }
      const target = list[n - 1]
      const ok = await sock
        .groupRequestParticipantsUpdate(ctx.jid, [target.jid], action)
        .then(() => true)
        .catch(() => false)
      if (!ok) return ctx.reply(`❌ Could not ${action} that request.`)
      await ctx.reply(`${icon} *${verb}* +${digits(target.jid)}`)
    },
  }
}

module.exports = {
  commands: [
    {
      pattern: 'tagall',
      fromMe: false,
      desc: 'mention everyone',
      usage: '.tagall [message] — 60s cooldown per group (owner exempt)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const meta = await ctx.getGroupMeta()
        if (!meta) return ctx.reply('❌ Could not read group info.')
        const mentions = meta.participants.map((p) => p.id)
        const header = args || 'Attention everyone!'
        const list = meta.participants.map((p) => `│ ◦ @${digits(p.id)}`).join('\n')
        const text =
          `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛\n\n` +
          `┌──── *ᴛᴀɢ ᴀʟʟ* ────┐\n` +
          `│ 📣 *Message:* ${header}\n` +
          `│ 👥 *Members:* ${mentions.length}\n` +
          `│\n` +
          `${list}\n` +
          `└──────────────────────┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        await sock.sendMessage(ctx.jid, { text, mentions }, { quoted: msg }).catch(() => {})
      },
    },
    {
      pattern: 'hidetag',
      fromMe: false,
      desc: 'hidden mention for text',
      usage: '.hidetag <text> — 60s cooldown per group (owner exempt)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const meta = await ctx.getGroupMeta()
        if (!meta) return ctx.reply('❌ Could not read group info.')
        // Mentions must be PHONE jids: in LID groups p.id is a
        // @lid, which does not tag/notify anyone (owner report
        // 2026-12-02). Same resolution as .members. No quote
        // either — the announcement must not hang off a reply.
        const mentions = meta.participants.map((p) =>
          [p.participantAlt, p.phoneNumber].find((j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net')) ||
          (typeof p.id === 'string' && p.id.endsWith('@s.whatsapp.net') ? p.id : null) ||
          p.id
        )
        await sock.sendMessage(ctx.jid, { text: args || '📣', mentions }).catch(() => {})
      },
    },
    {
      pattern: 'antilink',
      fromMe: false,
      desc: 'antilink del / warn / kick / off — act on link messages instantly',
      usage: '.antilink del (delete only) • .antilink warn (delete + warn) • .antilink kick (delete + remove) • .antilink off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        const cur = gs.antilinkMode || (gs.antilink ? 'warn' : 'off')
        if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off' || a === 'on') {
          gs.antilinkMode = a === 'on' ? 'warn' : a
          gs.antilink = gs.antilinkMode !== 'off'
          ctx.saveSettings()
          const label = { del: 'DELETE only', warn: 'DELETE + WARN', kick: 'DELETE + KICK', off: 'OFF' }[gs.antilinkMode]
          return ctx.reply(`🔗 Antilink mode is now *${label}*`)
        }
        return ctx.reply(`🔗 Antilink is currently *${cur.toUpperCase()}*.\n◦ *Use:* .antilink del / warn / kick / off`)
      },
    },
    {
      pattern: 'antiviewonce',
      fromMe: false,
      desc: 'antiviewonce on/off — when ON, view-once copies are also sent to your DM the moment they arrive in THIS chat (saving for .vv is always on)',
      usage: '.antiviewonce on / .antiviewonce off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (ctx.isGroup && !(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        if (a === 'on') { gs.antiviewonce = true; ctx.saveSettings(); return ctx.reply('👁️ Antiviewonce is now *ON* for this chat — view-once copies will also be sent to your DM the moment they arrive. (.vv can open them either way.)') }
        if (a === 'off') { gs.antiviewonce = false; ctx.saveSettings(); return ctx.reply('👁️ Antiviewonce is now *OFF* for this chat — copies are still saved silently, .vv can open them.') }
        return ctx.reply(`👁️ Antiviewonce is currently *${gs.antiviewonce ? 'ON' : 'OFF'}* in this chat.\n◦ *Use:* .antiviewonce on / .antiviewonce off`)
      },
    },
    {
      pattern: 'antiimage',
      fromMe: false,
      desc: 'antiimage del / warn / kick / off — act on image messages instantly',
      usage: '.antiimage del (delete only) • .antiimage warn (delete + warn) • .antiimage kick (delete + remove) • .antiimage off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        const cur = gs.antiimageMode || 'off'
        if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off' || a === 'on') {
          gs.antiimageMode = a === 'on' ? 'warn' : a
          ctx.saveSettings()
          const label = { del: 'DELETE only', warn: 'DELETE + WARN', kick: 'DELETE + KICK', off: 'OFF' }[gs.antiimageMode]
          return ctx.reply(`📷 Antiimage mode is now *${label}*`)
        }
        return ctx.reply(`📷 Antiimage is currently *${cur.toUpperCase()}*.\n◦ *Use:* .antiimage del / warn / kick / off`)
      },
    },
    {
      pattern: 'antivideo',
      fromMe: false,
      desc: 'antivideo del / warn / kick / off — act on video messages instantly',
      usage: '.antivideo del (delete only) • .antivideo warn (delete + warn) • .antivideo kick (delete + remove) • .antivideo off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        const cur = gs.antivideoMode || 'off'
        if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off' || a === 'on') {
          gs.antivideoMode = a === 'on' ? 'warn' : a
          ctx.saveSettings()
          const label = { del: 'DELETE only', warn: 'DELETE + WARN', kick: 'DELETE + KICK', off: 'OFF' }[gs.antivideoMode]
          return ctx.reply(`🎬 Antivideo mode is now *${label}*`)
        }
        return ctx.reply(`🎬 Antivideo is currently *${cur.toUpperCase()}*.\n◦ *Use:* .antivideo del / warn / kick / off`)
      },
    },
    {
      pattern: 'antispam',
      fromMe: false,
      desc: 'antispam del / warn / kick / off — act when a member floods the group (6+ messages in 10 seconds)',
      usage: '.antispam del (delete only) • .antispam warn (delete + warn) • .antispam kick (delete + remove) • .antispam off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        const cur = gs.antispamMode || 'off'
        if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off' || a === 'on') {
          gs.antispamMode = a === 'on' ? 'warn' : a
          ctx.saveSettings()
          const label = { del: 'DELETE only', warn: 'DELETE + WARN', kick: 'DELETE + KICK', off: 'OFF' }[gs.antispamMode]
          return ctx.reply(`🛡️ Antispam mode is now *${label}*`)
        }
        return ctx.reply(`🛡️ Antispam is currently *${cur.toUpperCase()}*.\n◦ *Use:* .antispam del / warn / kick / off`)
      },
    },
    {
      pattern: 'badword',
      fromMe: false,
      desc: 'badword filter — modes del / warn / kick / off, plus your own word list (add / remove / list)',
      usage: '.badword warn • .badword add <word> • .badword remove <word> • .badword list • .badword off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        if (!Array.isArray(gs.badwords)) gs.badwords = []
        const parts = (args || '').trim().split(/\s+/)
        const a = (parts[0] || '').toLowerCase()
        if (a === 'add' && parts[1]) {
          const w = parts.slice(1).join(' ').toLowerCase()
          if (!gs.badwords.includes(w)) gs.badwords.push(w)
          ctx.saveSettings()
          return ctx.reply(`🤬 Added to the bad-words list (${gs.badwords.length} total).`)
        }
        if ((a === 'remove' || a === 'del') && parts[1] && !['del'].includes(a)) {
          const w = parts.slice(1).join(' ').toLowerCase()
          gs.badwords = gs.badwords.filter((x) => x !== w)
          ctx.saveSettings()
          return ctx.reply('🤬 Removed from the bad-words list.')
        }
        if (a === 'list') {
          return ctx.reply(gs.badwords.length ? `🤬 *Bad words (${gs.badwords.length}):*\n${gs.badwords.join(', ')}` : '🤬 The bad-words list is empty. Add with *.badword add <word>*')
        }
        if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off' || a === 'on') {
          gs.badwordMode = a === 'on' ? 'warn' : a
          ctx.saveSettings()
          const label = { del: 'DELETE only', warn: 'DELETE + WARN', kick: 'DELETE + KICK', off: 'OFF' }[gs.badwordMode]
          return ctx.reply(`🤬 Badword mode is now *${label}*`)
        }
        return ctx.reply(`🤬 Badword is currently *${(gs.badwordMode || 'off').toUpperCase()}* with ${gs.badwords.length} word(s).\n◦ *Use:* .badword del / warn / kick / off • .badword add <word> • .badword remove <word> • .badword list`)
      },
    },
    {
      pattern: 'bl',
      fromMe: false,
      desc: 'blacklist a member — their messages are deleted and they are removed (admin). .bl alone shows the list',
      usage: 'Reply or tag: .bl • .bl (alone) = list',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        if (!Array.isArray(gs.blacklist)) gs.blacklist = []
        const targets = ctx.mentionedJids()
        if (!targets.length) {
          if (!gs.blacklist.length) return ctx.reply('🚫 The blacklist is empty.')
          return ctx.reply(`🚫 *Blacklist (${gs.blacklist.length}):*\n${gs.blacklist.map((b, i) => `${i + 1}. @${digits(b)}`).join('\n')}`, { mentions: gs.blacklist })
        }
        const target = targets[0]
        if (await targetIsAdmin(ctx, target)) return ctx.reply('❌ You cannot blacklist an admin.')
        if (!gs.blacklist.includes(target)) gs.blacklist.push(target)
        ctx.saveSettings()
        return ctx.reply(`🚫 @${digits(target)} added to the blacklist — their next message will be deleted and they will be removed.`, { mentions: [target] })
      },
    },
    {
      pattern: 'delbl',
      fromMe: false,
      desc: 'remove a member from the blacklist (admin)',
      usage: 'Reply or tag: .delbl',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        if (!Array.isArray(gs.blacklist)) gs.blacklist = []
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ *Use:* .delbl — reply to or tag the user.')
        const target = targets[0]
        if (!gs.blacklist.includes(target)) return ctx.reply(`ℹ️ @${digits(target)} is not in the blacklist.`, { mentions: [target] })
        gs.blacklist = gs.blacklist.filter((b) => b !== target)
        ctx.saveSettings()
        return ctx.reply(`✅ @${digits(target)} removed from the blacklist.`, { mentions: [target] })
      },
    },
    {
      pattern: 'wl',
      fromMe: false,
      desc: 'whitelist a member — group protections never act on them (admin). .wl alone shows the list, .wl remove @user removes',
      usage: 'Reply or tag: .wl • .wl remove @user • .wl (alone) = list',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        if (!Array.isArray(gs.whitelist)) gs.whitelist = []
        const targets = ctx.mentionedJids()
        const a = ((args || '').trim().split(/\s+/)[0] || '').toLowerCase()
        if (!targets.length) {
          if (!gs.whitelist.length) return ctx.reply('✅ The whitelist is empty.')
          return ctx.reply(`✅ *Whitelist (${gs.whitelist.length}):*\n${gs.whitelist.map((b, i) => `${i + 1}. @${digits(b)}`).join('\n')}`, { mentions: gs.whitelist })
        }
        const target = targets[0]
        if (a === 'remove' || a === 'del') {
          gs.whitelist = gs.whitelist.filter((b) => b !== target)
          ctx.saveSettings()
          return ctx.reply(`✅ @${digits(target)} removed from the whitelist.`, { mentions: [target] })
        }
        if (!gs.whitelist.includes(target)) gs.whitelist.push(target)
        ctx.saveSettings()
        return ctx.reply(`✅ @${digits(target)} whitelisted — group protections will not act on them.`, { mentions: [target] })
      },
    },
    {
      pattern: 'reqs',
      fromMe: false,
      desc: 'list pending join requests of this group (admin)',
      usage: '.reqs — shows who is waiting to join',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        let list = []
        try { list = (await sock.groupRequestParticipantsList(ctx.jid)) || [] } catch {}
        if (!list.length) return ctx.reply('✅ No pending join requests for this group.')
        const lines = list.map((r, i) => `${i + 1}. @${digits(r.jid)}`)
        const mentions = list.map((r) => r.jid)
        return ctx.reply(`📥 *Pending join requests (${list.length}):*\n${lines.join('\n')}\n◦ Approve with *.approve all* or *.approve <number>*`, { mentions })
      },
    },
    {
      pattern: 'welcome',
      fromMe: false,
      desc: 'welcome on/off — new-member welcome message in THIS group only',
      usage: '.welcome on / .welcome off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        if (a === 'on') { gs.welcome = true; ctx.saveSettings(); return ctx.reply('👋 Welcome is now *ON* for this group only.') }
        if (a === 'off') { gs.welcome = false; ctx.saveSettings(); return ctx.reply('👋 Welcome is now *OFF* for this group.') }
        return ctx.reply(`👋 Welcome is currently *${gs.welcome ? 'ON' : 'OFF'}* in this group.\n◦ *Use:* .welcome on / .welcome off`)
      },
    },
    {
      pattern: 'goodbye',
      fromMe: false,
      desc: 'goodbye on/off — leaving-member goodbye message in THIS group only',
      usage: '.goodbye on / .goodbye off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        if (a === 'on') { gs.goodbye = true; ctx.saveSettings(); return ctx.reply('👋 Goodbye is now *ON* for this group only.') }
        if (a === 'off') { gs.goodbye = false; ctx.saveSettings(); return ctx.reply('👋 Goodbye is now *OFF* for this group.') }
        return ctx.reply(`👋 Goodbye is currently *${gs.goodbye ? 'ON' : 'OFF'}* in this group.\n◦ *Use:* .goodbye on / .goodbye off`)
      },
    },
    {
      pattern: 'antigm',
      fromMe: false,
      desc: 'antigm del / warn / kick / off — act on status mentions in this group',
      usage: '.antigm del • .antigm warn • .antigm kick • .antigm off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const a = (args || '').trim().toLowerCase()
        if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off') {
          gs.antigmMode = a
          ctx.saveSettings()
          return ctx.reply(`🚫 AntiGM mode is now *${a.toUpperCase()}*`)
        }
        return ctx.reply(`🚫 AntiGM is currently *${(gs.antigmMode || 'off').toUpperCase()}*.\n◦ *Use:* .antigm del / warn / kick / off`)
      },
    },
    {
      pattern: 'kick',
      fromMe: false,
      desc: 'remove member (admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ Tag or reply to the user to kick.')
        await sock.groupParticipantsUpdate(ctx.jid, targets, 'remove')
        await ctx.reply(`👢 Removed: ${targets.map((t) => '@' + digits(t)).join(', ')}`, { mentions: targets })
      },
    },
    {
      pattern: 'promote',
      fromMe: false,
      desc: 'make member admin',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ Tag or reply to the user to promote.')
        await sock.groupParticipantsUpdate(ctx.jid, targets, 'promote')
        await ctx.reply(`⬆️ Promoted: ${targets.map((t) => '@' + digits(t)).join(', ')}`, { mentions: targets })
      },
    },
    {
      pattern: 'demote',
      fromMe: false,
      desc: 'remove member admin',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ Tag or reply to the user to demote.')
        await sock.groupParticipantsUpdate(ctx.jid, targets, 'demote')
        await ctx.reply(`⬇️ Demoted: ${targets.map((t) => '@' + digits(t)).join(', ')}`, { mentions: targets })
      },
    },
    {
      pattern: 'grouplink',
      aliases: ['link'],
      fromMe: false,
      desc: 'group invite link',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const code = await sock.groupInviteCode(ctx.jid).catch(() => null)
        if (!code) return ctx.reply('❌ Could not get the invite link (I may need admin).')
        await ctx.replyLink(`🔗 *Invite link:*\nhttps://chat.whatsapp.com/${code}`)
      },
    },
    {
      pattern: 'revoke',
      fromMe: false,
      desc: 'reset invite link (admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const code = await sock.groupRevokeInvite(ctx.jid).catch(() => null)
        if (!code) return ctx.reply('❌ Failed to reset the link.')
        await ctx.replyLink(`♻️ *Link reset.*\n🔗 *New link:*\nhttps://chat.whatsapp.com/${code}`)
      },
    },
    {
      pattern: 'mute',
      aliases: ['close', 'lock'],
      fromMe: false,
      desc: 'mute group — only admins can send (admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        let announce = null
        try { announce = (await sock.groupMetadata(ctx.jid))?.announce } catch {}
        if (announce === true) return ctx.reply('🔇 Group is already muted — only admins can send messages.')
        try { await sock.groupSettingUpdate(ctx.jid, 'announcement') } catch { return ctx.reply('❌ Could not mute the group — please try again.') }
        await ctx.reply('🔇 Group muted — only admins can send messages.')
      },
    },
    {
      pattern: 'unmute',
      aliases: ['open'],
      fromMe: false,
      desc: 'unmute group — everyone can send (admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        let announceNow = null
        try { announceNow = (await sock.groupMetadata(ctx.jid))?.announce } catch {}
        if (announceNow === false) return ctx.reply('🔊 Group is already unmuted — everyone can send messages.')
        try { await sock.groupSettingUpdate(ctx.jid, 'not_announcement') } catch { return ctx.reply('❌ Could not unmute the group — please try again.') }
        await ctx.reply('🔊 Group unmuted — everyone can send messages.')
      },
    },
    {
      pattern: 'ginfo',
      aliases: ['groupinfo'],
      fromMe: false,
      desc: 'group details — in a group, or .ginfo <group link>',
      usage: '.ginfo [group link] — inside a group it shows that group; with a chat.whatsapp.com link it shows that group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        // Link mode: works in any chat, including private chats. The
        // link may sit anywhere in the command text or in the quoted
        // message (ctx.findLink searches both, in that order).
        const code = ctx.findLink('group')
        if (code) {
          let info = null
          try {
            info = await sock.groupGetInviteInfo(code)
          } catch {
            info = null
          }
          if (!info) {
            return ctx.reply('❌ Could not read that group. The link may be invalid or expired.')
          }
          const lines = [
            '┌──── *ɢʀᴏᴜᴘ ɪɴꜰᴏ* ────┐',
            `│ 👥 *${info.subject || 'Unknown group'}*`,
            `│ 🆔 ${info.id}`,
          ]
          if (info.size != null) lines.push(`│ 👤 *Members:* ${info.size}`)
          if (info.creation) {
            lines.push(`│ 📅 *Created:* ${new Date(info.creation * 1000).toLocaleString()}`)
          }
          if (info.owner) lines.push(`│ 👑 *Creator:* @${digits(info.owner)}`)
          if (info.desc) lines.push(`│ 📝 ${info.desc.toString().slice(0, 300)}`)
          lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
          const card = lines.join('\n')
          // Owner order 2026-12-02: group DP bhi saath — image with
          // the info card as its caption (text-only fallback).
          let dpBuf = null
          try {
            const dpUrl = await sock.profilePictureUrl(info.id, 'image')
            if (dpUrl) {
              const r = await fetch(dpUrl)
              if (r && r.ok) dpBuf = Buffer.from(await r.arrayBuffer())
            }
          } catch {}
          if (dpBuf && dpBuf.length) {
            await sock.sendMessage(ctx.jid, { image: dpBuf, caption: card, ...(info.owner ? { mentions: [info.owner] } : {}) }, { quoted: msg })
            return
          }
          return ctx.replyLink(card, info.owner ? { mentions: [info.owner] } : {})
        }
        // No link: inside a group → that group; in a private chat → ask for the link.
        if (!ctx.isGroup) {
          return ctx.reply('❌ *Use:* .ginfo <group link> — or run .ginfo inside a group')
        }
        const meta = await ctx.getGroupMeta()
        if (!meta) return ctx.reply('❌ Could not read group info.')
        const created = meta.creation ? new Date(meta.creation * 1000).toLocaleString() : 'unknown'
        const card = `┌──── *ɢʀᴏᴜᴘ ɪɴꜰᴏ* ────┐\n│ 👥 *${meta.subject}*\n│ 🆔 ${meta.id}\n│ 👤 *Members:* ${meta.participants.length}\n│ 📅 *Created:* ${created}\n│ 📝 ${meta.desc ? meta.desc.toString().slice(0, 300) : 'No description'}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        // Owner order 2026-12-02: group DP bhi saath bhejo.
        let dpBuf = null
        try {
          const dpUrl = await sock.profilePictureUrl(meta.id, 'image')
          if (dpUrl) {
            const r = await fetch(dpUrl)
            if (r && r.ok) dpBuf = Buffer.from(await r.arrayBuffer())
          }
        } catch {}
        if (dpBuf && dpBuf.length) {
          await sock.sendMessage(ctx.jid, { image: dpBuf, caption: card }, { quoted: msg })
          return
        }
        await ctx.reply(card)
      },
    },
    {
      pattern: 'cinfo',
      fromMe: false,
      desc: 'channel details. .cinfo <channel link>',
      usage: '.cinfo <channel link> — or just .cinfo inside a channel',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        // Levanter-style .cinfo (owner order 2026-12-11, TEST ONLY):
        // parse the channel invite link (args first, then the quoted
        // message), fetch channel metadata, and show name / JID /
        // subscribers / verification / creation / description.
        // lib/channel-info.js adds the raw-mex fallback for channels
        // where Baileys' newsletterMetadata throws on a binary payload.
        let code = ctx.findLink('channel')
        if (!code) {
          const bare = (args || '').trim()
          if (/^[A-Za-z0-9]{10,}$/.test(bare)) code = bare
        }
        if (!code && !ctx.jid.endsWith('@newsletter')) {
          return ctx.reply('❌ *Use:* .cinfo <channel link>')
        }
        const { fetchChannelMetadata } = require('../lib/channel-info')
        const meta = await fetchChannelMetadata(sock, {
          inviteCode: code || null,
          jid: code ? null : ctx.jid,
        }).catch((e) => {
          console.log('[cinfo] lookup failed', String((e && e.message) || e).slice(0, 200))
          return null
        })
        if (!meta || !meta.id) {
          console.log('[cinfo] no metadata', JSON.stringify({ code: code || null, jid: ctx.jid }))
          return ctx.reply('❌ Could not fetch channel info. Check the link and try again.')
        }
        const lines = ['┌──── *ᴄʜᴀɴɴᴇʟ ɪɴꜰᴏ* ────┐']
        if (meta.name) lines.push(`│ 📢 *Name:* ${meta.name}`)
        lines.push(`│ 🆔 *JID:* ${meta.id}`)
        if (meta.subscribers != null) {
          lines.push(`│ 👥 *Subscribers:* ${meta.subscribers.toLocaleString('en-US')}`)
        }
        if (meta.verification) {
          const verified = String(meta.verification).toUpperCase() === 'VERIFIED'
          lines.push(`│ ${verified ? '✅' : '⚪'} *Verification:* ${meta.verification}`)
        }
        if (meta.creation_time) {
          const created = new Date(meta.creation_time * 1000)
          if (!Number.isNaN(created.getTime())) {
            lines.push(`│ 📅 *Created:* ${created.toLocaleString('en-GB')}`)
          }
        }
        if (meta.description) {
          const desc = String(meta.description).slice(0, 500).replace(/\r/g, '')
          desc.split('\n').forEach((line, i) => {
            lines.push(i === 0 ? `│ 📝 *Description:* ${line}` : `│ ${line}`)
          })
        }
        if (meta.invite) lines.push(`│ 🔗 https://whatsapp.com/channel/${meta.invite}`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        await ctx.replyLink(lines.join('\n'))
      },
    },
    {
      pattern: 'warn',
      fromMe: false,
      desc: 'warn a member — 3 warnings = removed (admin)',
      usage: '.warn — reply to or tag the user to warn',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const targets = ctx.mentionedJids()
        if (!targets.length) return ctx.reply('❌ *Use:* .warn — reply to or tag the user to warn.')
        const target = targets[0]
        if (await targetIsAdmin(ctx, target)) {
          return ctx.reply('❌ You cannot warn an admin.')
        }
        // Owner order 2026-12-02: when the warn is a REPLY to the
        // member's message, delete that message for everyone too.
        try {
          const m0 = msg.message || {}
          const ci = (m0.extendedTextMessage || m0.imageMessage || m0.videoMessage || m0.documentMessage)?.contextInfo
          if (ci?.stanzaId && (await ctx.botIsAdmin())) {
            await sock.sendMessage(ctx.jid, {
              delete: { remoteJid: ctx.jid, fromMe: false, id: ci.stanzaId, participant: ci.participant || target },
            }).catch(() => {})
          }
        } catch {}
        const gs = ctx.groupSettings()
        if (!gs.warns) gs.warns = {}
        const count = (gs.warns[target] || 0) + 1
        if (count >= 3) {
          delete gs.warns[target]
          ctx.saveSettings()
          if (await ctx.botIsAdmin()) {
            await sock.groupParticipantsUpdate(ctx.jid, [target], 'remove').catch(() => null)
            return ctx.reply(
              `🚫 @${digits(target)} reached *3/3* warnings and has been removed.`,
              { mentions: [target] }
            )
          }
          return ctx.reply(
            `🚫 @${digits(target)} reached *3/3* warnings. Make me admin so I can remove them.`,
            { mentions: [target] }
          )
        }
        gs.warns[target] = count
        ctx.saveSettings()
        await ctx.reply(`⚠️ *Warned* @${digits(target)} — ${count}/3`, { mentions: [target] })
      },
    },
    {
      pattern: 'warns',
      fromMe: false,
      desc: 'show warnings — .warns [@user] or the whole group list',
      usage: '.warns [@user] — no argument lists everyone warned in this group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const gs = ctx.groupSettings()
        const warns = gs.warns || {}
        const targets = ctx.mentionedJids()
        if (targets.length) {
          const t = targets[0]
          return ctx.reply(`⚠️ @${digits(t)} has *${warns[t] || 0}/3* warnings in this group.`, {
            mentions: [t],
          })
        }
        const entries = Object.entries(warns).filter(([, n]) => n > 0)
        if (!entries.length) return ctx.reply('✅ No warnings in this group yet.')
        const lines = ['┌──── *ᴡᴀʀɴɪɴɢs* ────┐']
        for (const [u, n] of entries) lines.push(`│ ◦ @${digits(u)} — ${n}/3`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        await ctx.reply(lines.join('\n'), { mentions: entries.map(([u]) => u) })
      },
    },
    {
      pattern: 'del',
      fromMe: false,
      desc: 'delete a message for everyone (reply to it)',
      usage: '.del — reply to the message to delete',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .del — reply to the message to delete.')
        const res = await sock.sendMessage(ctx.jid, { delete: q.key }).catch(() => null)
        if (!res) {
          return ctx.reply(
            "❌ Could not delete that message. For other people's messages I need to be admin."
          )
        }
      },
    },
    {
      pattern: 'setname',
      fromMe: false,
      desc: 'change the group name (admin)',
      usage: '.setname <new name>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const name = (args || '').trim()
        if (!name) return ctx.reply('❌ *Use:* .setname <new name>')
        try {
          await sock.groupUpdateSubject(ctx.jid, name)
        } catch {
          return ctx.reply('❌ Failed to change the group name.')
        }
        await ctx.reply(`✅ Group name changed to *${name}*`)
      },
    },
    {
      pattern: 'setdesc',
      fromMe: false,
      desc: 'change the group description (admin)',
      usage: '.setdesc <new description>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const desc = (args || '').trim()
        if (!desc) return ctx.reply('❌ *Use:* .setdesc <new description>')
        try {
          await sock.groupUpdateDescription(ctx.jid, desc)
        } catch {
          return ctx.reply('❌ Failed to change the group description.')
        }
        await ctx.reply('✅ Group description updated.')
      },
    },
    {
      pattern: 'poll',
      fromMe: false,
      desc: 'create a poll. .poll Question | Option 1 | Option 2',
      usage: '.poll <question> | <option 1> | <option 2> [| more] — 2 to 12 options',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const parts = (args || '')
          .split('|')
          .map((s) => s.trim())
          .filter(Boolean)
        if (parts.length < 3) {
          return ctx.reply('❌ *Use:* .poll <question> | <option 1> | <option 2>')
        }
        const [question, ...options] = parts
        if (options.length > 12) return ctx.reply('❌ A poll can have at most 12 options.')
        // Raw pollCreationMessage via relayMessage (fix 2026-12-02 —
        // the {poll} sugar send ran but no poll appeared on the
        // owner's phone). messageSecret is required for votes.
        try {
          const { randomBytes } = require('crypto')
          let mid
          try { mid = require('@whiskeysockets/baileys').generateMessageIDV2(sock.user.id) } catch {}
          await sock.relayMessage(
            ctx.jid,
            {
              pollCreationMessage: {
                name: question,
                options: options.map((o) => ({ optionName: o })),
                selectableOptionsCount: 1,
                messageSecret: randomBytes(32),
              },
              // Relay visibility fix 2026-12-05: the TOP-LEVEL
              // messageContextInfo secret is what makes relayMessage
              // attach the reporting token (lib/relay-secret.js) — the
              // poll's own messageSecret above serves vote encryption.
              messageContextInfo: { messageSecret: randomBytes(32) },
            },
            mid ? { messageId: mid } : {}
          )
        } catch (e) {
          console.log('[poll] create failed:', (e && e.message) || e)
          return ctx.reply('❌ Poll could not be created. Try again.')
        }
      },
    },
    {
      pattern: 'gpp',
      fromMe: false,
      desc: 'set group picture (reply to an image)',
      usage: '.gpp — reply to an image in the group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const q = ctx.quoted()
        if (!q) return ctx.reply('❌ *Use:* .gpp — reply to an image to set it as the group picture.')
        const qm = ctx.unwrap(q)
        if (getContentType(qm) !== 'imageMessage') {
          return ctx.reply('❌ *Use:* .gpp — reply to an *image* to set it as the group picture.')
        }
        if (!(await needAdmin(ctx, { bot: true }))) return
        const buf = await downloadMediaMessage(q, 'buffer', {}).catch(() => null)
        if (!buf) return ctx.reply('❌ Failed to download that image.')
        // WhatsApp rejects tiny pictures — normalize to a 640×640
        // JPEG first (Baileys' updateProfilePicture accepts any jid,
        // group jids included; verified in the rc13 socket types).
        const img = await sharp(buf)
          .resize(640, 640, { fit: 'cover' })
          .jpeg()
          .toBuffer()
          .catch(() => null)
        if (!img) return ctx.reply('❌ Failed to process that image.')
        try {
          await sock.updateProfilePicture(ctx.jid, img)
        } catch {
          return ctx.reply('❌ WhatsApp rejected that picture. Try a different image.')
        }
        await ctx.reply('✅ *Group picture updated*')
      },
    },
    {
      pattern: 'tagadmin',
      fromMe: false,
      desc: 'mention only the group admins',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const meta = await ctx.getGroupMeta()
        if (!meta) return ctx.reply('❌ Could not read group info.')
        const admins = groupAdmins(meta)
        if (!admins.length) return ctx.reply('❌ No admins found.')
        const mentions = admins.map((p) => p.id)
        const list = admins.map((p) => `│ ◦ @${digits(p.id)}`).join('\n')
        await sock
          .sendMessage(
            ctx.jid,
            { text: `┌──── *ᴀᴅᴍɪɴs* ────┐\n${list}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`, mentions },
            { quoted: msg }
          )
          .catch(() => {})
      },
    },
    {
      pattern: 'listadmin',
      fromMe: false,
      desc: 'list the group admins',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const meta = await ctx.getGroupMeta()
        if (!meta) return ctx.reply('❌ Could not read group info.')
        const admins = groupAdmins(meta)
        if (!admins.length) return ctx.reply('❌ No admins found.')
        const list = admins
          .map((p) => {
            const num = digits(p.phoneNumber || p.id)
            const nm = p.name || p.notify
            return `│ ◦ +${num}${nm ? ` — ${nm}` : ''}`
          })
          .join('\n')
        await ctx.reply(`┌──── *ᴀᴅᴍɪɴs* ────┐\n${list}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      },
    },
    {
      pattern: 'requests',
      fromMe: false,
      desc: 'list pending join requests (admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const list = await sock.groupRequestParticipantsList(ctx.jid).catch(() => null)
        if (!list) return ctx.reply('❌ Could not fetch join requests.')
        if (!list.length) return ctx.reply('✅ No pending join requests')
        const lines = list.map((r, i) => {
          const nm = r.name || r.notify
          return `│ ${i + 1}. +${digits(r.jid)}${nm ? ` (${nm})` : ''}`
        })
        await ctx.reply(
          `┌──── *ᴊᴏɪɴ ʀᴇǫᴜᴇsᴛs* ────┐\n${lines.join('\n')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ *Approve:* .approve 1 / .approve all\n◦ *Reject:* .reject 1 / .reject all`
        )
      },
    },
    {
      pattern: 'setrules',
      fromMe: false,
      desc: 'set the group rules (admin). .setrules <text>',
      usage: '.setrules <rules text>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const text = (args || '').trim()
        if (!text) return ctx.reply('❌ *Use:* .setrules <rules text>')
        const gs = ctx.groupSettings()
        gs.rules = text
        ctx.saveSettings()
        await ctx.reply('✅ *Group rules saved.*\n◦ Anyone can read them with .rules')
      },
    },
    {
      pattern: 'rules',
      fromMe: false,
      desc: 'show the group rules',
      usage: '.rules',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const rules = ctx.groupSettings().rules
        if (!rules) return ctx.reply('📋 No rules set for this group yet')
        await ctx.reply(`┌──── *ɢʀᴏᴜᴘ ʀᴜʟᴇs* ────┐\n${rules}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`)
      },
    },
    {
      pattern: 'gcpp',
      fromMe: false,
      desc: "show the group's profile picture",
      usage: '.gcpp',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const fail = '❌ This group has no profile picture I can fetch.'
        const url = await sock.profilePictureUrl(ctx.jid, 'image').catch(() => null)
        if (!url) return ctx.reply(fail)
        const buf = await fetch(url)
          .then((r) => (r && r.ok ? r.arrayBuffer() : null))
          .then((b) => (b ? Buffer.from(b) : null))
          .catch(() => null)
        if (!buf || !buf.length) return ctx.reply(fail)
        const meta = await ctx.getGroupMeta().catch(() => null)
        await sock.sendMessage(
          ctx.jid,
          { image: buf, caption: `🖼️ ${meta?.subject || 'Group'}` },
          { quoted: msg }
        )
      },
    },
    {
      pattern: 'members',
      fromMe: false,
      desc: 'list group members',
      usage: '.members',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const meta = await ctx.getGroupMeta().catch(() => null)
        if (!meta || !Array.isArray(meta.participants) || !meta.participants.length) {
          return ctx.reply('❌ Could not read the member list.')
        }
        const parts = meta.participants
        const adminCount = parts.filter(isAdminEntry).length
        const lines = [
          '┌──── *ᴍᴇᴍʙᴇʀs* ────┐',
          `│ 👥 *Total:* ${parts.length}`,
          `│ 👑 *Admins:* ${adminCount}`,
          '├───────────────────────┤',
        ]
        // LID-safe labels (same rule as .whois): the phone comes
        // from participantAlt / phoneNumber — a @lid's digits are
        // NOT a number, so a LID-only participant falls back to
        // their name.
        const shown = parts.slice(0, 100)
        for (const p of shown) {
          const phoneJid =
            [p.participantAlt, p.phoneNumber].find(
              (j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net')
            ) || (typeof p.id === 'string' && p.id.endsWith('@s.whatsapp.net') ? p.id : null)
          const label = phoneJid ? `+${digits(phoneJid)}` : p.name || p.notify || 'Unknown'
          lines.push(`◦ ${isAdminEntry(p) ? '👑 ' : ''}${label}`)
        }
        if (parts.length > shown.length) {
          lines.push(`…and ${parts.length - shown.length} more`)
        }
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        await ctx.reply(lines.join('\n'))
      },
    },
    {
      pattern: 'antidelete',
      aliases: ['antidel'],
      fromMe: true,
      desc: 'antidelete self / chat / off — recovered messages go to your own number (self) or the same chat (chat); set private chats and groups separately with pm / gc',
      usage: '.antidelete self / chat / off (both) • .antidelete pm off (private chats only) • .antidelete gc chat (groups only)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const destMap = { self: 'self', dm: 'self', me: 'self', chat: 'chat', here: 'chat', off: 'off', on: 'self' }
        const scopeMap = { pm: 'Pm', p: 'Pm', private: 'Pm', gc: 'Gc', g: 'Gc', group: 'Gc', groups: 'Gc' }
        const toks = (args || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
        const scopeTok = toks.find((t) => scopeMap[t])
        const destTok = toks.find((t) => destMap[t])
        const label = (v) => (v === 'off' ? 'OFF' : v === 'chat' ? 'ON — reports go to the same chat' : 'ON — reports go to your own number')
        const effPm = s.antideletePm || s.antideleteDest || 'self'
        const effGc = s.antideleteGc || s.antideleteDest || 'self'
        if (destTok && scopeTok) {
          s['antidelete' + scopeMap[scopeTok]] = destMap[destTok]
          ctx.saveSettings()
          const which = scopeMap[scopeTok] === 'Pm' ? 'Private chats' : 'Groups'
          return ctx.reply(`🗑️ Anti-delete for *${which}* is now *${label(destMap[destTok])}*.`)
        }
        if (destTok) {
          s.antideleteDest = destMap[destTok]
          s.antideletePm = null
          s.antideleteGc = null
          ctx.saveSettings()
          if (destMap[destTok] === 'off') return ctx.reply('🗑️ Anti-delete is now *OFF* everywhere.')
          const where = destMap[destTok] === 'chat' ? 'the same chat where a message is deleted' : 'your own number (bot DM)'
          return ctx.reply(`🗑️ Anti-delete is now *ON* for private chats and groups — recovered messages will be sent to *${where}*.`)
        }
        const destLabel = (v) => (v === 'off' ? 'Off' : v === 'chat' ? 'Reports in the same chat' : 'Reports to your own number')
        const anyOn = effPm !== 'off' || effGc !== 'off'
        return ctx.reply(
          `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛\n\n` +
          `┌──── *ᴀɴᴛɪ-ᴅᴇʟᴇᴛᴇ* ────┐\n` +
          `│ 🗑️ *Status:* ${anyOn ? 'ON' : 'OFF'}\n` +
          `│ 👤 *Private chats:* ${destLabel(effPm)}\n` +
          `│ 👥 *Groups:* ${destLabel(effGc)}\n` +
          `│\n` +
          `│ *Options — just add one word:*\n` +
          `│ ◦ .antidelete self — reports to your own number\n` +
          `│ ◦ .antidelete chat — reports in the same chat\n` +
          `│ ◦ .antidelete pm off — off for private chats only\n` +
          `│ ◦ .antidelete gc chat — groups report in the group\n` +
          `│ ◦ .antidelete off — off everywhere\n` +
          `└──────────────────────┘\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        )
      },
    },
    {
      pattern: 'antiedit',
      fromMe: true,
      desc: 'antiedit p / g / all / off — edits by other users are reported to your own chat (never your own messages)',
      usage: '.antiedit p (private chats) • .antiedit g (groups) • .antiedit all (both) • .antiedit off',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const map = { p: 'p', chats: 'p', g: 'g', groups: 'g', all: 'all', off: 'off' }
        // Accept "p", "p on", "on p" — the first scope word wins.
        const a = (args || '').trim().toLowerCase().split(/\s+/).find((t) => map[t]) || ''
        if (map[a]) {
          s.antieditScope = map[a]
          ctx.saveSettings()
          const label = { p: 'PRIVATE CHATS', g: 'GROUPS', all: 'PRIVATE CHATS + GROUPS', off: 'OFF' }[map[a]]
          return ctx.reply(`✏️ Anti-edit scope is now *${label}* — edit reports will be sent to your own chat.`)
        }
        const cur = { p: 'P (private chats)', g: 'G (groups)', all: 'ALL', off: 'OFF', chats: 'P (private chats)', groups: 'G (groups)' }[s.antieditScope || 'off'] || 'OFF'
        return ctx.reply(`✏️ Anti-edit is currently *${cur}*.
◦ *Use:* .antiedit p / g / all / off`)
      },
    },
    {
      pattern: 'msgs',
      fromMe: false,
      desc: 'message counts — who talks the most in this group',
      usage: '.msgs',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const counts = ctx.groupSettings().msgCounts || {}
        const entries = Object.entries(counts)
          .filter(([, n]) => n > 0)
          .sort((a, b) => b[1] - a[1])
        if (!entries.length) {
          return ctx.reply('📊 No messages counted in this group yet.')
        }
        const total = entries.reduce((s, [, n]) => s + n, 0)
        const top = entries.slice(0, 15)
        const lines = ['┌──── *ᴍᴇssᴀɢᴇ ᴄᴏᴜɴᴛ* ────┐', `│ 💬 *Total counted:* ${total}`]
        for (const [u, n] of top) lines.push(`│ ◦ @${digits(u)} — ${n} msgs`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        lines.push('◦ Counts start from when this feature went live.')
        await ctx.reply(lines.join('\n'), { mentions: top.map(([u]) => u) })
      },
    },
    {
      pattern: 'inactive',
      fromMe: false,
      desc: 'members who never spoke — .inactive kick removes them (admin)',
      usage: '.inactive — list • .inactive kick — remove them (admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const meta = await ctx.getGroupMeta()
        if (!meta || !Array.isArray(meta.participants)) {
          return ctx.reply('❌ Could not read group info.')
        }
        const counts = ctx.groupSettings().msgCounts || {}
        const spoken = new Set(Object.keys(counts).map(userPart))
        const hasSpoken = (p) =>
          spoken.has(userPart(p.id)) ||
          (p.participantAlt && spoken.has(userPart(p.participantAlt))) ||
          (p.phoneNumber && spoken.has(userPart(p.phoneNumber)))
        const never = meta.participants.filter((p) => !hasSpoken(p))
        if ((args || '').trim().toLowerCase() === 'kick') {
          if (!(await needAdmin(ctx, { bot: true }))) return
          const mine = new Set([userPart(sock.user?.id), userPart(sock.user?.lid)].filter(Boolean))
          const targets = never
            .filter((p) => !isAdminEntry(p) && !mine.has(userPart(p.id)))
            .map((p) => p.id)
          if (!targets.length) return ctx.reply('✅ No inactive members to remove.')
          let removed = 0
          for (let i = 0; i < targets.length; i += 50) {
            const chunk = targets.slice(i, i + 50)
            const ok = await sock
              .groupParticipantsUpdate(ctx.jid, chunk, 'remove')
              .then(() => true)
              .catch(() => false)
            if (ok) removed += chunk.length
          }
          return ctx.reply(`✅ Removed ${removed} inactive members (never spoke).`)
        }
        if (!never.length) return ctx.reply('✅ Everyone in this group has spoken at least once.')
        const shown = never.slice(0, 20)
        const lines = [
          '┌──── *ɪɴᴀᴄᴛɪᴠᴇ* ────┐',
          `│ 💤 *Never spoke:* ${never.length}`,
        ]
        for (const p of shown) {
          const phoneJid =
            [p.participantAlt, p.phoneNumber].find(
              (j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net')
            ) || (typeof p.id === 'string' && p.id.endsWith('@s.whatsapp.net') ? p.id : null)
          const label = phoneJid ? `@${digits(phoneJid)}` : p.name || p.notify || 'Unknown'
          lines.push(`│ ◦ ${label}`)
        }
        if (never.length > shown.length) lines.push(`│ …and ${never.length - shown.length} more`)
        lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
        lines.push(`◦ *Remove them:* ${ctx.prefix}inactive kick`)
        await ctx.reply(lines.join('\n'), {
          mentions: shown
            .map((p) => p.id)
            .filter((j) => typeof j === 'string' && j.endsWith('@s.whatsapp.net')),
        })
      },
    },
    {
      pattern: 'filter',
      fromMe: false,
      desc: 'keyword auto-reply — .filter <word> :: <reply> (admin)',
      usage: '.filter <word> :: <reply text> — set • .filter — list this group\u2019s filters',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const gs = ctx.groupSettings()
        if (!gs.filters) gs.filters = {}
        const raw = (args || '').trim()
        if (!raw) {
          const entries = Object.entries(gs.filters)
          if (!entries.length) {
            return ctx.reply(`🔎 No filters in this group yet.\n◦ *Set one:* ${ctx.prefix}filter <word> :: <reply>`)
          }
          const lines = ['┌──── *ꜰɪʟᴛᴇʀs* ────┐']
          for (const [w, r] of entries) lines.push(`│ ◦ *${w}* → ${String(r).slice(0, 60)}`)
          lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
          return ctx.reply(lines.join('\n'))
        }
        if (!(await needAdmin(ctx))) return
        const idx = raw.indexOf('::')
        if (idx === -1) {
          return ctx.reply(`❌ *Use:* ${ctx.prefix}filter <word> :: <reply text>`)
        }
        const word = raw.slice(0, idx).trim().toLowerCase()
        const replyText = raw.slice(idx + 2).trim()
        if (!word || !replyText) {
          return ctx.reply(`❌ *Use:* ${ctx.prefix}filter <word> :: <reply text>`)
        }
        gs.filters[word] = replyText
        ctx.saveSettings()
        await ctx.reply(`✅ *Filter set*\n◦ *Word:* ${word}\n◦ *Reply:* ${replyText}`)
      },
    },
    {
      pattern: 'stop',
      fromMe: false,
      desc: 'remove a keyword filter (admin). .stop <word>',
      usage: '.stop <word>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const word = (args || '').trim().toLowerCase()
        if (!word) return ctx.reply(`❌ *Use:* ${ctx.prefix}stop <word>`)
        const gs = ctx.groupSettings()
        if (!gs.filters) gs.filters = {}
        if (!(word in gs.filters)) return ctx.reply(`⚠️ No filter for *${word}* in this group.`)
        delete gs.filters[word]
        ctx.saveSettings()
        await ctx.reply(`✅ Filter for *${word}* removed.`)
      },
    },
    {
      pattern: 'gfilter',
      fromMe: true,
      desc: 'global keyword auto-reply for ALL groups (owner) — .gfilter <word> :: <reply>',
      usage: '.gfilter <word> :: <reply text> — set • .gfilter — list global filters',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        if (!s.gfilters) s.gfilters = {}
        const raw = (args || '').trim()
        if (!raw) {
          const entries = Object.entries(s.gfilters)
          if (!entries.length) {
            return ctx.reply(`🌐 No global filters yet.\n◦ *Set one:* ${ctx.prefix}gfilter <word> :: <reply>`)
          }
          const lines = ['┌──── *ɢʟᴏʙᴀʟ ꜰɪʟᴛᴇʀs* ────┐']
          for (const [w, r] of entries) lines.push(`│ ◦ *${w}* → ${String(r).slice(0, 60)}`)
          lines.push('└━━━━━━━━━━━━━━━━━━━━━━━━┘')
          return ctx.reply(lines.join('\n'))
        }
        const idx = raw.indexOf('::')
        if (idx === -1) {
          return ctx.reply(`❌ *Use:* ${ctx.prefix}gfilter <word> :: <reply text>`)
        }
        const word = raw.slice(0, idx).trim().toLowerCase()
        const replyText = raw.slice(idx + 2).trim()
        if (!word || !replyText) {
          return ctx.reply(`❌ *Use:* ${ctx.prefix}gfilter <word> :: <reply text>`)
        }
        s.gfilters[word] = replyText
        ctx.saveSettings()
        await ctx.reply(`✅ *Global filter set* (all groups)\n◦ *Word:* ${word}\n◦ *Reply:* ${replyText}`)
      },
    },
    {
      pattern: 'gstop',
      fromMe: true,
      desc: 'remove a global keyword filter (owner). .gstop <word>',
      usage: '.gstop <word>',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const word = (args || '').trim().toLowerCase()
        if (!word) return ctx.reply(`❌ *Use:* ${ctx.prefix}gstop <word>`)
        const s = ctx.session.settings
        if (!s.gfilters) s.gfilters = {}
        if (!(word in s.gfilters)) return ctx.reply(`⚠️ No global filter for *${word}*.`)
        delete s.gfilters[word]
        ctx.saveSettings()
        await ctx.reply(`✅ Global filter for *${word}* removed.`)
      },
    },
    {
      pattern: 'antiword',
      fromMe: false,
      desc: 'banned words — messages containing them are deleted (admin)',
      usage: '.antiword on/off • .antiword add <word> • .antiword del <word> • .antiword list',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        const gs = ctx.groupSettings()
        if (!Array.isArray(gs.badwords)) gs.badwords = []
        const raw = (args || '').trim()
        const sp = raw.search(/\s/)
        const sub = (sp === -1 ? raw : raw.slice(0, sp)).toLowerCase()
        const rest = sp === -1 ? '' : raw.slice(sp + 1).trim()
        if (sub === 'list' || !sub) {
          const lines = [
            '┌──── *ᴀɴᴛɪᴡᴏʀᴅ* ────┐',
            `│ 🚫 *Status:* ${gs.antiword ? 'ON' : 'OFF'}`,
            `│ ◦ *Words:* ${gs.badwords.length ? gs.badwords.join(', ') : 'none'}`,
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
          ]
          if (!sub) lines.push(`◦ *Use:* ${ctx.prefix}antiword on • add <word> • del <word>`)
          return ctx.reply(lines.join('\n'))
        }
        if (!(await needAdmin(ctx))) return
        if (sub === 'on' || sub === 'off') {
          gs.antiword = sub === 'on'
          ctx.saveSettings()
          return ctx.reply(`🚫 Antiword is now *${gs.antiword ? 'ON' : 'OFF'}*`)
        }
        if (sub === 'add') {
          const word = rest.toLowerCase()
          if (!word) return ctx.reply(`❌ *Use:* ${ctx.prefix}antiword add <word>`)
          if (gs.badwords.includes(word)) return ctx.reply(`⚠️ *${word}* is already banned.`)
          gs.badwords.push(word)
          ctx.saveSettings()
          return ctx.reply(`✅ *${word}* added to the banned words.`)
        }
        if (sub === 'del' || sub === 'remove') {
          const word = rest.toLowerCase()
          if (!word) return ctx.reply(`❌ *Use:* ${ctx.prefix}antiword del <word>`)
          const before = gs.badwords.length
          gs.badwords = gs.badwords.filter((w) => w !== word)
          if (gs.badwords.length === before) return ctx.reply(`⚠️ *${word}* is not in the banned words.`)
          ctx.saveSettings()
          return ctx.reply(`✅ *${word}* removed from the banned words.`)
        }
        return ctx.reply(`❌ *Use:* ${ctx.prefix}antiword on/off • add <word> • del <word> • list`)
      },
    },
    {
      pattern: 'antifake',
      fromMe: false,
      desc: 'join filter — only allowed country codes can join (admin)',
      usage: '.antifake on/off • .antifake set 92,91 — allowed calling codes',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const raw = (args || '').trim().toLowerCase()
        const codesNow =
          Array.isArray(gs.antifakeCodes) && gs.antifakeCodes.length ? gs.antifakeCodes : ['92']
        if (raw === 'on' || raw === 'off') {
          gs.antifake = raw === 'on'
          ctx.saveSettings()
          return ctx.reply(
            `🛡️ Antifake is now *${gs.antifake ? 'ON' : 'OFF'}*\n◦ *Allowed codes:* ${codesNow.join(', ')}`
          )
        }
        if (raw.startsWith('set')) {
          const list = raw
            .slice(3)
            .split(/[,\s]+/)
            .map((c) => c.replace(/\D/g, ''))
            .filter((c) => c.length >= 1 && c.length <= 4)
          if (!list.length) {
            return ctx.reply(`❌ *Use:* ${ctx.prefix}antifake set 92,91`)
          }
          gs.antifakeCodes = [...new Set(list)]
          ctx.saveSettings()
          return ctx.reply(`✅ *Allowed country codes:* ${gs.antifakeCodes.join(', ')}`)
        }
        return ctx.reply(
          `┌──── *ᴀɴᴛɪꜰᴀᴋᴇ* ────┐\n│ 🛡️ *Status:* ${gs.antifake ? 'ON' : 'OFF'}\n│ ◦ *Allowed codes:* ${codesNow.join(', ')}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘\n◦ *Use:* ${ctx.prefix}antifake on/off • ${ctx.prefix}antifake set 92,91`
        )
      },
    },
    {
      pattern: 'add',
      fromMe: false,
      desc: 'add a member by number (admin). .add <number>',
      usage: '.add <number with country code> — e.g. .add 923001234567',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const num = (args || '').replace(/\D/g, '')
        if (num.length < 7 || num.length > 15) {
          return ctx.reply(`❌ *Use:* ${ctx.prefix}add <number with country code>`)
        }
        const target = `${num}@s.whatsapp.net`
        const res = await sock.groupParticipantsUpdate(ctx.jid, [target], 'add').catch(() => null)
        if (!res) return ctx.reply('❌ Could not add that number.')
        const status = String(res[0]?.status || '')
        if (status === '200') return ctx.reply(`✅ *Added* @${num}`, { mentions: [target] })
        if (status === '409') return ctx.reply(`⚠️ @${num} is already in this group.`, { mentions: [target] })
        if (status === '403') {
          return ctx.reply(
            `❌ WhatsApp blocked adding @${num} — their privacy settings do not allow group adds. Send them the invite link instead.`,
            { mentions: [target] }
          )
        }
        if (status === '404') return ctx.reply(`❌ +${num} is not on WhatsApp.`)
        return ctx.reply(`❌ Could not add +${num} (status ${status || 'unknown'}).`)
      },
    },
    {
      // AHMED XMD: .addmeta (owner order 2026-12-18, TEST ONLY) — add
      // Meta AI as a participant of THIS group. Stock Baileys has no
      // aiGroupAddBot; the fork protocol is the same w:g2 'add' IQ
      // groupParticipantsUpdate already sends, with the Meta AI bot
      // participant JID. WhatsApp only allows this on some
      // accounts/countries. A real group test (2026-12-18) proved
      // status 200 adds Meta AI even when fresh metadata does not
      // expose the @bot participant, so 200 is success; blocked
      // statuses still get a clean message (no fake success).
      pattern: 'addmeta',
      fromMe: false,
      desc: 'add Meta AI to this group (admin). .addmeta',
      usage: '.addmeta — use inside a group (bot must be admin)',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx, { bot: true }))) return
        const META_AI_ID = '867051314767696'
        const META_AI_JID = `${META_AI_ID}@bot`
        const hasMetaAI = (meta) =>
          (meta?.participants || []).some((p) =>
            [p?.id, p?.lid, p?.phoneNumber, p?.username].some((value) => {
              const normalized = String(value || '').trim().toLowerCase()
              return (
                normalized.endsWith('@bot') ||
                normalized === META_AI_ID ||
                normalized.startsWith(`${META_AI_ID}@`)
              )
            })
          )
        const freshMeta = async () =>
          (await sock.groupMetadata(ctx.jid).catch(() => null)) ||
          (await ctx.getGroupMeta().catch(() => null))
        const box = (line) =>
          `✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨\n┌──── *ᴀᴅᴅ ᴍᴇᴛᴀ ᴀɪ* ────┐\n│ ${line}\n└──────────────────────┘\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
        const before = await freshMeta()
        if (hasMetaAI(before)) return ctx.reply(box('⚠️ Meta AI is already in this group.'))
        const res = await sock
          .groupParticipantsUpdate(ctx.jid, [META_AI_JID], 'add')
          .catch((e) => {
            console.log('[addmeta] add failed:', e?.message || e)
            return null
          })
        const status = String(res?.[0]?.status || '')
        if (status === '409') return ctx.reply(box('⚠️ Meta AI is already in this group.'))
        if (status === '200') {
          // WhatsApp confirmed the add. Fresh metadata may hide the
          // Meta AI participant (proven in Ahmed's real group test),
          // so do not turn a successful add into an error message.
          if (!hasMetaAI(await freshMeta())) {
            console.log('[addmeta] status 200; Meta AI participant not exposed in metadata', ctx.jid)
          }
          return ctx.reply(box('✅ Meta AI added to this group.'))
        }
        console.log('[addmeta] status', status || 'none', ctx.jid)
        if (status === '403' || status === '404' || status === '401') {
          return ctx.reply(
            box('❌ WhatsApp does not allow Meta AI in this group on this account yet.')
          )
        }
        return ctx.reply(box('❌ Could not add Meta AI right now. Try again in a bit.'))
      },
    },
    {
      pattern: 'amute',
      fromMe: false,
      desc: 'daily auto-mute at a set time (PKT). .amute <HH:MM> / .amute off',
      usage: '.amute 23:00 — mute daily at 11 PM PKT • .amute off — stop',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const raw = (args || '').trim().toLowerCase()
        if (raw === 'off') {
          delete gs.amute
          ctx.saveSettings()
          return ctx.reply('✅ Daily auto-mute is *OFF* for this group.')
        }
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
          gs.amute = raw
          ctx.saveSettings()
          return ctx.reply(`🔇 This group will *mute daily at ${raw} PKT*.`)
        }
        return ctx.reply(
          `🔇 Auto-mute is currently *${gs.amute ? `${gs.amute} PKT` : 'OFF'}*.\n◦ *Use:* ${ctx.prefix}amute <HH:MM> / ${ctx.prefix}amute off`
        )
      },
    },
    {
      pattern: 'aunmute',
      fromMe: false,
      desc: 'daily auto-unmute at a set time (PKT). .aunmute <HH:MM> / .aunmute off',
      usage: '.aunmute 07:00 — unmute daily at 7 AM PKT • .aunmute off — stop',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!(await needGroup(ctx))) return
        if (!(await needAdmin(ctx))) return
        const gs = ctx.groupSettings()
        const raw = (args || '').trim().toLowerCase()
        if (raw === 'off') {
          delete gs.aunmute
          ctx.saveSettings()
          return ctx.reply('✅ Daily auto-unmute is *OFF* for this group.')
        }
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
          gs.aunmute = raw
          ctx.saveSettings()
          return ctx.reply(`🔊 This group will *unmute daily at ${raw} PKT*.`)
        }
        return ctx.reply(
          `🔊 Auto-unmute is currently *${gs.aunmute ? `${gs.aunmute} PKT` : 'OFF'}*.\n◦ *Use:* ${ctx.prefix}aunmute <HH:MM> / ${ctx.prefix}aunmute off`
        )
      },
    },
    decideCommand('approve', 'approve'),
    decideCommand('reject', 'reject'),
    {
      pattern: 'rank',
      fromMe: false,
      desc: 'most active members of this group (message counts)',
      usage: '.rank — use inside a group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.isGroup) return ctx.reply('❌ *Use:* .rank — inside a group.')
        const { getRank } = require('../lib/xmd-features')
        const rank = getRank(ctx.session)
        const counts = (rank.groups && rank.groups[ctx.jid]) || {}
        const top = Object.entries(counts)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 10)
        if (!top.length) {
          return ctx.reply('📊 No messages counted in this group yet — counting runs from now on.')
        }
        const medals = ['🥇', '🥈', '🥉']
        const lines = top.map(([jid, n], i) => `${medals[i] || `${i + 1}.`} @${digits(jid)} — *${n}* messages`)
        await ctx.reply(
          `✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨\n┌──── *ʀᴀɴᴋ* ────┐\n${lines.join('\n')}\n└──────────────┘\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`,
          { mentions: top.map(([jid]) => jid) }
        )
      },
    },
  ],
}
