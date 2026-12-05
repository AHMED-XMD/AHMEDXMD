// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/privacy.js
// ============================================================
'use strict'

/*
 * Privacy commands ported from Toxic-MD (test build, 2026-11-29)
 * — the menu's separate PRIVACY section. All are owner-only and
 * all map onto stock Baileys socket methods (verified present in
 * our 7.0.0-rc14: updateCallPrivacy, updateGroupsAddPrivacy,
 * updateLastSeenPrivacy, updateMessagesPrivacy,
 * updateProfilePicturePrivacy, updateStatusPrivacy,
 * fetchPrivacySettings). No external API. Toxic's ButtonV2
 * pickers are replaced with text panels (buttons do not render
 * on this bot).
 *
 * Option words (owner order 2026-11-29): Toxic's raw WhatsApp
 * values (all / contact_blacklist / none / known) are NOT shown
 * to users — Pakistani users get simple words instead:
 * everyone, contacts, blocked, nobody, saved. The old raw
 * values still work when typed (alias), they are just not
 * displayed.
 */

const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
// Compact panel (owner orders 2026-11-29: the boxed panel was
// too big, and the AHMED XMD header line was dropped too — the
// footer already carries the branding).
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  // Panel title style (Ahmed's pick 2026-11-29): small-caps font.
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `*${tt(title)}*\n${lines.join('\n')}\n${FOOTER}`
}
const { cleanLine } = require('../lib/no-error')
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}
// Raw WhatsApp value -> simple word shown to users.
const SIMPLE = {
  all: 'everyone',
  contacts: 'contacts',
  contact_blacklist: 'blocked',
  none: 'nobody',
  known: 'saved',
}
const pretty = (v) => SIMPLE[String(v || '').toLowerCase()] || String(v || '—').replace(/_/g, ' ')

function privacySetter({ pattern, title, label, settingsKey, update, choices }) {
  return {
    pattern,
    fromMe: true,
    desc: `${label} privacy`,
    usage: `.${pattern} — panel • .${pattern} <${choices.map((c) => c.token).join('|')}>`,
    type: 'privacy',
    handler: async (sock, msg, args, ctx) => {
      const a = (args || '').trim().toLowerCase()
      try {
        const hit = choices.find((c) => c.token === a || c.value === a)
        if (a && hit) {
          await sock[update](hit.value)
          return ctx.reply(box(title, [`✅ *${label}:* ${hit.token}`]))
        }
        let current = '—'
        try {
          const s = await sock.fetchPrivacySettings(true)
          current = pretty(s?.[settingsKey])
        } catch {}
        return ctx.reply(
          box(title, [
            `🔐 *${label}:* ${current}`,
            '',
            '*Options:*',
            ...choices.map((c) => `◦ .${pattern} ${c.token}`),
          ])
        )
      } catch (e) {
        return fail(ctx, title, e)
      }
    },
  }
}

const FOUR = [
  { token: 'everyone', value: 'all' },
  { token: 'contacts', value: 'contacts' },
  { token: 'blocked', value: 'contact_blacklist' },
  { token: 'nobody', value: 'none' },
]
const CALL = [
  { token: 'everyone', value: 'all' },
  { token: 'saved', value: 'known' },
  { token: 'nobody', value: 'none' },
]

const commands = [
  privacySetter({
    pattern: 'callprivacy',
    title: '𝐂𝐀𝐋𝐋 𝐏𝐑𝐈𝐕𝐀𝐂𝐘',
    label: 'Who can call me',
    settingsKey: 'calladd',
    update: 'updateCallPrivacy',
    choices: CALL,
  }),
  privacySetter({
    pattern: 'groupadd',
    title: '𝐆𝐑𝐎𝐔𝐏 𝐀𝐃𝐃 𝐏𝐑𝐈𝐕𝐀𝐂𝐘',
    label: 'Who can add me to groups',
    settingsKey: 'groupadd',
    update: 'updateGroupsAddPrivacy',
    choices: FOUR,
  }),
  privacySetter({
    pattern: 'lastseen',
    title: '𝐋𝐀𝐒𝐓 𝐒𝐄𝐄𝐍 𝐏𝐑𝐈𝐕𝐀𝐂𝐘',
    label: 'Who can see my last seen',
    settingsKey: 'last',
    update: 'updateLastSeenPrivacy',
    choices: FOUR,
  }),
  privacySetter({
    pattern: 'messageprivacy',
    title: '𝐌𝐄𝐒𝐒𝐀𝐆𝐄 𝐏𝐑𝐈𝐕𝐀𝐂𝐘',
    label: 'Who can message me',
    settingsKey: 'messages',
    update: 'updateMessagesPrivacy',
    choices: FOUR,
  }),
  privacySetter({
    pattern: 'mypp',
    title: '𝐏𝐑𝐎𝐅𝐈𝐋𝐄 𝐏𝐇𝐎𝐓𝐎 𝐏𝐑𝐈𝐕𝐀𝐂𝐘',
    label: 'Who can see my profile photo',
    settingsKey: 'profile',
    update: 'updateProfilePicturePrivacy',
    choices: FOUR,
  }),
  privacySetter({
    pattern: 'mystatus',
    title: '𝐒𝐓𝐀𝐓𝐔𝐒 𝐏𝐑𝐈𝐕𝐀𝐂𝐘',
    label: 'Who can see my status',
    settingsKey: 'status',
    update: 'updateStatusPrivacy',
    choices: FOUR,
  }),
  {
    pattern: 'privacysettings',
    fromMe: true,
    desc: 'view all your WhatsApp privacy settings at once',
    usage: '.privacysettings',
    type: 'privacy',
    handler: async (sock, msg, args, ctx) => {
      try {
        const s = await sock.fetchPrivacySettings(true)
        const lines = [
          `📖 *Read receipts:* ${pretty(s?.readreceipts)}`,
          `🖼️ *Profile photo:* ${pretty(s?.profile)}`,
          `👀 *Status:* ${pretty(s?.status)}`,
          `🟢 *Online:* ${pretty(s?.online)}`,
          `🕐 *Last seen:* ${pretty(s?.last)}`,
          `👥 *Group adds:* ${pretty(s?.groupadd)}`,
          `📞 *Calls:* ${pretty(s?.calladd)}`,
          '',
          '◦ Change one with .callprivacy, .groupadd, .lastseen, .messageprivacy, .mypp or .mystatus',
        ]
        const text = box('𝐏𝐑𝐈𝐕𝐀𝐂𝐘 𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒', lines)
        try {
          const me = `${String(sock.user?.id || '').split('@')[0].split(':')[0]}@s.whatsapp.net`
          const url = await sock.profilePictureUrl(me, 'image')
          const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
          if (res.ok) {
            const img = Buffer.from(await res.arrayBuffer())
            return await ctx.send({ image: img, caption: text })
          }
        } catch {}
        return ctx.reply(text)
      } catch (e) {
        return fail(ctx, '𝐏𝐑𝐈𝐕𝐀𝐂𝐘 𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒', e)
      }
    },
  },
]

module.exports = { commands }
