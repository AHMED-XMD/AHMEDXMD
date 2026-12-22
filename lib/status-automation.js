'use strict';

// Use only ordinary status receipts/replies on the current session, and
// only after its persisted settings have loaded in the caller.
async function runStatusAutomation(conn, facade, msg) {
  const key = msg?.key
  if (facade.sock !== conn || conn.ws?.isOpen !== true || !key?.id || !key.participant || key.fromMe ||
      key.remoteJid !== 'status@broadcast' || !msg.message || msg.message.protocolMessage) return
  if (facade.settings.autoStatusViewOptIn === true) {
    try { await conn.readMessages([key]) } catch {}
  }
  if (facade.sock === conn && conn.ws?.isOpen === true && facade.settings.autoStatusReply === true) {
    const supplied = facade.settings.autoStatusReplyText
    const text = typeof supplied === 'string' && supplied.trim() ? supplied : '❤️ Nice status!'
    try { await conn.sendMessage(key.participant, { text }, { quoted: msg }) } catch {}
  }
}

module.exports = { runStatusAutomation }
