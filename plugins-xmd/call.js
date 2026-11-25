'use strict'

/*
 * AHMED XMD — .call on/off (owner order 2026-11-26).
 * Flips THIS session's per-user ANTI_CALL setting (lib/userConfig).
 * When on, the call handler in main.js rejects every incoming call
 * SILENTLY — the caller never gets a message.
 */

const { getUserConfig, updateUserSetting } = require('../lib/userConfig')

module.exports = {
  commands: [
    {
      pattern: 'call',
      fromMe: true,
      desc: 'anti-call on/off — on ho to har call khamoshi say cut (owner)',
      usage: '.call on / .call off',
      type: 'tools',
      handler: async (sock, msg, args, ctx) => {
        const number = ctx.session && ctx.session.number
        if (!number) return ctx.reply('❌ Session number not found.')
        const a = (typeof args === 'string' ? args : '').trim().toLowerCase()
        if (a === 'on') {
          await updateUserSetting(number, 'ANTI_CALL', 'true')
          return ctx.reply('📵 *Anti-Call ON* — every call will now be cut silently, with no message to the caller.')
        }
        if (a === 'off') {
          await updateUserSetting(number, 'ANTI_CALL', 'false')
          return ctx.reply('📞 *Anti-Call OFF* — calls will come through normally.')
        }
        const cfg = await getUserConfig(number).catch(() => null)
        const on = !!(cfg && cfg.ANTI_CALL === 'true')
        return ctx.reply(`📵 Anti-Call is currently *${on ? 'ON' : 'OFF'}*.\n\n*Use:* .call on / .call off`)
      },
    },
  ],
}
