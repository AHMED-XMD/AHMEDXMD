'use strict'

/*
 * AHMED XMD — native sticker reaction sender (shared).
 *
 * Extracted 2026-12-15 (TEST) from plugins-xmd/stickerreact.js so
 * the auto sticker react engine in lib/xmd-features.js can reuse
 * the exact same send path without a circular require.
 *
 * A native sticker reaction is a plain stickerMessage whose
 * messageContextInfo.messageAssociation = { associationType:
 * STICKER_ANNOTATION (11), parentMessageKey: <target> } — the
 * shape Baileys 7.2.1 itself builds for
 * sendMessage(jid, { sticker, association: { type:
 * 'STICKER_ANNOTATION', parent } }) (associateMessage in
 * Socket/messages-send.js: association goes on the child message
 * directly, NO associatedChildMessage wrapper — that wrapper is
 * only for HD dual-upload, and clients silently skip/ignore a
 * sticker reaction wrapped in it; that was the 2026-12-15
 * "Nhi chla" bug). Baileys Types/MessageAssociation.js documents
 * type 11 as "A sticker annotating or reacting to a message.
 * WhatsApp Web receives this type only" — phones send it, and
 * rendering still depends on the receiving app version (sticker
 * reactions roll out from Android beta 2.26.46.5).
 */

const {
  generateWAMessageContent,
  generateWAMessageFromContent,
  proto,
} = require('@whiskeysockets/baileys')
const { withMessageSecret } = require('./relay-secret')

const digits = (jid) => String(jid || '').split('@')[0].split(':')[0].replace(/\D/g, '')

function parentKeyFor(sock, chatJid, target) {
  const key = (target && target.key) || {}
  const participant = key.participant || undefined
  let fromMe
  if (typeof key.fromMe === 'boolean') {
    fromMe = key.fromMe
  } else if (participant) {
    // Participant may be the bot's LID, not its phone number —
    // comparing only against sock.user.id marked the owner's own
    // messages fromMe:false and clients could not match the
    // parent. Compare against both forms.
    const p = digits(participant)
    const meForms = [
      digits(sock && sock.user && sock.user.id),
      digits(sock && sock.user && sock.user.lid),
    ].filter(Boolean)
    fromMe = meForms.includes(p)
  }
  const parent = { remoteJid: chatJid, id: key.id }
  if (participant) parent.participant = participant
  if (fromMe !== undefined) parent.fromMe = fromMe
  return parent
}

// Upload + encrypt the sticker once. The returned content can be
// reused for many reactions (auto sticker react caches it per
// number so a busy group does not re-upload the same sticker for
// every message — lightweight rule).
async function prepareStickerContent(sock, buffer, isAnimated) {
  const stickerContent = await generateWAMessageContent(
    { sticker: buffer, isAnimated: !!isAnimated },
    { upload: sock.waUploadToServer }
  )
  if (!stickerContent || !stickerContent.stickerMessage) {
    throw new Error('sticker preparation failed')
  }
  return stickerContent
}

async function sendNativeStickerReaction(sock, chatJid, target, buffer, isAnimated, preparedContent) {
  const stickerContent = preparedContent || (await prepareStickerContent(sock, buffer, isAnimated))
  const associationType =
    (proto &&
      proto.MessageAssociation &&
      proto.MessageAssociation.AssociationType &&
      proto.MessageAssociation.AssociationType.STICKER_ANNOTATION) ||
    11
  // Baileys' own association shape: stickerMessage at top level,
  // association inside messageContextInfo, no wrapper. Spread so
  // the cached prepared content is never mutated between sends.
  const content = {
    ...stickerContent,
    messageContextInfo: {
      ...(stickerContent.messageContextInfo || {}),
      messageAssociation: {
        associationType,
        parentMessageKey: parentKeyFor(sock, chatJid, target),
      },
    },
  }
  const waMsg = generateWAMessageFromContent(chatJid, content, {
    userJid: sock.user.id,
  })
  withMessageSecret(waMsg.message)
  await sock.relayMessage(chatJid, waMsg.message, { messageId: waMsg.key.id })
  return waMsg
}

module.exports = { parentKeyFor, prepareStickerContent, sendNativeStickerReaction }
