// QR promotion claim retry (2026-12-18): a DB pool timeout during
// claim must read as 'unknown' (retry), never as 'other host owns it'
// (abort). Aborting on timeout left a good QR scan half-paired:
// WhatsApp linked, bot never started, website never showed connected.
// Retries only on 'unknown'; 'owned' and 'other' are final answers.
async function claimWithRetry(claimStateFn, opts = {}) {
    const deadlineMs = opts.deadlineMs || 90000;
    const sleep = opts.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const now = opts.now || (() => Date.now());
    const started = now();
    let attempt = 0;
    let state = 'unknown';
    while (true) {
        attempt += 1;
        try { state = await claimStateFn(); } catch (e) { state = 'unknown'; }
        if (state === 'owned' || state === 'other') return { state, attempts: attempt };
        if (now() - started >= deadlineMs) return { state: 'unknown', attempts: attempt };
        const backoff = Math.min(2000 * attempt, 8000);
        await sleep(Math.min(backoff, Math.max(0, deadlineMs - (now() - started))));
    }
}

module.exports = { claimWithRetry };
