'use strict'

/*
 * AHMED XMD — smart link finder for link-taking commands.
 *
 * Users paste links inside sentences, reply to a message that holds
 * the link, or mix extra words around it. findLink(text, kind) pulls
 * the FIRST link of the requested kind out of any text:
 *   kind 'channel' → invite code of a whatsapp.com/channel/<code> link
 *   kind 'group'   → invite code of a chat.whatsapp.com/<code> link
 *   kind 'url'     → the first http(s) URL (trailing punctuation cut)
 * The scheme (https://) is optional for the WhatsApp links. A link of
 * the WRONG kind never matches, so callers fall through to the next
 * source (args → quoted message → usage error). Returns the invite
 * code (channel/group) or the URL (url), or null when the text holds
 * no link of that kind.
 */

const PATTERNS = {
  channel: /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9]+)/i,
  group: /(?:https?:\/\/)?(?:www\.)?chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]+)/i,
}

function findLink(text, kind) {
  if (!text || typeof text !== 'string') return null
  if (kind === 'url') {
    const m = text.match(/https?:\/\/[^\s]+/i)
    if (!m) return null
    // Cut trailing punctuation that belongs to the sentence, not the URL.
    return m[0].replace(/[)\].,;:!?'"»]+$/, '')
  }
  const re = PATTERNS[kind]
  if (!re) return null
  const m = text.match(re)
  return m ? m[1] : null
}

module.exports = { findLink }
