'use strict'

const axios = require('axios')
const yts = require('yt-search')
const { sharedSongTitleSearch } = require('../lib/song-title-search')
const { sharedCasperSongClient } = require('../lib/xcasper-song')
const { createSongHandler } = require('../lib/song-command')

const { createYTVClient } = require('../lib/ytv-video')
const { poster } = createYTVClient(axios)

const search = sharedSongTitleSearch(axios, yts)
const provider = sharedCasperSongClient(axios)

module.exports = {
  commands: [
    {
      pattern: 'song',
      aliases: ['play', 'audio', 'mp3', 'ytaudio', 'ytmp3', 'gana', 'playaudio', 'melody'],
      fromMe: false,
      desc: 'download YouTube audio (MP3) — .song <name or YouTube link>',
      usage: '.song <song name or YouTube link>',
      type: 'download',
      handler: createSongHandler({
        label: 'SONG',
        command: 'song',
        search,
        fetchPoster: poster,
        fetchMp3: input => provider.fetchMp3(input),
      }),
    },
  ],
}
