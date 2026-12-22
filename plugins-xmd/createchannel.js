'use strict'

/*
 * AHMED XMD — .createchannel (owner order 2026-12-15, TEST ONLY).
 *
 *   .createchannel <channel name>
 *   .createchannel <channel name> | <description>
 *
 * The bot creates a brand-new WhatsApp channel on its own number
 * (Baileys newsletterCreate, 7.2.1) and replies with the channel
 * name + invite link, the same way .newgc makes a group.
 *
 * OWNER-ONLY (fromMe), same as .newgc: the channel is created on
 * the bot number's account, so letting every user run it in public
 * mode would spam channels onto the owner's number and burn the
 * account's channel limit. Ahmed can order it opened up later.
 *
 * Safety: name capped at WhatsApp's 100-char channel-name limit,
 * description capped at 500 chars, and a 60s per-number cooldown
 * so a stuck repeat can't create a pile of channels. Any failure
 * gives one clean line (NO-ERROR rule); the real reason goes to
 * the logs only.
 */

const { xmdBox } = require('../lib/upload-host')
const { fetchChannelMetadata, _internals } = require('../lib/channel-info')

// WhatsApp answers the create mex query with a BINARY payload on
// this account (same encoding lib/channel-info.js proved live for
// metadata), so stock newsletterCreate throws "Unexpected token
// '\x04' ... is not valid JSON" even though the channel WAS
// created (live 2026-12-15, Ahmed's test). Send the same query raw
// and parse JSON or binary ourselves; stock route stays as fallback.
async function rawCreateChannel(sock, name, description) {
  if (!sock || typeof sock.query !== 'function' || typeof sock.generateMessageTag !== 'function') {
    return null
  }
  let QueryIds, S_WHATSAPP_NET, getBinaryNodeChild
  try {
    ;({ QueryIds, S_WHATSAPP_NET, getBinaryNodeChild } = require('@whiskeysockets/baileys'))
  } catch (e) {
    return null
  }
  const variables = { input: { name, description: description || null } }
  const result = await sock.query({
    tag: 'iq',
    attrs: { id: sock.generateMessageTag(), type: 'get', to: S_WHATSAPP_NET, xmlns: 'w:mex' },
    content: [
      {
        tag: 'query',
        attrs: { query_id: QueryIds.CREATE },
        content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
      },
    ],
  })
  const child = getBinaryNodeChild(result, 'result')
  if (!child || !child.content) return null
  const buf = Buffer.isBuffer(child.content) ? child.content : Buffer.from(child.content)
  const text = buf.toString('utf-8')
  try {
    const data = JSON.parse(text)
    if (data.errors && data.errors.length) {
      throw new Error(data.errors.map((e) => e.message || 'error').join(', '))
    }
    const root = data?.data?.xwa2_newsletter_create || data?.data || data
    const tm = root?.thread_metadata || {}
    if (root?.id) return { id: root.id, name: tm?.name?.text || name, invite: tm?.invite || null }
  } catch (e) {
    if (!/JSON|Unexpected token/.test(String(e?.message || e))) throw e
  }
  const binary = _internals.parseBinaryMex(buf, null)
  if (binary && binary.id) return { id: binary.id, name: binary.name || name, invite: binary.invite || null }
  const jid = _internals.extractJidFromRawText(buf.toString('latin1'))
  return jid ? { id: jid, name, invite: null } : null
}

const NAME_MAX = 100
const DESC_MAX = 500
const COOLDOWN_MS = 60_000

const lastCreateAt = new Map() // session number -> timestamp

function parseArgs(args) {
  const raw = String(args || '').trim()
  if (!raw) return null
  const [namePart, ...descParts] = raw.split('|')
  const name = namePart.trim().replace(/\s+/g, ' ')
  const description = descParts.join('|').trim()
  if (!name) return null
  return { name, description }
}

module.exports = {
  commands: [
    {
      pattern: 'createchannel',
      aliases: ['newchannel', 'makechannel'],
      fromMe: true,
      desc: 'create a new WhatsApp channel on the bot number (owner, test)',
      usage: '.createchannel <channel name> | <description>',
      type: 'group',
      handler: async (sock, msg, args, ctx) => {
        const parsed = parseArgs(args)
        if (!parsed) {
          return ctx.reply(
            `📢 *Use:* ${ctx.prefix}createchannel My Channel Name\n` +
            `Description ke saath: ${ctx.prefix}createchannel My Channel | Ye mera channel hai`
          )
        }
        if (parsed.name.length > NAME_MAX) {
          return ctx.reply(`❌ Channel ka naam ${NAME_MAX} characters se zyada nahi ho sakta. Chota naam do.`)
        }
        if (parsed.description.length > DESC_MAX) {
          return ctx.reply(`❌ Description ${DESC_MAX} characters se zyada nahi ho sakti. Choti description do.`)
        }
        if (!sock || typeof sock.newsletterCreate !== 'function') {
          console.error('[createchannel] newsletterCreate unavailable on socket')
          return ctx.reply('❌ Channel abhi nahi ban sakta. Thodi dair baad dobara try karo.')
        }

        const number = (ctx.session && ctx.session.number) || 'unknown'
        const now = Date.now()
        const last = lastCreateAt.get(number) || 0
        if (now - last < COOLDOWN_MS) {
          const wait = Math.ceil((COOLDOWN_MS - (now - last)) / 1000)
          return ctx.reply(`⏳ Ek channel abhi banaya hai. Agla ${wait} seconds baad banao.`)
        }

        let meta = null
        try {
          meta = await rawCreateChannel(sock, parsed.name, parsed.description)
        } catch (err) {
          console.error('[createchannel] raw create failed:', err?.message || err)
        }
        if (!meta || !meta.id) {
          try {
            meta = await sock.newsletterCreate(parsed.name, parsed.description || undefined)
          } catch (err) {
            console.error('[createchannel] newsletterCreate failed:', err?.message || err)
            return ctx.reply('❌ Channel nahi ban saka. Naam check karke dobara try karo.')
          }
        }
        lastCreateAt.set(number, Date.now())
        if (meta.id && !meta.invite) {
          try {
            const full = await fetchChannelMetadata(sock, { jid: meta.id })
            if (full) meta = { ...meta, name: full.name || meta.name, invite: full.invite || null }
          } catch (e) {}
        }

        const lines = [
          `│ ◦ *Name:* ${meta?.name || parsed.name}`,
          `│ ◦ Channel created successfully — check your Updates tab.`,
        ]
        if (meta?.invite) {
          lines.push(`│ ◦ *Link:* https://whatsapp.com/channel/${meta.invite}`)
        }
        if (meta?.id) {
          lines.push(`│ ◦ *ID:* ${meta.id}`)
        }
        return ctx.reply(xmdBox('NEW CHANNEL', lines))
      },
    },
  ],
  // exported for the offline handler test only
  _parseArgs: parseArgs,
}
