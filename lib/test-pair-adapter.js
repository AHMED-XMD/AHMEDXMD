'use strict';
// TEST pair adapter: binds an attempt to a fresh generation only.
// Callbacks injected from main.js do the real pairing work.
function createTestPairAdapter({ dbsession, startCode, startQr, readStatus, readQr, logout }) {
  const attempts = new Map(); // attemptId -> {number,mode,generation,createdAt}
  const TTL = 10 * 60 * 1000;
  function prune() { const now = Date.now(); for (const [k, v] of attempts) if (now - v.createdAt > TTL) attempts.delete(k); }
  return {
    async startFresh(attempt) {
      prune();
      if (attempts.has(attempt.attemptId)) return { outcome: 'busy' };
      const number = attempt.number;
      if (number && dbsession.currentGeneration(number)) return { outcome: 'already_connected' };
      const generation = attempt.attemptId;
      if (number) dbsession.reserveGeneration(number, generation);
      attempts.set(attempt.attemptId, { number, mode: attempt.mode, generation, createdAt: Date.now() });
      try {
        if (attempt.mode === 'code') {
          const code = await startCode(number);
          if (!code) throw new Error('no_code');
          return { outcome: 'started', mode: 'code', code };
        }
        await startQr(attempt.attemptId, number);
        return { outcome: 'started', mode: 'qr' };
      } catch (e) {
        attempts.delete(attempt.attemptId);
        if (number) await dbsession.consumeGenerationAtomically(number, generation).catch(() => {});
        throw e;
      }
    },
    async readAttempt(attempt) {
      prune();
      const a = attempts.get(attempt.attemptId);
      if (!a || a.mode !== attempt.mode) return null;
      if (a.number && attempt.number && a.number !== attempt.number) return null;
      const st = await readStatus(a, attempt);
      return { outcome: st };
    },
    async readAttemptQr(attempt) {
      const a = attempts.get(attempt.attemptId);
      if (!a || a.mode !== 'qr') return null;
      return readQr(a, attempt);
    },
    async logoutCurrentAttemptAtomically(attempt) {
      const a = attempts.get(attempt.attemptId);
      if (!a) return { outcome: 'unknown' };
      const number = a.number || attempt.number;
      if (!number) return { outcome: 'unknown' };
      const consumed = await dbsession.consumeGenerationAtomically(number, a.generation);
      if (!consumed) return { outcome: 'stale' };
      attempts.delete(attempt.attemptId);
      await logout(number);
      return { outcome: 'logged_out' };
    },
    _attempts: attempts,
  };
}
module.exports = { createTestPairAdapter };
