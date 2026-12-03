// ============================================================
// AHMED XMD — plugins-xmd/theme.js
// ============================================================
'use strict'

/*
 * Chat themes: .settheme / .setwallpaper — released live on the
 * owner's order 2026-12-03 (only these two commands; .adminlock /
 * .kill / .antitag stay test-only in adminlock.js).
 *
 * Uses the runtime proto patch in lib/chat-theme-patch.js. If the
 * patch self-test fails, both commands say so honestly instead of
 * faking success. themeBlocked reads FRESH group metadata: a stale
 * restrict flag produced a fake "Theme set" success in the owner's
 * live test (2026-12-03), so the send never happens when WhatsApp
 * would silently drop it.
 */

const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const sharp = require('sharp')
const themePatch = require('../lib/chat-theme-patch')

const BANNER = `┏━━━━━━━━━━━━━━━━━━┓\n┃ ✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨ ┃\n┗━━━━━━━━━━━━━━━━━━┛`
const FOOTER = `> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !`
const SC = { A: 'ᴀ', B: 'ʙ', C: 'ᴄ', D: 'ᴅ', E: 'ᴇ', F: 'ꜰ', G: 'ɢ', H: 'ʜ', I: 'ɪ', J: 'ᴊ', K: 'ᴋ', L: 'ʟ', M: 'ᴍ', N: 'ɴ', O: 'ᴏ', P: 'ᴘ', Q: 'ǫ', R: 'ʀ', S: 's', T: 'ᴛ', U: 'ᴜ', V: 'ᴠ', W: 'ᴡ', X: 'x', Y: 'ʏ', Z: 'ᴢ' }
function tt(title) {
  // Panel title style (Ahmed's pick 2026-11-29): small-caps font.
  return String(title).normalize('NFKC').split('').map((c) => (/[a-z]/i.test(c) ? SC[c.toUpperCase()] : c)).join('')
}
function box(title, lines) {
  return `${BANNER}\n\n┌──── *${tt(title)}* ────┐\n${lines.map((l) => `│ ${l}`).join('\n')}\n└──────────────────────┘\n\n${FOOTER}`
}
const { cleanLine } = require('../lib/no-error')
function fail(ctx, title, err) {
  // NO-ERROR RULE (owner 2026-11-29): real error to the log only,
  // the user gets one clean line — never a technical message.
  console.error(`[CMD-FAIL] ${title}:`, String(err?.message || err))
  return ctx.reply(box(title, [cleanLine(err)]))
}


// WhatsApp refuses chat-theme changes in restricted groups when
// the bot is not an admin (Toxic's themeBlocked guard).
async function themeBlocked(sock, ctx) {
  if (!ctx.isGroup) return false
  try {
    // FRESH metadata, never the cache: an admin may have flipped
    // "edit group info" to admins-only seconds ago, and a stale
    // restrict=false is exactly what produced the fake "Theme set"
    // success in the owner's live test (2026-12-03) — WhatsApp
    // silently drops theme changes from non-admins in restricted
    // groups. With a fresh read, that state refuses honestly here
    // instead of sending into the void and claiming success.
    let meta = null
    try {
      meta = await sock.groupMetadata(ctx.jid)
    } catch {
      meta = null
    }
    if (!meta) meta = await ctx.getGroupMeta()
    if (!meta?.restrict) return false
    return !(await ctx.botIsAdmin())
  } catch {
    return false
  }
}

const THEME_PRESETS = [
  'Default-Blue@Minimal',
  'Default-Blue@Tonal@Minimal',
  'Emerald@Minimal',
  'Emerald@Tonal@Minimal',
  'Pink@Minimal',
  'Red@Minimal',
  'Royal-Blue@Minimal',
  'Tyrian-Purple@Minimal',
  'WhatsApp-Green@Minimal',
]
const COLOR_PRESETS = {
  pink: 'ff69b4', blue: '1e90ff', purple: '9b59b6', black: '121212',
  green: '2ecc71', red: 'e74c3c', yellow: 'f1c40f', orange: 'e67e22',
  white: 'f5f6fa', grey: '7f8c8d', gray: '7f8c8d', gold: 'd4af37',
  teal: '008080', cyan: '00ffff', magenta: 'ff00ff', lime: 'a3e635',
  navy: '000080', maroon: '800000', olive: '808000', brown: '8b5a2b',
}
function parseArgb(input) {
  if (input == null) return null
  const key = String(input).trim().toLowerCase().replace(/^#/, '')
  const hex = COLOR_PRESETS[key] || key
  if (!/^[0-9a-f]{6}$|^[0-9a-f]{8}$/.test(hex)) return null
  const value = parseInt(hex, 16)
  return hex.length === 6 ? (0xff000000 | value) >>> 0 : value >>> 0
}
const normalizeName = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '')
function matchPreset(input) {
  const wanted = normalizeName(input)
  if (!wanted) return null
  const exact = THEME_PRESETS.find((p) => normalizeName(p) === wanted)
  if (exact) return exact
  const starts = THEME_PRESETS.filter((p) => normalizeName(p).startsWith(wanted))
  if (starts.length === 1) return starts[0]
  const contains = THEME_PRESETS.filter((p) => normalizeName(p).includes(wanted))
  if (contains.length === 1) return contains[0]
  return starts[0] || contains[0] || null
}

const commands = [
  {
    pattern: 'setwallpaper',
    fromMe: false,
    desc: 'set this chat\'s wallpaper from an image (reply to one)',
    usage: '.setwallpaper — reply to an image',
    type: 'group',
    handler: async (sock, msg, args, ctx) => {
      const q = ctx.quoted()
      const target = q && q.message ? q : msg && msg.message ? { key: msg.key, message: msg.message } : null
      if (!target || getContentType(ctx.unwrap(target)) !== 'imageMessage') {
        return ctx.reply('❌ *Use:* .setwallpaper — reply to an image')
      }
      if (ctx.isGroup && !ctx.isOwner && !(await ctx.senderIsAdmin())) return ctx.reply('🔒 This command is for group admins only.')
      try {
        const st = themePatch.chatThemeStatus()
        if (!st.ready) {
          return ctx.reply(
            box('𝐒𝐄𝐓 𝐖𝐀𝐋𝐋𝐏𝐀𝐏𝐄𝐑', [
              '❌ *Not available on this build:* the chat-theme protocol patch is not active.',
              `◦ Reason: ${st.reason}`,
            ])
          )
        }
        if (await themeBlocked(sock, ctx)) return ctx.reply('🔒 This command is for group admins only.')
        await ctx.reply('⏳ Setting the wallpaper…')
        const img = await downloadMediaMessage(target, 'buffer', {}).catch(() => null)
        if (!img) throw new Error('could not download that image')
        // Toxic's fit: 1080x1920 cover over a blurred copy of itself
        const bg = await sharp(img).resize(1080, 1920, { fit: 'cover' }).blur(30).toBuffer()
        const fg = await sharp(img).resize(1080, 1920, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
        const fitted = await sharp(bg).composite([{ input: fg, gravity: 'centre' }]).jpeg({ quality: 88 }).toBuffer()
        const up = await themePatch.encryptAndUploadWallpaper(sock, fitted)
        await themePatch.sendChatTheme(sock, ctx.jid, {
          customImage: {
            directPath: up.directPath,
            mediaKey: up.mediaKey,
            fileEncSha256: up.fileEncSha256,
            fileSha256: up.fileSha256,
            dimLevel: 0,
          },
        })
        return ctx.reply(box('𝐒𝐄𝐓 𝐖𝐀𝐋𝐋𝐏𝐀𝐏𝐄𝐑', ['✅ *Wallpaper set* for this chat.']))
      } catch (e) {
        return fail(ctx, '𝐒𝐄𝐓 𝐖𝐀𝐋𝐋𝐏𝐀𝐏𝐄𝐑', e)
      }
    },
  },
  {
    pattern: 'settheme',
    fromMe: false,
    desc: 'set this chat\'s theme — preset, solid colour, or clear',
    usage: '.settheme list • .settheme 3 • .settheme emerald • .settheme pink • .settheme pink navy • .settheme clear',
    type: 'group',
    handler: async (sock, msg, args, ctx) => {
      if (ctx.isGroup && !ctx.isOwner && !(await ctx.senderIsAdmin())) return ctx.reply('🔒 This command is for group admins only.')
      const a = (args || '').trim()
      const listPanel = () =>
        box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [
          '*Presets:*',
          ...THEME_PRESETS.map((p, i) => `${i + 1}. ${p.replace(/@Minimal/g, '')}`),
          '',
          '*Solid colours:* pink, blue, purple, black, green, red, yellow, orange, white, grey, gold, teal, cyan, magenta, lime, navy, maroon, olive, brown — or any #hex',
          '',
          '◦ .settheme 3 — preset by number',
          '◦ .settheme pink — one colour (light + dark)',
          '◦ .settheme pink navy — light colour, dark colour',
          '◦ add "nodoodle" to turn the doodle pattern off',
          '◦ .settheme clear — back to the default theme',
        ])
      if (!a || a.toLowerCase() === 'list') return ctx.reply(listPanel())
      try {
        const st = themePatch.chatThemeStatus()
        if (!st.ready) {
          return ctx.reply(
            box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [
              '❌ *Not available on this build:* the chat-theme protocol patch is not active.',
              `◦ Reason: ${st.reason}`,
            ])
          )
        }
        if (await themeBlocked(sock, ctx)) return ctx.reply('🔒 This command is for group admins only.')
        const lower = a.toLowerCase()
        if (lower === 'clear' || lower === 'reset' || lower === 'default') {
          await themePatch.sendChatTheme(sock, ctx.jid, { clearTheme: true })
          return ctx.reply(box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', ['✅ *Theme cleared* — back to default.']))
        }
        if (/^\d+$/.test(a)) {
          const n = parseInt(a, 10)
          const preset = THEME_PRESETS[n - 1]
          if (!preset) return ctx.reply(`❌ Presets run 1-${THEME_PRESETS.length}. Send .settheme list to see them.`)
          await themePatch.sendChatTheme(sock, ctx.jid, { colorSchemeId: preset })
          return ctx.reply(box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [`✅ *Theme set:* ${preset.replace(/@Minimal/g, '')}`]))
        }
        const preset = matchPreset(a)
        if (preset) {
          await themePatch.sendChatTheme(sock, ctx.jid, { colorSchemeId: preset })
          return ctx.reply(box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [`✅ *Theme set:* ${preset.replace(/@Minimal/g, '')}`]))
        }
        // solid colour: "<light> [dark] [nodoodle]"
        const tokens = a.split(/\s+/).filter(Boolean)
        const nodoodle = tokens.some((t) => t.toLowerCase() === 'nodoodle')
        const colors = tokens.filter((t) => t.toLowerCase() !== 'nodoodle')
        const light = parseArgb(colors[0])
        if (light == null) return ctx.reply('❌ I could not read that theme. Send .settheme list for presets and colours.')
        const dark = colors[1] ? parseArgb(colors[1]) : light
        if (dark == null) return ctx.reply('❌ I could not read the dark colour. Use a colour name or #hex.')
        await themePatch.sendChatTheme(sock, ctx.jid, {
          solidColor: { backgroundLightArgb: light, backgroundDarkArgb: dark, isDoodleEnabled: !nodoodle },
        })
        return ctx.reply(
          box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [
            `✅ *Colour theme set:* ${colors[0]}${colors[1] ? ` / ${colors[1]}` : ''}`,
            `◦ Doodle pattern: ${nodoodle ? 'OFF' : 'ON'}`,
          ])
        )
      } catch (e) {
        return fail(ctx, '𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', e)
      }
    },
  }
]

module.exports = commands
