// ============================================================
// AHMED XMD — plugins-xmd/connect.js
// ============================================================
'use strict'
// .connect — pair a WhatsApp number from inside a chat (owner batch
// 2026-11-26, replaces the old .pair which called a dead external
// API). Uses the bot's own in-process pairing engine (the same one
// the pair page uses), so the code is generated locally and the new
// session is hosted by this bot.
//
// Safety: you can only pair your OWN number (the one you are
// messaging from), unless you are the bot owner/sudo; one attempt
// per minute per sender. Owner order 2026-11-27: works in groups
// AND private chats.
//
// .pair (owner order 2026-12-16, TEST): premium HTML pair/login
// card inside the WhatsApp chat (lib/html-card.js pairCardHtml).
// HONEST LIMIT: the in-chat HTML card is offline — its input and
// buttons work locally, but fetch/XHR/WebSocket are blocked and
// nothing can be sent back to the bot (Zaileys htmlApp docs,
// measured on WhatsApp Android). So there is no fake form submit:
// .pair generates the REAL code server-side first, then embeds it
// in the card; the card button only reveals it. The plain code
// still follows as its own message for long-press copy, and if the
// card send fails the old text box is the fallback. .pair with no
// number pairs the sender's own number; .pair <number> follows the
// same own-number/owner safety as .connect.
const lastAttempt = new Map()

async function requestPairCode(sock, msg, args, ctx, { useSenderIfEmpty }) {
  const senderDigits = String(ctx.sender || '').replace(/[^0-9]/g, '')
  let number = String(args || '').replace(/[^0-9]/g, '')
  if (!number && useSenderIfEmpty) number = senderDigits
  if (!number || number.length < 10 || number.length > 15) {
    await ctx.reply(
      useSenderIfEmpty
        ? '❌ Invalid number.\n◦ *Use:* .pair 923001234567'
        : '❌ Invalid number.\n◦ *Use:* .connect 923001234567'
    )
    return null
  }
  if (!ctx.isOwner && senderDigits !== number) {
    await ctx.reply('❌ You can only connect your own number — the number you are messaging from.')
    return null
  }
  const now = Date.now()
  if (now - (lastAttempt.get(senderDigits) || 0) < 60 * 1000) {
    await ctx.reply('⏳ Please wait a minute before requesting another pairing code.')
    return null
  }
  lastAttempt.set(senderDigits, now)

  const pair = global.__xmdPair
  if (typeof pair !== 'function') {
    await ctx.reply('❌ Pairing is not available right now. Please use the pair page instead.')
    return null
  }
  let payload = null
  const mockRes = {
    headersSent: false,
    send(p) { payload = p; this.headersSent = true },
    json(p) { payload = p; this.headersSent = true },
    status() { return this },
    setHeader() {},
  }
  try {
    await Promise.race([
      pair(number, mockRes, 'code', { explicitRepair: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 30000)),
    ])
  } catch {}
  if (payload && payload.status === 'new_pairing' && payload.code) {
    return { number, code: payload.code }
  }
  if (payload && (payload.status === 'already_connected' || payload.status === 'reconnecting')) {
    await ctx.reply('✅ This number is already connected to AHMED XMD.')
    return null
  }
  if (payload && payload.status === 'connection_in_progress') {
    await ctx.reply('⏳ A connection for this number is already in progress. Please wait a moment and check again.')
    return null
  }
  await ctx.reply('❌ Could not generate a pairing code right now. Please try again in a minute, or use the pair page.')
  return null
}

function pairInfoBox(number) {
  return (
    `┌──── *ᴘᴀɪʀɪɴɢ ᴄᴏᴅᴇ* ────┐\n` +
    `│ 📱 *Number:* ${number}\n` +
    `│\n` +
    `│ Open WhatsApp → Settings →\n` +
    `│ Linked Devices → Link a Device →\n` +
    `│ "Link with phone number instead"\n` +
    `│ and enter the code sent below.\n` +
    `└━━━━━━━━━━━━━━━━━━━━━━━━┘`
  )
}

module.exports = {
  commands: [
    {
      pattern: 'connect',
      fromMe: false,
      desc: 'connect your number to AHMED XMD and get a pairing code',
      usage: '.connect 923001234567',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const got = await requestPairCode(sock, msg, args, ctx, { useSenderIfEmpty: false })
        if (!got) return
        // Owner order 2026-11-27: NO interactive copy button (it did
        // not render on his phone). Use separate messages instead —
        // the info box as a reply, then the code ALONE as its own
        // plain text message, also quoted to the user's command, so
        // it is one long-press to copy.
        await ctx.reply(pairInfoBox(got.number))
        await sock.sendMessage(ctx.jid, { text: got.code }, { quoted: msg })
      },
    },
    {
      pattern: 'pair',
      aliases: ['paircode', 'getpair'],
      fromMe: false,
      desc: 'pair your number from the premium HTML pair card',
      usage: '.pair',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const got = await requestPairCode(sock, msg, args, ctx, { useSenderIfEmpty: true })
        if (!got) return
        let cardSent = false
        try {
          const hc = require('../lib/html-card')
          await hc.sendHtmlCard(sock, ctx.jid, {
            title: '🔐 AHMED XMD — Pair Login',
            html: hc.pairCardHtml(got),
            quoted: msg,
          })
          cardSent = true
        } catch (e) {}
        if (!cardSent) await ctx.reply(pairInfoBox(got.number))
        // Plain code alone right after the card: long-press copy
        // always works, even where the HTML card does not render
        // (iPhone / WhatsApp Web).
        await sock.sendMessage(ctx.jid, { text: got.code }, { quoted: msg })
      },
    },
  ],
}
