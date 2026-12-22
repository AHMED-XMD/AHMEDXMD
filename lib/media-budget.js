'use strict';

const MiB = 1024 * 1024;

class MediaBudgetError extends Error {
  constructor(code) {
    super(code);
    this.name = 'MediaBudgetError';
    this.code = code;
  }
}

// Reserve before allocating or doing network/decoder work. No queued payloads:
// a full host fails soft, and text commands never use this lane.
function createMediaLane(maxActive = 1) {
  const activeSessions = new Set();
  return async function runMediaJob(sessionId, work) {
    if (activeSessions.size >= maxActive || activeSessions.has(sessionId)) {
      throw new MediaBudgetError('MEDIA_BUSY');
    }
    activeSessions.add(sessionId);
    try {
      return await work();
    } finally {
      activeSessions.delete(sessionId);
    }
  };
}

const runMediaJob = createMediaLane();
const mediaSessionId = (socket) => String(socket?.user?.id || '').split('@')[0].split(':')[0];

// Baileys receives options.signal as the HTTP request's abort signal. Only
// return data after a clean stream end, including Baileys integrity checks.
async function downloadMediaBounded(getStream, { byteLimit = 20 * MiB, fileLength, timeoutMs = 30000 } = {}) {
  if (Number(fileLength) > byteLimit) throw new MediaBudgetError('MEDIA_TOO_LARGE');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  let stream;
  try {
    stream = await getStream(controller.signal);
    if (controller.signal.aborted) throw new MediaBudgetError('MEDIA_TIMEOUT');
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
      if (controller.signal.aborted) throw new MediaBudgetError('MEDIA_TIMEOUT');
      size += chunk.length;
      if (size > byteLimit) throw new MediaBudgetError('MEDIA_TOO_LARGE');
      chunks.push(chunk);
    }
    if (controller.signal.aborted) throw new MediaBudgetError('MEDIA_TIMEOUT');
    return size ? Buffer.concat(chunks, size) : null;
  } catch (error) {
    const timedOut = controller.signal.aborted;
    controller.abort();
    if (stream && !stream.destroyed) stream.destroy();
    if (timedOut) throw new MediaBudgetError('MEDIA_TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { MiB, MediaBudgetError, createMediaLane, runMediaJob, mediaSessionId, downloadMediaBounded };
