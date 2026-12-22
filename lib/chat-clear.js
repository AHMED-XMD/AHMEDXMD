'use strict'

const anchorsBySocket = new WeakMap()
const clearing = new WeakSet()
const MAX_CHATS = 64
const ANCHOR_TTL_MS = 15 * 60_000
const GROUP_JID = /^[0-9]{5,22}(?:-[0-9]{1,22})?@g\.us$/
const CHAT_JID = /^(?:[0-9]{7,15}@s\.whatsapp\.net|[0-9]{1,20}@lid|[0-9]{5,22}(?:-[0-9]{1,22})?@g\.us)$/
const NON_CHAT_FIELDS = new Set(['protocolMessage', 'reactionMessage', 'senderKeyDistributionMessage', 'messageContextInfo'])

function chatJid(value) {
  return typeof value === 'string' && CHAT_JID.test(value) ? value : null
}

function toAnchor(msg, chat) {
  const key = msg?.key
  if (!chat || !key || key.remoteJid !== chat ||
      typeof key.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key.id) ||
      (key.fromMe != null && typeof key.fromMe !== 'boolean')) return null
  const raw = msg.messageTimestamp
  let timestamp
  try {
    if (typeof raw !== 'number' && typeof raw !== 'bigint' &&
        !(typeof raw === 'string' && /^\d{1,10}$/.test(raw)) &&
        typeof raw?.toNumber !== 'function') return null
    timestamp = typeof raw?.toNumber === 'function' ? raw.toNumber() : Number(raw)
  } catch { return null }
  if (!Number.isSafeInteger(timestamp) || timestamp < 1 || timestamp >= 4_102_444_800) return null

  const rangeKey = { remoteJid: chat, id: key.id, fromMe: key.fromMe === true }
  if (typeof key.participant === 'string') {
    const participant = key.participant.replace(/:\d+@/, '@')
    if (chatJid(participant) && !GROUP_JID.test(participant)) rangeKey.participant = participant
  }
  if (GROUP_JID.test(chat) && !rangeKey.fromMe && !rangeKey.participant) return null
  return { key: rangeKey, timestamp }
}

// One small range anchor per recent chat on this socket. No message bodies,
// history fetches, cross-session lookups, or database writes.
function observeChatClearAnchors(sock, update, now = Date.now()) {
  if (!sock || update?.type !== 'notify' || !Array.isArray(update.messages)) return
  for (const msg of update.messages) {
    if (!Object.keys(msg?.message || {}).some(field => !NON_CHAT_FIELDS.has(field))) continue
    const jid = chatJid(msg?.key?.remoteJid)
    const anchor = toAnchor(msg, jid)
    if (!anchor) continue
    let entries = anchorsBySocket.get(sock)
    if (!entries) anchorsBySocket.set(sock, entries = new Map())
    const prev = entries.get(jid)
    if (prev && now - prev.observedAt <= ANCHOR_TTL_MS && prev.anchor.timestamp > anchor.timestamp) continue
    entries.delete(jid)
    entries.set(jid, { anchor, observedAt: now })
    if (entries.size > MAX_CHATS) entries.delete(entries.keys().next().value)
  }
}

async function resolveTarget(sock, args, here) {
  if (!args || /^here$/i.test(args)) return here
  const jid = chatJid(args)
  if (jid) return jid
  if (/^\+?[0-9 ()-]{7,24}$/.test(args)) {
    const number = args.replace(/\D/g, '')
    return /^\d{7,15}$/.test(number) ? `${number}@s.whatsapp.net` : null
  }
  let url
  try { url = new URL(args) } catch { return null }
  if (url.origin !== 'https://chat.whatsapp.com' || url.username || url.password ||
      !/^\/[A-Za-z0-9_-]{12,48}\/?$/.test(url.pathname) ||
      typeof sock?.groupGetInviteInfo !== 'function') return null
  const info = await sock.groupGetInviteInfo(url.pathname.split('/')[1])
  return typeof info?.id === 'string' && GROUP_JID.test(info.id) ? info.id : null
}

function preSubmitSyncFailure(error) {
  // Locked Baileys throws this exact error before building/sending the
  // patch. Never repeat a clear after an ambiguous network failure.
  return error?.output?.statusCode === 409 && error?.message === 'app-state collection is not synchronized'
}

async function runChatClear(sock, msg, args, ctx, { currentOnly = false, now = Date.now() } = {}) {
  if (ctx?.isOwner !== true) return ctx.reply('❌ This command is for the session owner only.')
  const input = typeof args === 'string' ? args.trim() : ''
  if (/(?:^|\s)keepstarred(?:\s|$)/i.test(input)) {
    return ctx.reply('❌ This WhatsApp library cannot keep starred messages when clearing a chat. Nothing was cleared.')
  }
  if (currentOnly && input && !/^here$/i.test(input)) {
    return ctx.reply('❌ Use .clearchat in the chat you want to clear. Nothing was cleared.')
  }
  const here = chatJid(ctx.jid)
  const current = toAnchor(msg, here)
  if (!current) return ctx.reply('❌ I couldn’t verify the current chat reference. Nothing was cleared.')
  if (typeof sock?.chatModify !== 'function') return ctx.reply('❌ Chat clearing is unavailable on this session.')

  let target
  try {
    target = await resolveTarget(sock, input, here)
  } catch {
    return ctx.reply('❌ I couldn’t verify that group. Run .clear in the group itself. Nothing was cleared.')
  }
  if (!target) return ctx.reply('❌ Use .clear here, a full number, a chat ID, or a WhatsApp group invite.')
  const found = anchorsBySocket.get(sock)?.get(target)
  const fresh = found && found.observedAt <= now && now - found.observedAt <= ANCHOR_TTL_MS
  const anchor = target === here ? current : fresh ? found.anchor : null
  if (!anchor) return ctx.reply('❌ No recent message for that chat on this session. Run .clear in the target chat. Nothing was cleared.')
  if (clearing.has(sock)) return ctx.reply('A chat clear is already in progress on this session.')
  clearing.add(sock)

  // The SDK accepts a typed range. Raw WAMessages use messageTimestamp,
  // while each nested range entry is encoded with the field timestamp.
  const submit = () => sock.chatModify({
    clear: true,
    lastMessages: {
      lastMessageTimestamp: anchor.timestamp,
      messages: [{ key: { ...anchor.key }, timestamp: anchor.timestamp }],
    },
  }, target)
  try {
    try {
      await submit()
    } catch (error) {
      if (!preSubmitSyncFailure(error) || typeof sock.resyncAppState !== 'function') throw error
      // Resync only the collection this command uses, once, using the SDK.
      // Never delete stored keys or force a re-pair from a clear command.
      await sock.resyncAppState(['regular_high'], false)
      await submit()
    }
  } catch (error) {
    if (preSubmitSyncFailure(error) || error?.message === 'App state key not present!') {
      return ctx.reply('❌ This linked session is still syncing. Check WhatsApp on the primary phone before trying again.')
    }
    return ctx.reply('❌ WhatsApp did not confirm the clear request. Check the chat before trying again.')
  } finally {
    clearing.delete(sock)
  }
  return ctx.reply('🧹 WhatsApp accepted the clear request. Check the linked device for sync.')
}

module.exports = { observeChatClearAnchors, runChatClear }
