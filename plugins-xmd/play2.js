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
      pattern: 'play2',
      aliases: [],
      fromMe: false,
      desc: 'download YouTube audio (MP3) — .play2 <name or YouTube link>',
      usage: '.play2 <song name or YouTube link>',
      type: 'download',
      handler: createSongHandler({
        label: 'PLAY2',
        command: 'play2',
        search,
        fetchPoster: poster,
        fetchMp3: input => provider.fetchMp3(input),
      }),
    },
  ],
}
