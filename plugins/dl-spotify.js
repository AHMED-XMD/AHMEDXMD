'use strict'

const { xmd } = require('../xmd')
const axios = require('axios')
const { createSongHandler } = require('../lib/song-command')
const { createSpotifyClient } = require('../lib/xcasper-spotify')

const { loadSpotifyApprovals } = require('../lib/media-approved-config')
const allowed = loadSpotifyApprovals(process.env)
const provider = createSpotifyClient(axios, allowed)
const handle = createSongHandler({
  label: 'SPOTIFY', command: 'spotify', search: provider.search,
  fetchPoster: provider.fetchPoster, fetchMp3: provider.fetchMp3, allowTrack: id => allowed.has(id),
  usage: 'Usage: .spotify <song name or Spotify track link>',
})

xmd({
  pattern: 'spotify',
  alias: ['spoti', 'spdl', 'songsearch', 'music'],
  desc: 'Search and download a song as audio',
  category: 'download',
  react: '🎵',
  filename: __filename,
}, async (conn, mek, _message, { from, reply, text }) => handle(conn, mek, text, { jid: from, reply }))
