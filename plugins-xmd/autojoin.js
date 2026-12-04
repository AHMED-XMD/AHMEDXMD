// ============================================================
// AHMED XMD — plugins-xmd/autojoin.js
// ============================================================
'use strict'

/*
 * .autojoin — restored 2026-12-03 on the owner's order. The command
 * originally lived in plugins-xmd/alink.js and was deleted with it
 * when .alink was removed (2026-12-02); the engine
 * (autojoinTry in lib/xmd-features.js) and the setting survived.
 * It now lives in its OWN file so it can never be collateral again.
 *
 * Behaviour: when ON, the bot joins open groups from invite links
 * it sees in chats and files a join REQUEST for approval groups
 * (max 1 attempt / 1 min, 20/day, a group is never re-tried inside
 * 7 days — engine rules in lib/xmd-features.js).
 */

const HEADER = '✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨'
const FOOTER = '> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'

function box(title, lines) {
  return `${HEADER}\n┌─── ❖ *${title}* ❖ ───┐\n${lines.join('\n')}\n└──────────────┘\n${FOOTER}`
}

module.exports = {
  commands: [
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
  ],
}
