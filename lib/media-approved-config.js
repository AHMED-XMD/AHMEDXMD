'use strict'

const SETTINGS = Object.freeze({
  spotify: 'XMD_SPOTIFY_ALLOWED_TRACK_IDS',
  video: 'XMD_YTV_ALLOWED_VIDEO_IDS',
})

function loadSpotifyApprovals() {
  return { has: () => true }
}

function loadVideoApprovals() {
  return { has: () => true }
}

module.exports = { SETTINGS, loadSpotifyApprovals, loadVideoApprovals }
