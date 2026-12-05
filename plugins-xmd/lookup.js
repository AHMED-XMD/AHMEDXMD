// ============================================================
// AHMED XMD (TEST BUILD) — plugins-xmd/lookup.js
// ============================================================
'use strict'

/*
 * .lookup (aliases .stalk / .userinfo) — ported from Toxic-MD
 * on the owner's order (2026-11-29), restyled to AHMED XMD.
 *
 * Shows who a user is: reply to their message, tag them, give
 * a number — or give a USERNAME (.lookup <username>, added
 * 2026-12-04 via lib/username-resolver.js, the faithful port
 * of Toxic-MD's resolver). The panel shows their WhatsApp
 * username (if one is visible), name, LID, phone-number JID,
 * LID JID and phone number. The LID <-> number mapping uses
 * the session's own signal repository (stock Baileys), the
 * same store the .blocklist fix uses; anything that cannot be
 * resolved is shown as Unknown / Not set — never guessed.
 *
 * Username -> number has NO server query on WhatsApp; it is
 * resolved from pairs the bot has seen before (every successful
 * lookup caches the pair), group-participant scans with USync
 * priming, and onWhatsApp probes — the Toxic-MD strategy.
 */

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
const {
  cacheUsername,
  getCachedUsername,
  extractUsernameToken,
  resolveUsernameToJid,
  participantUsername,
} = require('../lib/username-resolver')
const digits = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')
const normJid = (j) => {
  if (!j) return ''
  const str = String(j)
  const at = str.indexOf('@')
  return at === -1 ? str : str.slice(0, at).split(':')[0] + str.slice(at)
}
const looksLikeNumber = (s) => !s || /^\+?[\d\s\-()]+$/.test(String(s).trim())

// WhatsApp usernames are NOT carried by group metadata — they are
// resolved through WhatsApp's USync 'username' protocol (the same
// route Toxic-MD's lib/usernameResolver.js uses). The query result
// item carries the parsed username under .username.
function parseUsernameNode(node) {
  if (node === null || node === undefined) return null
  if (typeof node === 'string') return node
  if (Buffer.isBuffer(node)) return node.toString()
  const content = node.content !== undefined ? node.content : node
  if (content === null || content === undefined) return null
  if (typeof content === 'string') return content
  if (Buffer.isBuffer(content)) return content.toString()
  if (Array.isArray(content)) {
    for (const child of content) {
      const parsed = parseUsernameNode(child)
      if (parsed) return parsed
    }
    return null
  }
  if (content.data) return Buffer.from(content.data).toString()
  if (content.username) return String(content.username)
  return null
}
async function fetchUsername(sock, ids) {
  if (typeof sock.executeUSyncQuery !== 'function') return null
  let USyncQuery, USyncUser
  try {
    ;({ USyncQuery, USyncUser } = require('@whiskeysockets/baileys'))
  } catch { return null }
  if (!USyncQuery || !USyncUser) return null
  for (const id of ids) {
    try {
      const query = new USyncQuery()
      query.protocols.push({
        name: 'username',
        getQueryElement: () => ({ tag: 'username', attrs: {} }),
        getUserElement: () => null,
        parser: (node) => parseUsernameNode(node),
      })
      query.users.push(new USyncUser().withId(id))
      const result = await Promise.race([
        sock.executeUSyncQuery(query),
        new Promise((res) => setTimeout(() => res(null), 15000)),
      ])
      const raw = result?.list?.[0]?.username
      const name = String(parseUsernameNode(raw) || '').trim().replace(/^@/, '')
      if (name) return name
    } catch { /* try the next id form */ }
  }
  return null
}

const handler = async (sock, msg, args, ctx) => {
  try {
    // ---- group participants up front: the panel needs them, and a
    // username resolution scans them too (fetched once, reused below)
    let participants = []
    if (ctx.isGroup) {
      try {
        const meta = await sock.groupMetadata(ctx.jid)
        participants = meta?.participants || []
      } catch {}
      // cheap prime: cache any username fields the metadata already
      // carries — no extra queries; the full USync priming sweep
      // only runs inside a username resolution attempt (Toxic way)
      for (const p of participants) {
        const u = participantUsername(p)
        if (!u) continue
        if (p.id) cacheUsername(p.id, u)
        if (p.lid) cacheUsername(p.lid, u)
        if (p.phoneNumber) cacheUsername(p.phoneNumber, u)
      }
    }

    // ---- target: username arg → number in args → tag → quoted → self
    let target = null
    let resolvedUsername = ''
    const usernameArg = extractUsernameToken(args)
    if (usernameArg) {
      const resolved = await resolveUsernameToJid(sock, usernameArg, { participants, chat: ctx.jid }).catch(() => null)
      if (!resolved) {
        return ctx.reply(box('LOOKUP', [
          `🔎 *Lookup for:* @${usernameArg}`,
          '',
          '❌ *Username not found* — it has not been seen yet, or no such username exists.',
        ]))
      }
      target = resolved
      resolvedUsername = usernameArg
    }
    const argDigits = digits(args)
    if (!target && argDigits.length >= 7) target = `${argDigits}@s.whatsapp.net`
    if (!target) {
      const mentioned = (typeof ctx.mentionedJids === 'function' ? ctx.mentionedJids() : []) || []
      if (mentioned.length) target = mentioned[0]
    }
    if (!target) {
      const q = typeof ctx.quoted === 'function' ? ctx.quoted() : null
      const qFrom = q?.key?.participant || (q?.key?.remoteJid && !String(q.key.remoteJid).includes('status') ? q.key.remoteJid : null)
      if (qFrom) target = qFrom
    }
    if (!target) target = ctx.sender
    target = normJid(target)

    // ---- the target's own participant record, if in this group
    let participant = null
    if (participants.length) {
      const tDigits = digits(target)
      participant = participants.find((p) => {
        const forms = [p.id, p.lid, p.phoneNumber].filter(Boolean).map(normJid)
        return forms.includes(target) || (tDigits && forms.some((f) => digits(f) === tDigits))
      }) || null
    }

    // ---- LID <-> phone-number mapping (stock Baileys store)
    let lidJid = ''
    let pnJid = ''
    try {
      const lm = sock.signalRepository?.lidMapping
      if (target.endsWith('@lid')) {
        lidJid = target
        const pn = lm && typeof lm.getPNForLID === 'function' ? await lm.getPNForLID(target) : null
        if (pn) pnJid = normJid(pn)
      } else {
        pnJid = target
        const lid = lm && typeof lm.getLIDForPN === 'function' ? await lm.getLIDForPN(target) : null
        if (lid) lidJid = normJid(lid)
      }
    } catch {}
    // group metadata often carries both forms — use them too
    if (participant) {
      const pid = normJid(participant.id || '')
      if (pid.endsWith('@lid') && !lidJid) lidJid = pid
      if (pid.endsWith('@s.whatsapp.net') && !pnJid) pnJid = pid
      if (participant.lid && !lidJid) lidJid = normJid(participant.lid)
      if (participant.phoneNumber && !pnJid) pnJid = normJid(participant.phoneNumber)
    }
    const phone = pnJid ? digits(pnJid) : ''
    if (!pnJid && phone) pnJid = `${phone}@s.whatsapp.net`
    if (!lidJid && target.endsWith('@lid')) lidJid = target

    // ---- name: own pushName → group participant → Unknown
    let name = ''
    const sameDigits = (a, b) => { const da = digits(a); return da && da === digits(b) }
    if (sameDigits(target, ctx.sender) && msg.pushName) name = msg.pushName
    if (!name && participant) {
      const cand = participant.notify || participant.name || participant.verifiedName || ''
      if (cand && !looksLikeNumber(cand)) name = cand
    }
    if (!name) name = 'Unknown'

    // ---- username: the name we resolved by, then the group
    // surface, then the resolver cache, then WhatsApp's own USync
    // username protocol (group metadata almost never has it)
    let username = resolvedUsername || participant?.username || null
    if (!username) {
      username = getCachedUsername(target) ||
        (pnJid ? getCachedUsername(pnJid) : null) ||
        (lidJid ? getCachedUsername(lidJid) : null)
    }
    if (!username) {
      const ids = [...new Set([pnJid, lidJid, target].filter(Boolean))]
      username = await fetchUsername(sock, ids)
    }
    // feed the reverse cache: a later .lookup <username> finds this
    // number from what we just learned (PN form AND LID form)
    if (username) {
      if (pnJid) cacheUsername(pnJid, username)
      if (lidJid) cacheUsername(lidJid, username)
      cacheUsername(target, username)
    }

    // ---- mention: LID form when the group knows them by LID
    const participantId = normJid(participant?.id || '')
    const useLidMention = participantId.endsWith('@lid') && lidJid
    const mentionJid = useLidMention ? lidJid : (pnJid || lidJid || target)
    const mentionDigits = digits(mentionJid) || digits(target)

    const text = box('LOOKUP', [
      `🔎 *Lookup for:* @${mentionDigits}`,
      '',
      `👤 *Username:* ${username ? '@' + username : 'Not set'}`,
      `📛 *Name:* ${name}`,
      `🆔 *LID:* ${lidJid ? digits(lidJid) : 'Unknown'}`,
      `💬 *JID:* ${pnJid || 'Unknown'}`,
      `👻 *LID JID:* ${lidJid || 'Unknown'}`,
      `📱 *Phone:* ${phone ? '+' + phone : 'Unknown'}`,
    ])
    await sock.sendMessage(ctx.jid, { text, mentions: [mentionJid].filter(Boolean) }, { quoted: msg }).catch(() => ctx.reply(text))
  } catch (e) {
    console.error('[CMD-FAIL] LOOKUP:', String(e?.message || e))
    return ctx.reply(box('LOOKUP', [cleanLine(e)]))
  }
}

const commands = [
  {
    pattern: 'lookup',
    aliases: ['stalk', 'userinfo'],
    fromMe: false,
    desc: 'who is this user — username, name, LID, JID and phone',
    usage: '.lookup — reply to a message, tag a user, .lookup <number> or .lookup <username>',
    type: 'tools',
    handler,
  },
]

module.exports = { commands }
