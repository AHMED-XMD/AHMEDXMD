// ============================================================
// AHMED XMD — lib/anticall.js
// ============================================================
// ============================================
// AHMED XMD ANTI-CALL HANDLER
// 👑 Developer: AHMED X
// 🔥 Auto reject incoming calls
// ============================================

const config = require('../settings');

/**
 * 📵 Register Anti-Call handler
 * @param {Object} sock - WhatsApp socket
 */
function registerAntiCall(sock) {
    if (!sock) return;

    sock.ev.on('call', async (calls) => {
        try {
            // ── Check if anti-call is enabled ──
            if (config.ANTI_CALL !== 'true') return;

            for (const call of calls) {
                if (call.status !== 'offer') continue;

                // ── Reject call ──
                try {
                    await sock.rejectCall(call.id, call.from);
                    console.log(`[AntiCall] Rejected call from ${call.from}`);
                } catch (e) {
                    console.error('[AntiCall] Reject error:', e.message);
                }

                // Silent by owner's order (2026-11-26): the call is cut
                // with NO message to the caller.
            }
        } catch (error) {
            console.error('[AntiCall] Error:', error.message);
        }
    });

    console.log('📵 ANTI-CALL handler registered!');
}

module.exports = { registerAntiCall };
