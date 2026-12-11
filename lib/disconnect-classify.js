'use strict'

/*
 * AHMED XMD — disconnect classification (logout → re-pair fix,
 * 2026-12-11, Ahmed's urgent report: every user who logs out and
 * pairs again gets "connected but could not confirm" and the new
 * bot logs out).
 *
 * ROOT CAUSE: when a user removes the linked device on their phone,
 * WhatsApp closes the socket with a <stream:error> whose child is
 * <conflict type="device_removed">. Baileys (7.0.1 live and 7.2.0
 * test alike) surfaces that as Boom "Stream Errored (conflict)"
 * with error.data = { tag: 'conflict', attrs: { type:
 * 'device_removed' } } and statusCode 401. The old close handler
 * tested /conflict/i FIRST, so a confirmed phone logout was filed
 * as a mere 'conflict': creds and the host claim were preserved,
 * nothing was wiped. On re-pair the dead creds then blocked every
 * route — code pairing restored the corpse ("reconnecting", no
 * code), and QR pairing on any other host hit the hasStored guard
 * and logged the brand-new scan out while the site reported
 * "connected" and then failed its confirmation check.
 *
 * Order matters: an explicit device_removed / logged-out signal
 * is a CONFIRMED logout and must win over the word "conflict" in
 * the same payload. Only a replaced/conflict without a removal
 * signal is a conflict (another socket owns the session — preserve
 * everything). Any other 401 stays ambiguous (auth_error — data
 * preserved, retry forever; wipe only on confirmed logout).
 */
function disconnectType(errorData) {
  return (
    (errorData && errorData.attrs && errorData.attrs.type) ||
    (errorData && errorData.type) ||
    ''
  )
}

function classifyDisconnect(statusCode, errorMessage, errorData) {
  const type = disconnectType(errorData)
  let blob = String(errorMessage || '')
  try {
    if (errorData) blob += ' ' + (typeof errorData === 'string' ? errorData : JSON.stringify(errorData))
  } catch (e) {}
  const replaced = type === 'replaced' || /connectionReplaced/i.test(blob)
  // Round 4 (2026-12-11): wipe ONLY on the exact device_removed
  // payload type. The old blob regex (/logged?out|unlink/) could
  // turn an ambiguous conflict into a full data wipe — Ahmed's
  // rule is data uday sirf confirmed logout par. Anything else
  // conflict-shaped preserves the session; explicit re-pair
  // replaces the corpse.
  const explicitLogout = !replaced && type === 'device_removed'
  if (explicitLogout) return 'explicit_logout'
  if (statusCode === 440 || replaced || /conflict/i.test(blob)) return 'conflict'
  if (statusCode === 401 || /401/.test(blob)) return 'auth_error'
  return 'other'
}

module.exports = { classifyDisconnect, disconnectType }
