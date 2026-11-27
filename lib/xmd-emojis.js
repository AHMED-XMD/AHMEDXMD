'use strict'

// Ahmed's reaction list (given by him 2026-11-24, deduped in his
// order) — ONE shared source for auto-react and channel reacts.
// Always rotated one by one in order, never random, so consecutive
// reactions do not repeat. 😶‍🌫️ is a single ZWJ-sequence entry.
const AHMED_REACT_EMOJIS = [
  '😁', '😆', '😅', '😂', '🥹', '🤣', '🥲', '☺️', '😇', '🙂',
  '🙃', '😘', '😉', '😙', '🥸', '🤓', '😜', '🙁', '😞', '☹️',
  '😣', '🥳', '😫', '😖', '😒', '😢', '🤯', '😤', '🥵', '🥶',
  '🫢', '😰', '🤔', '🫤', '😑', '🫨', '🙄', '🤫', '🤥', '😶',
  '🫥', '😶‍🌫️',
]

module.exports = { AHMED_REACT_EMOJIS }
