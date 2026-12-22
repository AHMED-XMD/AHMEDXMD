'use strict'

/*
 * AHMED XMD — .forward target parsing (TEST BUILD, 2026-12-11).
 *
 * Levanter's .forward takes raw JIDs only. Ours is easier: a plain
 * number becomes a DM JID, and full JIDs (DM / group / newsletter /
 * lid) pass through validated. Bounded: at most MAX_TARGETS chats
 * per command so one command can never become a broadcast blast.
 */

const MAX_TARGETS = 10

function parseForwardTargets(args) {
  const tokens = String(args || '')
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const jids = []
  const invalid = []
  for (const token of tokens) {
    let jid = null
    if (token.includes('@')) {
      const [user, server] = token.split('@')
      if (server === 's.whatsapp.net' && /^\d{7,15}$/.test(user)) jid = token
      else if (server === 'g.us' && /^\d{10,25}(-\d{6,15})?$/.test(user)) jid = token
      else if (server === 'newsletter' && /^120363\d{6,15}$/.test(user)) jid = token
      else if (server === 'lid' && /^\d{10,20}$/.test(user)) jid = token
    } else {
      const num = token.replace(/^\+/, '').replace(/\D/g, '')
      if (/^\d{7,15}$/.test(num)) jid = `${num}@s.whatsapp.net`
    }
    if (jid) {
      if (!jids.includes(jid)) jids.push(jid)
    } else {
      invalid.push(token)
    }
  }
  return { jids: jids.slice(0, MAX_TARGETS), invalid, capped: jids.length > MAX_TARGETS }
}

module.exports = { parseForwardTargets, MAX_TARGETS }
