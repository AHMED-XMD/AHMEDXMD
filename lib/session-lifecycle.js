'use strict';

function createSessionLocks() {
    const active = new Map();
    return {
        acquire(number) {
            if (active.has(number)) return null;
            const owner = Symbol();
            active.set(number, owner);
            return () => {
                if (active.get(number) === owner) active.delete(number);
            };
        },
    };
}

function hasRegisteredAuth(creds) {
    return !!(creds && (creds.registered || (creds.me && creds.account)));
}

function isSocketConnected(socket, status) {
    return status === 'connected' && socket?.ws?.isOpen === true;
}

function classifyPairStart({ existing, status, ageMs, explicitlyRequested }) {
    if (!existing) return 'start';
    if (isSocketConnected(existing, status)) return 'already_connected';
    if (status === 'connected') {
        return existing.ws?.isClosed === true ? 'recover_stale' : 'connection_in_progress';
    }
    if (hasRegisteredAuth(existing.authState?.creds)) return 'connection_in_progress';
    return explicitlyRequested && ageMs > 30_000 ? 'cleanup_attempt' : 'connection_in_progress';
}

function mayRestore(row, hostId) {
    return !!row && row.host_id === hostId && row.status !== 'paused';
}

function mayReplaceStoredAuth(status, explicit) {
    return !!explicit && ['auth_error', 'number_mismatch'].includes(status);
}

async function runBounded(items, count, task) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            await task(items[index], index);
        }
    }));
}

module.exports = { createSessionLocks, hasRegisteredAuth, isSocketConnected, classifyPairStart, mayRestore, mayReplaceStoredAuth, runBounded };
