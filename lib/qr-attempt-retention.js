'use strict';

const QR_RESULT_RETENTION_MS = 5 * 60 * 1000;

// Leave a lightweight, short-lived result for clients already polling status.
function createQrAttemptRetention(attempts, { setTimer = setTimeout, clearTimer = clearTimeout, retentionMs = QR_RESULT_RETENTION_MS } = {}) {
    function finish(id, status) {
        const entry = attempts.get(id);
        if (!entry || entry.terminal) return false;
        entry.status = status;
        entry.phase = status;
        entry.terminal = true;
        entry.qr = null;
        entry.conn = null;
        entry.expire = null;
        if (entry.expiryTimer != null) clearTimer(entry.expiryTimer);
        entry.expiryTimer = null;
        const forget = setTimer(() => {
            if (attempts.get(id) === entry) attempts.delete(id);
        }, retentionMs);
        forget?.unref?.();
        return true;
    }

    function image(id) {
        const entry = attempts.get(id);
        return entry && !entry.terminal ? entry.qr : null;
    }

    return { finish, image };
}

module.exports = { createQrAttemptRetention };
