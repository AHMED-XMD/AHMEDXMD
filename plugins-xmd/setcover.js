// ============================================================
// AHMED XMD — plugins-xmd/setcover.js
// ============================================================
'use strict'

/*
 * .setcover — owner order 2026-12-04. Sets the bot number's
 * WhatsApp profile COVER photo (the banner behind the DP) via
 * Baileys' updateCoverPhoto. The cover lives on the WhatsApp
 * account itself (like the DP), so it survives bot restarts.
 *
 * Use: send a photo with caption .setcover, or reply to a photo
 * with .setcover. Owner only.
 */

const { downloadMediaMessage } = require('@whiskeysockets/baileys')

const FOOTER = '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
function box(title, lines) {
  return `┌─── ❖ *${title}* ❖ ───┐\n${lines.map((l) => `│ ${l}`).join('\n')}\n└──────────────────────┘\n${FOOTER}`
}

module.exports = {
  commands: [
    {
      pattern: 'setcover',
      desc: 'set the bot profile cover photo (reply to a photo)',
      usage: '.setcover — reply to a photo, or send a photo with this caption',
      type: 'profile',
      fromMe: true,
      handler: async (sock, msg, args, ctx) => {
        let target = null
        const own = msg.message || {}
        if (own.imageMessage) target = msg
        if (!target && typeof ctx.quoted === 'function') {
          const q = ctx.quoted()
          if (q && q.message && q.message.imageMessage) target = q
        }
        if (!target) {
          return ctx.reply('Reply to a photo with .setcover, or send a photo with .setcover as the caption.')
        }
        try {
          const img = await downloadMediaMessage(target, 'buffer', {})
          if (!img || !img.length) throw new Error('could not download that photo')
          if (typeof sock.updateCoverPhoto !== 'function') throw new Error('cover photo is not supported on this build')
          await sock.updateCoverPhoto(img)
          return ctx.reply('✅ *Cover photo set* on the bot profile.')
        } catch (e) {
          console.error('[setcover] failed:', e && e.message)
          return ctx.reply('❌ Cover photo could not be set on this number.')
        }
      },
    },
  ],
}
