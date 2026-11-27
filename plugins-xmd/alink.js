'use strict'

/*
 * AHMED XMD — link family plugin (.alink / .autojoin / .link).
 * Owner order + ChatGPT recheck 2026-11-27.
 *
 * .alink — the old Levanter target-group plugin: the owner registers
 * one of their groups; every group invite link the bot then sees in
 * any GROUP is forwarded into that target as a native invite card
 * (group DP + AHMED XMD header line, never plain text). The engine
 * lives in lib/xmd-features.js; this file is only the control panel.
 * .autojoin — the old Levanter autojoin plugin: the bot joins open
 * groups from seen invite links and files a join REQUEST for
 * approval groups. Engine also in lib/xmd-features.js.
 * .link — post THIS group's own invite card (DP + header) right here.
 */

const groupx = require('./groupx')
const { buildGroupCard, relayCard } = groupx._internals || {}

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]
const userPart = (jid) => (jid || '').split('@')[0].split(':')[0]
const HEADER = '✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨'
const FOOTER = '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'

const CODE_RE = /chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,})/

function extractCode(text) {
  const m = String(text || '').match(CODE_RE)
  if (m) return m[1]
  const bare = String(text || '').trim()
  return /^[0-9A-Za-z]{20,}$/.test(bare) ? bare : null
}

function box(title, lines) {
  return `${HEADER}\n┌─── ❖ *${title}* ❖ ───┐\n${lines.join('\n')}\n└──────────────┘\n${FOOTER}`
}

/** Bot's own identities (PN + LID user parts) for membership checks. */
function botParts(sock) {
  const parts = new Set()
  for (const id of [sock?.user?.id, sock?.user?.lid]) {
    if (id) parts.add(userPart(id))
  }
  return parts
}

function alinkPanel(ctx) {
  const cfg = ctx.session.settings.alink || {}
  const lines = [
    `*Status:* ${cfg.enabled ? 'ON' : 'OFF'}`,
    `*Target:* ${cfg.targetJid ? cfg.targetName || cfg.targetJid : 'not registered'}`,
    '',
    `◦ *${ctx.prefix}alink <group link>* — register your group`,
    `◦ *${ctx.prefix}alink on / off* — start or stop forwarding`,
    `◦ *${ctx.prefix}alink remove* — forget the group`,
    '◦ Links the bot sees in other groups are posted into your group as a card with its DP.',
  ]
  return box('𝐀𝐋𝐈𝐍𝐊', lines)
}

module.exports = {
  commands: [
    {
      pattern: 'alink',
      fromMe: true,
      desc: 'forward group links into your registered group as DP cards (owner)',
      usage: '.alink <group link> — register • .alink on/off • reply to a link with .alink',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        if (!s.alink) s.alink = { enabled: false, targetJid: null, targetName: null }
        const cfg = s.alink
        const a = (args || '').trim()
        const low = a.toLowerCase()

        if (low === 'on') {
          if (!cfg.targetJid) {
            return ctx.reply(
              '⚠️ *No group registered yet.*\n◦ First add me to your group, then send *.alink <that group\'s invite link>* here — or reply to a message containing the link with *.alink*.'
            )
          }
          cfg.enabled = true
          ctx.saveSettings()
          return ctx.reply(`✅ *.alink ON* — links will be forwarded to *${cfg.targetName || 'your group'}*.`)
        }
        if (low === 'off') {
          cfg.enabled = false
          ctx.saveSettings()
          return ctx.reply('⚪ *.alink OFF* — forwarding stopped. Your group stays registered.')
        }
        if (low === 'remove') {
          s.alink = { enabled: false, targetJid: null, targetName: null }
          ctx.saveSettings()
          return ctx.reply('🗑️ *.alink cleared* — no target group is registered now.')
        }

        const code = extractCode(a) || extractCode(ctx.quotedText)
        if (!code) return ctx.reply(alinkPanel(ctx))

        // Registration: resolve the invite WITHOUT joining, then
        // verify openness + the bot's membership + posting rights.
        let info = null
        try { info = await sock.groupGetInviteInfo(code) } catch (e) { info = null }
        if (!info?.id) return ctx.reply('❌ That invite link is invalid, expired or revoked. Send a fresh link.')
        if (info.joinApprovalMode) {
          return ctx.reply('❌ That group is in *approval mode*. .alink needs an open group — turn off "Approve new members" in that group, then try again.')
        }
        let meta = null
        try { meta = await sock.groupMetadata(info.id) } catch (e) { meta = null }
        if (!meta) return ctx.reply('❌ I could not read that group. Am I added in it? Add me to the group first, then register.')
        const mine = botParts(sock)
        const myEntry = (meta.participants || []).find((p) => mine.has(userPart(p.id)))
        if (!myEntry) {
          return ctx.reply('⚠️ *I am not in that group yet.*\n◦ Add me to the group first, then send *.alink* with its link again.')
        }
        if (meta.announce && !myEntry.admin) {
          return ctx.reply('❌ That group allows *only admins* to post, and I am not an admin there. Make me an admin or open posting, then register again.')
        }
        cfg.targetJid = info.id
        cfg.targetName = info.subject || meta.subject || 'WhatsApp Group'
        cfg.enabled = true
        ctx.saveSettings()
        return ctx.reply(
          box('𝐀𝐋𝐈𝐍𝐊', [
            '*Status:* ON',
            `*Target:* ${cfg.targetName}`,
            '',
            '◦ Group links I see in other groups will now be posted here as cards with their DP.',
            `◦ Stop anytime with *${ctx.prefix}alink off*.`,
          ])
        )
      },
    },
    {
      pattern: 'autojoin',
      fromMe: true,
      desc: 'auto-join groups from invite links the bot sees (owner)',
      usage: '.autojoin on / .autojoin off',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const a = (args || '').trim().toLowerCase()
        if (a === 'on') {
          s.autojoin = true
          ctx.saveSettings()
          return ctx.reply('✅ *.autojoin ON* — I will join groups from invite links I see. Approval groups will get a join request.')
        }
        if (a === 'off') {
          s.autojoin = false
          ctx.saveSettings()
          return ctx.reply('⚪ *.autojoin OFF*')
        }
        return ctx.reply(
          box('𝐀𝐔𝐓𝐎𝐉𝐎𝐈𝐍', [
            `*Status:* ${s.autojoin ? 'ON' : 'OFF'}`,
            '',
            `◦ *${ctx.prefix}autojoin on / off* — toggle`,
            '◦ Open groups are joined directly; approval groups get a join request.',
          ])
        )
      },
    },
    {
      pattern: 'link',
      fromMe: false,
      desc: "post this group's invite card (DP + AHMED XMD header)",
      usage: '.link — use inside a group',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        if (!ctx.isGroup) return ctx.reply('❌ *Use:* .link — inside a group.')
        let code = null
        try { code = await sock.groupInviteCode(ctx.jid) } catch (e) { code = null }
        if (!code) return ctx.reply('❌ I could not get this group\'s invite link.')
        const card = await buildGroupCard(sock, code).catch(() => null)
        if (!card) return ctx.reply('❌ I could not build this group\'s card right now.')
        await ctx.reply(HEADER)
        await relayCard(sock, ctx.jid, card)
      },
    },
  ],
}
