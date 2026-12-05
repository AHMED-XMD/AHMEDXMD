// ============================================================
// AHMED XMD — plugins-xmd/stickerreact.js
// ============================================================
'use strict'

/*
 * .stickerreact — owner order 2026-12-04. WhatsApp's own app can
 * react to a message with a sticker; the bot protocol reaction
 * itself only carries an emoji, so — the way other bots do it —
 * the bot sends your sticker as a reply attached to that
 * message, which reads exactly like a sticker reaction.
 *
 * Flow: send any sticker in the chat, then reply to the message
 * you want to react to with .stickerreact — the bot re-sends
 * your sticker quoted on that message.
 */

const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const features = require('../lib/xmd-features')

module.exports = {
  commands: [
    {
      pattern: 'stickerreact',
      alias: ['sr'],
      desc: 'react to a message with your last sticker (reply to the message)',
      usage: 'send a sticker, then reply to a message with .stickerreact',
      type: 'fun',
      handler: async (sock, msg, args, ctx) => {
        const chatJid = msg.key.remoteJid
        const target = typeof ctx.quoted === "function" ? ctx.quoted() : null
        if (!target) {
          return ctx.reply('Reply to the message you want to react to, then use .stickerreact')
        }
        const sender = msg.key.participant || msg.key.remoteJid
        const stickerMsg = features.getLastSticker(chatJid, sender)
        if (!stickerMsg) {
          return ctx.reply('Send a sticker in this chat first, then reply to a message with .stickerreact')
        }
        try {
          const buffer = await downloadMediaMessage(stickerMsg, 'buffer', {})
          if (!buffer || !buffer.length) throw new Error('empty sticker')
          await sock.sendMessage(chatJid, { sticker: buffer }, { quoted: target })
        } catch (e) {
          return ctx.reply('That sticker could not be fetched. Send it again, then retry .stickerreact')
        }
      },
    },
  ],
}
