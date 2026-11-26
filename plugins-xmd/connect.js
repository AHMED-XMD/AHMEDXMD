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
// Safety (ChatGPT-rechecked): private chats only; you can only pair
// your OWN number (the one you are messaging from), unless you are
// the bot owner/sudo; one attempt per minute per sender.
const lastAttempt = new Map()

module.exports = {
  commands: [
    {
      pattern: 'connect',
      aliases: ['pair'],
      fromMe: false,
      desc: 'connect your number to AHMED XMD and get a pairing code',
      usage: '.connect 923001234567',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        if (ctx.isGroup) {
          return ctx.reply('❌ For safety, .connect works in private chat only.')
        }
        const number = String(args || '').replace(/[^0-9]/g, '')
        if (!number || number.length < 10 || number.length > 15) {
          return ctx.reply('❌ Invalid number.\n◦ *Use:* .connect 923001234567')
        }
        const senderDigits = String(ctx.sender || '').replace(/[^0-9]/g, '')
        if (!ctx.isOwner && senderDigits !== number) {
          return ctx.reply('❌ You can only connect your own number — the number you are messaging from.')
        }
        const now = Date.now()
        if (now - (lastAttempt.get(senderDigits) || 0) < 60 * 1000) {
          return ctx.reply('⏳ Please wait a minute before requesting another pairing code.')
        }
        lastAttempt.set(senderDigits, now)

        const pair = global.__xmdPair
        if (typeof pair !== 'function') {
          return ctx.reply('❌ Pairing is not available right now. Please use the pair page instead.')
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
            pair(number, mockRes, 'code'),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 30000)),
          ])
        } catch {}
        if (payload && payload.status === 'new_pairing' && payload.code) {
          const code = payload.code
          const body =
            `┌─── ❖ *𝐏𝐀𝐈𝐑𝐈𝐍𝐆 𝐂𝐎𝐃𝐄* ❖ ───┐\n` +
            `│ 📱 *Number:* ${number}\n` +
            `│\n` +
            `│ Open WhatsApp → Settings →\n` +
            `│ Linked Devices → Link a Device →\n` +
            `│ "Link with phone number instead"\n` +
            `│ and enter the code sent below.\n` +
            `└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          // Owner order 2026-11-27: NO interactive copy button (it did
          // not render on his phone). Arslan-style delivery instead —
          // the info box as a reply, then the code ALONE as its own
          // plain text message, also quoted to the user's command, so
          // it is one long-press to copy.
          await ctx.reply(body)
          await sock.sendMessage(ctx.jid, { text: code }, { quoted: msg })
          return
        }
        if (payload && (payload.status === 'already_connected' || payload.status === 'reconnecting')) {
          return ctx.reply('✅ This number is already connected to AHMED XMD.')
        }
        if (payload && payload.status === 'connection_in_progress') {
          return ctx.reply('⏳ A connection for this number is already in progress. Please wait a moment and check again.')
        }
        return ctx.reply('❌ Could not generate a pairing code right now. Please try again in a minute, or use the pair page.')
      },
    },
  ],
}
