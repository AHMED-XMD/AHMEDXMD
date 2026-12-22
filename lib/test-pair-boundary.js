'use strict';

const { timingSafeEqual } = require('node:crypto');
const TEST_APP = 'ahmedxmd-test1';
const actions = new Set(['start', 'status', 'qr', 'logout']);
const noCache = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const error = (status) => ({ status, headers: noCache, body: { error: status === 403 ? 'forbidden' : 'unavailable' } });
const ok = (body) => ({ status: 200, headers: noCache, body });

function authorized(header, token) {
    if (typeof token !== 'string' || !/^\S{32,512}$/.test(token) ||
        typeof header !== 'string' || header.length > 519) return false;
    const expected = Buffer.from(`Bearer ${token}`);
    const actual = Buffer.from(header);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function validAttempt(body) {
    return body && typeof body === 'object' && !Array.isArray(body) &&
        Object.keys(body).length === 4 && body.host === TEST_APP &&
        typeof body.attemptId === 'string' && /^[A-Za-z0-9_-]{32}$/.test(body.attemptId) &&
        (body.mode === 'qr' || body.mode === 'code') &&
        (body.number === null ? body.mode === 'qr' :
            typeof body.number === 'string' && /^[0-9]{7,15}$/.test(body.number));
}

/**
 * Server-to-server TEST contract, without a legacy storage fallback.
 * A provider adapter MUST bind starts to a fresh attempt. It may report a link
 * only after durable provider confirmation. It must authorize and consume a
 * logout in the same durable operation that fences the current generation.
 * A number lookup, already_connected, or check-then-delete are not adapters.
 */
function createTestPairBoundary({ enabled, appName, getToken, adapter } = {}) {
    const ready = enabled === true && appName === TEST_APP && adapter &&
        ['startFresh', 'readAttempt', 'readAttemptQr', 'logoutCurrentAttemptAtomically']
            .every((method) => typeof adapter[method] === 'function');
    return async function handle({ method, action, authorization, body }) {
        if (!ready || method !== 'POST' || !actions.has(action)) return error(404);
        try {
            if (!authorized(authorization, getToken?.())) return error(403);
            if (!validAttempt(body)) return error(400);
            const attempt = { attemptId: body.attemptId, host: body.host, number: body.number, mode: body.mode };
            if (action === 'start') {
                const result = await adapter.startFresh(attempt);
                if (result?.outcome === 'busy' || result?.outcome === 'already_connected') return error(409);
                if (result?.outcome !== 'started' || result.mode !== attempt.mode) return error(503);
                if (attempt.mode === 'code') {
                    if (typeof result.code !== 'string' || !/^[A-Za-z0-9-]{4,24}$/.test(result.code)) return error(503);
                    return ok({ outcome: 'started', mode: attempt.mode, code: result.code });
                }
                return ok({ outcome: 'started', mode: attempt.mode });
            }
            if (action === 'status') {
                const result = await adapter.readAttempt(attempt);
                if (!['pending', 'linked', 'expired'].includes(result?.outcome)) return error(404);
                return ok({ outcome: result.outcome });
            }
            if (action === 'qr') {
                if (attempt.mode !== 'qr') return error(404);
                const image = await adapter.readAttemptQr(attempt);
                if (!Buffer.isBuffer(image) || image.length <= 8 || image.length > 128 * 1024 ||
                    image.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return error(404);
                return { status: 200, headers: { ...noCache, 'Content-Type': 'image/png' }, body: image };
            }
            const result = await adapter.logoutCurrentAttemptAtomically(attempt);
            if (result?.outcome !== 'logged_out') return error(409);
            return ok({ outcome: 'logged_out' });
        } catch {
            return error(503);
        }
    };
}

module.exports = { TEST_APP, createTestPairBoundary };
