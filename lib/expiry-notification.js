'use strict';

function createExpiryNotification({ maxAttempts = 3, retryMs = 10 * 60_000, now = Date.now } = {}) {
    let attempts = 0;
    let retryAt = 0;
    let busy = false;
    let terminal = false;
    return async function notify(send) {
        if (terminal || busy || attempts >= maxAttempts || now() < retryAt) return 'skipped';
        busy = true;
        attempts++;
        try {
            const response = await send();
            if (response?.ok === true) {
                terminal = true;
                return 'delivered';
            }
            const status = response?.status;
            if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
                terminal = true;
                return 'rejected';
            }
            return 'unavailable';
        } catch {
            return 'unavailable';
        } finally {
            retryAt = now() + retryMs;
            busy = false;
        }
    };
}

module.exports = { createExpiryNotification };
