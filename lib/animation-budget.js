'use strict';

function animationPlan(meta) {
  if (!meta || meta.format !== 'webp') return null;
  const { width, pageHeight, pages } = meta;
  if (![width, pageHeight, pages].every((n) => Number.isSafeInteger(n) && n > 0)) return null;
  if (pages <= 1 || width > 2048 || pageHeight > 2048) return null;
  const frameCount = Math.min(pages, 150, Math.floor(16_000_000 / (width * pageHeight)));
  return frameCount >= 2 ? { width, pageHeight, frameCount } : null;
}
module.exports = { animationPlan };
