// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/adminlock.js
// ============================================================
'use strict'

/*
 * Group protection + chat themes ported from Toxic-MD (test
 * build, 2026-11-29), restyled to the AHMED XMD house style.
 *
 *  - .adminlock merges Toxic's .antipromote + .antidemote into
 *    one command. The toggles live in the per-group settings;
 *    enforcement runs in lib/groupevents.js (test build) on
 *    group-participants.update.
 *  - .antitag's enforcement runs in lib/xmd-features.js (test
 *    build) on incoming group messages (>10 mentions).
 *  - .antiall's enforcement also runs in lib/xmd-features.js:
 *    while ON, any message carrying WhatsApp's @all mention
 *    (contextInfo.nonJidMentions) is deleted on arrival — from
 *    admins and members alike (owner order 2026-12-05).
 *  - .antistatus (upgraded 2026-12-05 on the owner's order): a
 *    group status post is always deleted on arrival; the mode
 *    decides the rest — del (nothing more), warn (strikes in the
 *    group settings; 3rd strike removes the member), kick
 *    (remove at once). Enforcement: lib/xmd-features.js
 *    moderateAntistatus().
 *  - .kill follows the owner's CUSTOM spec, not Toxic's: demote
 *    every admin → group DP = the bot's own DP → name "AHMED XMD"
 *    → AHMED XMD description → kick ALL members in ONE batch,
 *    no delay. Toxic kicked one-by-one with 500 ms gaps and an
 *    insulting rename; none of that is kept.
 *  - .setwallpaper / .settheme use the runtime proto patch in
 *    lib/chat-theme-patch.js (CHAT_THEME_SETTING, field numbers
 *    extracted from Toxic's Baileys fork). If the patch self-test
 *    fails, both commands say so honestly instead of faking it.
 */

const { downloadMediaMessage, getContentType } = require('@whiskeysockets/baileys')
const sharp = require('sharp')
const themePatch = require('../lib/chat-theme-patch')
const { MiB, downloadMediaBounded, mediaSessionId, runMediaJob } = require('../lib/media-budget')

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
const digits = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')
// .antistatus stores its MODE in gs.antistatus ('del' | 'warn' |
// 'kick' | 'off'). A legacy boolean true (pre-mode build: delete +
// warn + remove on sight) reads as 'kick'. Mirrors antistatusMode()
// in lib/xmd-features.js — keep the two in step.
const antistatusModeOf = (gs) => {
  const v = gs && gs.antistatus
  if (v === true) return 'kick'
  return v === 'del' || v === 'warn' || v === 'kick' ? v : 'off'
}

async function needGroupAdmin(ctx, { bot = false } = {}) {
  if (!ctx.isGroup) {
    await ctx.reply('❌ Group only command.')
    return false
  }
  if (!ctx.isOwner && !(await ctx.senderIsAdmin())) {
    await ctx.reply('🔒 This command is for group admins only.')
    return false
  }
  if (bot && !(await ctx.botIsAdmin())) {
    await ctx.reply('🔒 This command is for group admins only.')
    return false
  }
  return true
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
    pattern: 'adminlock',
    fromMe: false,
    desc: 'lock group admin changes — undo outside promotes/demotes (antipromote + antidemote)',
    usage: '.adminlock on / off • .adminlock antipromote on • .adminlock antidemote off',
    type: 'protection',
    handler: async (sock, msg, args, ctx) => {
      if (!(await needGroupAdmin(ctx))) return
      const gs = ctx.groupSettings()
      if (!gs.adminlock || typeof gs.adminlock !== 'object') gs.adminlock = { antipromote: false, antidemote: false }
      const lock = gs.adminlock
      const a = (args || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
      const state = () =>
        box('𝐀𝐃𝐌𝐈𝐍 𝐋𝐎𝐂𝐊', [
          `🔒 *Status:* ${lock.antipromote || lock.antidemote ? 'ON' : 'OFF'}`,
          `🔒 *Anti-Promote:* ${lock.antipromote ? 'ON' : 'OFF'} — promotions by non-owners are undone`,
          `🔒 *Anti-Demote:* ${lock.antidemote ? 'ON' : 'OFF'} — demotions by non-owners are undone`,
          '',
          '◦ .adminlock on — both on',
          '◦ .adminlock off — both off',
          '◦ .adminlock antipromote on / off',
          '◦ .adminlock antidemote on / off',
        ])
      if (!a.length) return ctx.reply(state())
      const target = a[0]
      const val = a[1] || (target === 'on' || target === 'off' ? target : '')
      const on = val === 'on'
      let changed = ''
      if ((target === 'on' || target === 'off') && (a.length === 1 || target === val)) {
        lock.antipromote = on
        lock.antidemote = on
        changed = `✅ *Admin Lock:* ${on ? 'ON' : 'OFF'}`
      } else if (target === 'antipromote' && (val === 'on' || val === 'off')) {
        lock.antipromote = on
        changed = `✅ *Anti-Promote:* ${on ? 'ON' : 'OFF'}`
      } else if (target === 'antidemote' && (val === 'on' || val === 'off')) {
        lock.antidemote = on
        changed = `✅ *Anti-Demote:* ${on ? 'ON' : 'OFF'}`
      } else {
        return ctx.reply(state())
      }
      ctx.saveSettings()
      // Short confirmation after a change (Ahmed's order 2026-11-29) —
      // the full menu only comes on a bare .adminlock.
      return ctx.reply(box('𝐀𝐃𝐌𝐈𝐍 𝐋𝐎𝐂𝐊', [
        changed,
        `Anti-Promote: ${lock.antipromote ? 'ON' : 'OFF'}`,
        `Anti-Demote: ${lock.antidemote ? 'ON' : 'OFF'}`,
      ]))
    },
  },
  {
    pattern: 'antitag',
    fromMe: false,
    desc: 'anti mass-tag — warn, delete and remove anyone tagging 10+ members at once',
    usage: '.antitag on / off',
    type: 'protection',
    handler: async (sock, msg, args, ctx) => {
      if (!(await needGroupAdmin(ctx))) return
      const gs = ctx.groupSettings()
      const a = (args || '').trim().toLowerCase()
      if (a === 'on') {
        if (!(await ctx.botIsAdmin())) return ctx.reply('🔒 This command is for group admins only.')
        gs.antitag = true
      } else if (a === 'off') {
        gs.antitag = false
      } else {
        return ctx.reply(`🏷️ Antitag is currently *${gs.antitag ? 'ON' : 'OFF'}*.\n◦ *Use:* .antitag on / .antitag off`)
      }
      ctx.saveSettings()
      return ctx.reply(`🏷️ Antitag is now *${gs.antitag ? 'ON' : 'OFF'}* — mass-taggers (10+ mentions) get warned, their message deleted, and are removed.`)
    },
  },
  {
    pattern: 'antiall',
    fromMe: false,
    desc: 'anti @all — instantly delete any message that @all-mentions the whole group (admins included)',
    usage: '.antiall on / off',
    type: 'protection',
    handler: async (sock, msg, args, ctx) => {
      if (!(await needGroupAdmin(ctx))) return
      const gs = ctx.groupSettings()
      const a = (args || '').trim().toLowerCase()
      if (a === 'on') {
        gs.antiall = true
      } else if (a === 'off') {
        gs.antiall = false
      } else {
        return ctx.reply(box('ANTI ALL', [
          `◦ *Status:* ${gs.antiall ? 'ON' : 'OFF'}`,
          '◦ *Use:* .antiall on / .antiall off',
        ]))
      }
      ctx.saveSettings()
      const lines = [`◦ *Anti All:* ${gs.antiall ? 'ON' : 'OFF'}`]
      if (gs.antiall) {
        lines.push('◦ Any @all message in this group is deleted at once — admins included.')
        lines.push('◦ The bot must be a group admin to delete messages.')
      }
      return ctx.reply(box('ANTI ALL', lines))
    },
  },
  {
    pattern: 'antistatus',
    fromMe: false,
    desc: 'anti group status — a status posted in this group is deleted at once; del / warn (3rd warning removes) / kick / off',
    usage: '.antistatus del / warn / kick / off',
    type: 'protection',
    handler: async (sock, msg, args, ctx) => {
      if (!(await needGroupAdmin(ctx))) return
      const gs = ctx.groupSettings()
      const a = (args || '').trim().toLowerCase()
      if (a === 'del' || a === 'warn' || a === 'kick' || a === 'off') {
        gs.antistatus = a
        ctx.saveSettings()
        const lines = [`◦ *Anti Status:* ${a.toUpperCase()}`]
        if (a === 'del') lines.push('◦ A status posted in this group is deleted at once — nothing more.')
        if (a === 'warn') {
          lines.push('◦ A status posted in this group is deleted at once and the poster is warned.')
          lines.push('◦ On the 3rd warning the poster is removed from the group.')
        }
        if (a === 'kick') lines.push('◦ A status posted in this group is deleted at once and the poster is removed.')
        if (a !== 'off') lines.push('◦ The bot must be a group admin to delete messages and remove members.')
        return ctx.reply(box('ANTI STATUS', lines))
      }
      return ctx.reply(box('ANTI STATUS', [
        `◦ *Status:* ${antistatusModeOf(gs).toUpperCase()}`,
        '◦ *Use:* .antistatus del / warn / kick / off',
        '◦ *del:* delete the status only',
        '◦ *warn:* delete + warn — the 3rd warning removes the member',
        '◦ *kick:* delete + remove the member at once',
      ]))
    },
  },
  {
    pattern: 'gcsettings',
    fromMe: false,
    desc: 'view this group\'s AHMED XMD settings',
    usage: '.gcsettings',
    type: 'group',
    handler: async (sock, msg, args, ctx) => {
      if (!ctx.isGroup) return ctx.reply('❌ Group only command.')
      const gs = ctx.groupSettings()
      const onOff = (v) => (v ? 'ON' : 'OFF')
      const lock = gs.adminlock && typeof gs.adminlock === 'object' ? gs.adminlock : { antipromote: false, antidemote: false }
      const lines = [
        `🔗 *Antilink:* ${(gs.antilinkMode || (gs.antilink ? 'warn' : 'off')).toUpperCase()}`,
        `📣 *Anti Group Mention:* ${(gs.antigmMode || 'off').toUpperCase()}`,
        `🚫 *Anti Status Post:* ${antistatusModeOf(gs).toUpperCase()}`,
        `👋 *Welcome:* ${onOff(gs.welcome)}`,
        `👋 *Goodbye:* ${onOff(gs.goodbye)}`,
        `📢 *PDM (promote/demote msgs):* ${onOff(gs.pdm)}`,
        `🔒 *Admin Lock — Anti-Promote:* ${onOff(lock.antipromote)}`,
        `🔒 *Admin Lock — Anti-Demote:* ${onOff(lock.antidemote)}`,
        `🏷️ *Antitag:* ${onOff(gs.antitag)}`,
        `📣 *Anti All (@all delete):* ${onOff(gs.antiall)}`,
        `👁️ *Antiviewonce:* ${onOff(gs.antiviewonce)}`,
      ]
      const known = new Set(['antilink', 'antilinkMode', 'antigm', 'antigmMode', 'antistatus', 'antistatusWarns', 'welcome', 'goodbye', 'pdm', 'adminlock', 'antitag', 'antiviewonce', 'antiall'])
      const extra = Object.keys(gs).filter((k) => !known.has(k))
      if (extra.length) {
        lines.push('', '*More:*')
        for (const k of extra) lines.push(`│ ◦ ${k}: ${typeof gs[k] === 'object' ? JSON.stringify(gs[k]).slice(0, 60) : String(gs[k])}`)
      }
      return ctx.reply(box('𝐆𝐑𝐎𝐔𝐏 𝐒𝐄𝐓𝐓𝐈𝐍𝐆𝐒', lines))
    },
  },
  {
    pattern: 'kill',
    fromMe: true,
    desc: 'OWNER: wipe this group — demote all admins, set AHMED XMD DP/name/description, remove all members at once',
    usage: '.kill — in a group, bot must be admin',
    type: 'owner',
    handler: async (sock, msg, args, ctx) => {
      if (!ctx.isGroup) return ctx.reply('❌ Group only command.')
      if (!(await ctx.botIsAdmin())) return ctx.reply('🔒 This command is for group admins only.')
      try {
        const meta = await ctx.getGroupMeta()
        const participants = meta?.participants || []
        const botDigits = digits(sock.user?.id)
        const senderDigits = digits(ctx.sender)
        const isBot = (p) => digits(p.phoneNumber || p.id) === botDigits
        const isSender = (p) => digits(p.phoneNumber || p.id) === senderDigits
        const steps = []
        await ctx.reply(
          box('𝐊𝐈𝐋𝐋', [
            '⚠️ *GROUP WIPE INITIATED*',
            `👥 *Members to remove:* ${participants.filter((p) => !isBot(p) && !isSender(p)).length}`,
            '◦ This cannot be stopped.',
          ])
        )
        // 1) demote ALL group admins (except the bot itself)
        const adminIds = participants.filter((p) => p.admin && !isBot(p)).map((p) => p.id)
        if (adminIds.length) {
          try {
            await sock.groupParticipantsUpdate(ctx.jid, adminIds, 'demote')
            steps.push(`✅ *Demoted:* ${adminIds.length} admin(s)`)
          } catch {
            steps.push('❌ *Demote:* failed (the group creator cannot be demoted)')
          }
        } else {
          steps.push('ℹ️ *Demote:* no other admins')
        }
        // 2) group DP = the bot's own profile picture
        try {
          const botJid = `${botDigits}@s.whatsapp.net`
          const url = await sock.profilePictureUrl(botJid, 'image')
          const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
          if (!res.ok) throw new Error(`DP fetch HTTP ${res.status}`)
          const dp = Buffer.from(await res.arrayBuffer())
          await sock.updateProfilePicture(ctx.jid, dp)
          steps.push('✅ *Group DP:* set to the bot\'s DP')
        } catch (e) {
          steps.push(`❌ *Group DP:* ${String(e?.message || e).slice(0, 80)}`)
        }
        // 3) group name
        try {
          await sock.groupUpdateSubject(ctx.jid, 'AHMED XMD')
          steps.push('✅ *Group name:* AHMED XMD')
        } catch {
          steps.push('❌ *Group name:* failed')
        }
        // 4) group description — AHMED XMD branding
        try {
          await sock.groupUpdateDescription(
            ctx.jid,
            '✨ 𝗔𝗛𝗠𝗘𝗗 𝗫𝗠𝗗 ✨\n\nOfficial AHMED XMD group.\n\n> ᴅᴇᴠᴇʟᴏᴘᴇᴅ ʙʏ ᴀʜᴍᴇᴅ !'
          )
          steps.push('✅ *Description:* AHMED XMD branding set')
        } catch {
          steps.push('❌ *Description:* failed')
        }
        // 5) kick ALL members in ONE batch — no delay (owner spec).
        // The bot and the command sender stay; the group creator
        // cannot be removed by WhatsApp no matter what.
        const kickIds = participants.filter((p) => !isBot(p) && !isSender(p)).map((p) => p.id)
        if (kickIds.length) {
          try {
            const out = await sock.groupParticipantsUpdate(ctx.jid, kickIds, 'remove')
            const failedCount = Array.isArray(out) ? out.filter((o) => String(o.status) !== '200').length : 0
            steps.push(
              failedCount
                ? `⚠️ *Removed:* ${kickIds.length - failedCount} of ${kickIds.length} members (${failedCount} refused — the group creator always stays)`
                : `✅ *Removed:* all ${kickIds.length} members in one batch`
            )
          } catch (e) {
            steps.push(`❌ *Remove:* ${String(e?.message || e).slice(0, 80)}`)
          }
        } else {
          steps.push('ℹ️ *Remove:* nobody else in the group')
        }
        return ctx.reply(box('𝐊𝐈𝐋𝐋 — 𝐑𝐄𝐏𝐎𝐑𝐓', steps))
      } catch (e) {
        return fail(ctx, '𝐊𝐈𝐋𝐋', e)
      }
    },
  },
  {
    pattern: 'setwallpaper',
    fromMe: false,
    desc: 'set this chat\'s wallpaper from an image (reply to one)',
    usage: '.setwallpaper — reply to an image',
    type: 'group',
    handler: async (sock, msg, args, ctx) => {
      const q = ctx.quoted()
      const target = q && q.message ? q : msg && msg.message ? { key: msg.key, message: msg.message } : null
      const image = target && ctx.unwrap(target)
      if (!image || getContentType(image) !== 'imageMessage') {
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
        const up = await runMediaJob(mediaSessionId(sock), async () => {
          await ctx.reply('⏳ Setting the wallpaper…')
          const img = await downloadMediaBounded(
            (signal) => downloadMediaMessage(target, 'stream', { options: { signal } }),
            { byteLimit: 8 * MiB, fileLength: image.imageMessage.fileLength }
          )
          if (!img) throw new Error('could not download that image')
          // Same layout; cap decompressed image size before resize.
          const decode = { limitInputPixels: 16_000_000 }
          const bg = await sharp(img, decode).resize(1080, 1920, { fit: 'cover' }).blur(30).toBuffer()
          const fg = await sharp(img, decode).resize(1080, 1920, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer()
          const fitted = await sharp(bg).composite([{ input: fg, gravity: 'centre' }]).jpeg({ quality: 88 }).toBuffer()
          return themePatch.encryptAndUploadWallpaper(sock, fitted)
        })
        await themePatch.sendChatTheme(sock, ctx.jid, {
          customImage: {
            directPath: up.directPath,
            mediaKey: up.mediaKey,
            fileEncSha256: up.fileEncSha256,
            fileSha256: up.fileSha256,
            dimLevel: 0,
          },
        })
        return ctx.reply(box('𝐒𝐄𝐓 𝐖𝐀𝐋𝐋𝐏𝐀𝐏𝐄𝐑', ['✅ *Wallpaper request accepted.* Check this chat on your phone to confirm it applied.']))
      } catch (e) {
        if (e?.code === 'MEDIA_BUSY') return ctx.reply('Media is busy. Try again in a moment.')
        if (e?.code === 'MEDIA_TOO_LARGE') return ctx.reply('That image is too large. Try a smaller image.')
        if (e?.code === 'MEDIA_TIMEOUT') return ctx.reply('The image took too long to load. Try again.')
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
          return ctx.reply(box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', ['✅ *Default theme requested.* Check this chat on your phone to confirm it applied.']))
        }
        if (/^\d+$/.test(a)) {
          const n = parseInt(a, 10)
          const preset = THEME_PRESETS[n - 1]
          if (!preset) return ctx.reply(`❌ Presets run 1-${THEME_PRESETS.length}. Send .settheme list to see them.`)
          await themePatch.sendChatTheme(sock, ctx.jid, { colorSchemeId: preset })
          return ctx.reply(box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [`✅ *Theme requested:* ${preset.replace(/@Minimal/g, '')}`, 'Check this chat on your phone to confirm it applied.']))
        }
        const preset = matchPreset(a)
        if (preset) {
          await themePatch.sendChatTheme(sock, ctx.jid, { colorSchemeId: preset })
          return ctx.reply(box('𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', [`✅ *Theme requested:* ${preset.replace(/@Minimal/g, '')}`, 'Check this chat on your phone to confirm it applied.']))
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
            `✅ *Colour theme requested:* ${colors[0]}${colors[1] ? ` / ${colors[1]}` : ''}`,
            `◦ Doodle pattern requested: ${nodoodle ? 'OFF' : 'ON'}`,
            'Check this chat on your phone to confirm it applied.',
          ])
        )
      } catch (e) {
        return fail(ctx, '𝐒𝐄𝐓 𝐓𝐇𝐄𝐌𝐄', e)
      }
    },
  },
]

module.exports = { commands }
