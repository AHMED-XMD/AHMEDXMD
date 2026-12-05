'use strict'

// Relayed-media visibility fix (2026-12-05, investigation:
// issue-vv-visibility-and-ping-unstick-2026-12-05.md, cause #1).
//
// sendMessage builds content via generateWAMessageContent, which adds
// messageContextInfo.messageSecret (random 32 bytes) whenever a
// reporting token applies. generateWAMessageFromContent adds NO
// messageContextInfo at all, and relayMessage only attaches the
// stanza's <reporting> token when messageContextInfo.messageSecret
// exists — so every raw-relay send went out with no secret and no
// reporting token, while relayMessage still built the deviceSentMessage
// self-sync copy. Result: the bot's own devices always saw the media,
// other participants' clients sometimes never rendered it.
//
// Stamp a fresh secret on any message about to be relayed. Mutates and
// returns the message; an existing secret is kept (never rotated).
const { randomBytes } = require('crypto')

function withMessageSecret(message) {
  if (!message || typeof message !== 'object') return message
  try {
    const ci = message.messageContextInfo || (message.messageContextInfo = {})
    if (!ci.messageSecret) ci.messageSecret = randomBytes(32)
  } catch {}
  return message
}

module.exports = { withMessageSecret }
