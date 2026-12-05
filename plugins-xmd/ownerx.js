'use strict'

/*
 * AHMED XMD — extended owner commands plugin (batch: ownerx).
 * All commands are fromMe (owner only). The payment commands mirror
 * the settled .paay construction from Ahmed's Levanter plugin
 * exactly: generateWAMessageFromContent + proto.Message.fromObject +
 * relayMessage, requestFrom = the bot's own device-stripped JID, EUR
 * so WhatsApp renders € (owner order 2026-11-27; was USD/$), and NO `background` field (it hides the
 * amount on this fork). .alwaysonline's presence interval engine
 * lives in lib/handler.js (startAlwaysOnline/stopAlwaysOnline).
 */

const {
  generateWAMessageFromContent,
  proto,
  generateMessageID,
} = require('@whiskeysockets/baileys')
const { startAlwaysOnline, stopAlwaysOnline } = require('../lib/xmd-shim')
const { withMessageSecret } = require('../lib/relay-secret')

const digits = (jid) => (jid || '').split('@')[0].split(':')[0]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * .pay/.payall argument parsing (paay semantics):
 *   <message>            → amount 0, note = message
 *   500                  → amount 500 (as a reply, the note is the replied text)
 *   500 <message>        → amount 500, note = message
 *   (nothing, as reply)  → note = the replied text
 */
function parsePay(args, quotedText) {
  let raw = (args || '').trim()
  if (!raw && quotedText) raw = quotedText.trim()
  let amount = 0
  let note = raw
  const words = raw.split(/\s+/).filter(Boolean)
  if (words.length && /^\d+(\.\d+)?$/.test(words[0])) {
    amount = Number(words[0])
    words.shift()
    note = words.join(' ').trim()
    if (!note && quotedText) note = quotedText.trim()
  }
  return { amount, note }
}

/** Send ONE payment request (paay construction — see the header). */
async function sendPayRequest(sock, jid, { amount, note }, participants) {
  // requestFrom na ho to WhatsApp "Unknown" dikhata hai — the bot's
  // own number is the requester, so its profile name shows.
  const requestFrom = (sock.user?.id || '').replace(/:\d+/, '')
  const hasMentions = Array.isArray(participants) && participants.length > 0
  const waMsg = generateWAMessageFromContent(
    jid,
    proto.Message.fromObject({
      requestPaymentMessage: {
        currencyCodeIso4217: 'USD',
        amount1000: String(amount * 1000),
        requestFrom,
        noteMessage: {
          extendedTextMessage: {
            text: note,
            ...(hasMentions ? { contextInfo: { mentionedJid: participants } } : {}),
          },
        },
        expiryTimestamp: '0',
        amount: {
          value: String(amount),
          offset: 1000,
          currencyCode: 'USD',
        },
      },
    }),
    { userJid: requestFrom, messageId: generateMessageID() }
  )
  withMessageSecret(waMsg.message) // relay visibility fix 2026-12-05 (lib/relay-secret.js)
  await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id })
}

function blockCommand(pattern, action) {
  const isBlock = action === 'block'
  return {
    pattern,
    fromMe: true,
    desc: `${action} a user on WhatsApp (owner)`,
    usage: `.${pattern} — tag the user, reply to their message, or use it in their DM`,
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      // Target: @mention → quoted message's sender (ctx.mentionedJids
      // appends the quoted sender after real mentions) → DM partner.
      let target = ctx.mentionedJids()[0] || null
      if (!target && !ctx.isGroup) target = ctx.jid
      if (!target) return ctx.reply(`❌ *Use:* .${pattern} — tag or reply to the user.`)
      if (digits(target) === digits(ctx.session.number)) {
        return ctx.reply(`❌ You cannot ${action} yourself.`)
      }
      const ok = await sock
        .updateBlockStatus(target, action)
        .then(() => true)
        .catch(() => false)
      if (!ok) return ctx.reply(`❌ Could not ${action} that user.`)
      await ctx.reply(isBlock ? `🚫 *Blocked* @${digits(target)}` : `✅ *Unblocked* @${digits(target)}`, {
        mentions: [target],
      })
    },
  }
}

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { parsePay, sendPayRequest },
  commands: [
    {
      pattern: 'alwaysonline',
      aliases: ['online'],
      fromMe: true,
      desc: 'always-online on/off — keep showing online on WhatsApp (owner)',
      usage: '.alwaysonline on / .alwaysonline off',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const s = ctx.session.settings
        const a = (args || '').trim().toLowerCase()
        if (a === 'on') {
          s.alwaysOnline = true
          ctx.saveSettings()
          startAlwaysOnline(ctx.session)
          return ctx.reply('🟢 Always-online is now *ON* — this bot will keep showing online.')
        }
        if (a === 'off') {
          s.alwaysOnline = false
          ctx.saveSettings()
          stopAlwaysOnline(ctx.session)
          await sock.sendPresenceUpdate('unavailable').catch(() => {})
          return ctx.reply('⚪ Always-online is now *OFF*.')
        }
        return ctx.reply(
          `🟢 Always-online is currently *${s.alwaysOnline ? 'ON' : 'OFF'}*.\n◦ *Use:* .alwaysonline on / .alwaysonline off`
        )
      },
    },
    {
      pattern: 'pay',
      fromMe: true,
      desc: 'send a payment request in this chat (owner). .pay 500 <message>',
      usage: '.pay [amount] [message] — or reply to a message with .pay [amount]',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const { amount, note } = parsePay(args, ctx.quotedText)
        if (!note && !amount) return ctx.reply('❌ *Use:* .pay 500 <message>')
        let participants = []
        if (ctx.isGroup) {
          const meta = await ctx.getGroupMeta()
          participants = (meta?.participants || []).map((p) => p.id)
        }
        const ok = await sendPayRequest(sock, ctx.jid, { amount, note }, participants)
          .then(() => true)
          .catch(() => false)
        if (!ok) return ctx.reply('❌ Could not send the payment request.')
      },
    },
    {
      pattern: 'payall',
      fromMe: true,
      desc: 'send a payment request to ALL joined groups (owner). .payall 500 <message>',
      usage: '.payall [amount] [message] — or reply to a message with .payall [amount]',
      type: 'owner',
      handler: async (sock, msg, args, ctx) => {
        const { amount, note } = parsePay(args, ctx.quotedText)
        if (!note && !amount) return ctx.reply('❌ *Use:* .payall 500 <message>')
        const groups = await sock.groupFetchAllParticipating().catch(() => null)
        if (!groups) return ctx.reply('❌ Could not fetch the group list.')
        const list = Object.values(groups).filter((g) => g?.id)
        if (!list.length) return ctx.reply('✅ This bot is not in any group.')
        let sent = 0
        const failed = []
        for (const g of list) {
          const participants = (g.participants || []).map((p) => p.id)
          try {
            await sendPayRequest(sock, g.id, { amount, note }, participants)
            sent++
          } catch (e) {
            failed.push(g.subject || g.id)
            console.log('[payall]', JSON.stringify({ feature: 'payall', group: g.id, fired: false, reason: (e && e.message) || String(e || 'unknown') }))
          }
          await sleep(600)
        }
        let report = `✅ Payment request sent to ${sent}/${list.length} groups`
        if (failed.length) {
          report += `\n❌ *Failed (${failed.length}):* ${failed.slice(0, 10).join(', ')}${failed.length > 10 ? ' …' : ''}`
        }
        await ctx.reply(report)
      },
    },
    blockCommand('block', 'block'),
    blockCommand('unblock', 'unblock'),
  ],
}
