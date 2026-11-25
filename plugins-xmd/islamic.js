'use strict'

/*
 * AHMED XMD — Islamic commands plugin.
 * .ayat / .pray / .hijri use the free no-key AlQuran Cloud and
 * Aladhan APIs. .dua and .hadith are offline curated lists (authentic
 * duas with their sources, well-known hadith with narrator/source),
 * so they work even when every API is down. Every handler is wrapped
 * in the never-silent `safe` guard: a failure becomes a ❌ reply,
 * never silence.
 */

async function fetchJson(url, timeout = 15000) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), timeout)
  try {
    const res = await fetch(url, { signal: ctrl.signal })
    if (!res.ok) throw new Error(`http ${res.status}`)
    return await res.json()
  } finally {
    clearTimeout(t)
  }
}

const safe = (fn) => async (sock, msg, args, ctx) => {
  try {
    await fn(sock, msg, args, ctx)
  } catch {
    await ctx.reply('❌ Something went wrong — please try again.').catch(() => {})
  }
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)]

const FAIL = '❌ That service is not responding right now. Try again in a bit.'

/* ---------------- offline duas (Arabic + meaning + source) ---------------- */
const DUAS = [
  { ar: 'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً وَقِنَا عَذَابَ النَّارِ', en: 'Our Lord, give us good in this world and good in the Hereafter, and shield us from the punishment of the Fire.', src: 'Quran 2:201' },
  { ar: 'رَبَّنَا ظَلَمْنَا أَنفُسَنَا وَإِن لَّمْ تَغْفِرْ لَنَا وَتَرْحَمْنَا لَنَكُونَنَّ مِنَ الْخَاسِرِينَ', en: 'Our Lord, we have wronged ourselves, and if You do not forgive us and have mercy upon us, we will surely be among the losers.', src: 'Quran 7:23' },
  { ar: 'لَّا إِلَٰهَ إِلَّا أَنتَ سُبْحَانَكَ إِنِّي كُنتُ مِنَ الظَّالِمِينَ', en: 'There is no deity but You; glory be to You. Indeed, I have been of the wrongdoers.', src: 'Quran 21:87 — dua of Yunus (AS)' },
  { ar: 'حَسْبُنَا اللَّهُ وَنِعْمَ الْوَكِيلُ', en: 'Allah is sufficient for us, and He is the best Disposer of affairs.', src: 'Quran 3:173' },
  { ar: 'رَبِّ اشْرَحْ لِي صَدْرِي وَيَسِّرْ لِي أَمْرِي', en: 'My Lord, expand for me my chest and ease for me my task.', src: 'Quran 20:25-26 — dua of Musa (AS)' },
  { ar: 'رَبِّ زِدْنِي عِلْمًا', en: 'My Lord, increase me in knowledge.', src: 'Quran 20:114' },
  { ar: 'رَبِّ اغْفِرْ لِي وَلِوَالِدَيَّ', en: 'My Lord, forgive me and my parents.', src: 'Quran 71:28' },
  { ar: 'رَبِّ ارْحَمْهُمَا كَمَا رَبَّيَانِي صَغِيرًا', en: 'My Lord, have mercy upon them (my parents) as they brought me up when I was small.', src: 'Quran 17:24' },
  { ar: 'اللَّهُمَّ إِنَّكَ عَفُوٌّ تُحِبُّ الْعَفْوَ فَاعْفُ عَنِّي', en: 'O Allah, You are Pardoning and You love pardon, so pardon me.', src: 'Tirmidhi' },
  { ar: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ عِلْمًا نَافِعًا وَرِزْقًا طَيِّبًا وَعَمَلًا مُتَقَبَّلًا', en: 'O Allah, I ask You for beneficial knowledge, pure provision, and deeds that are accepted.', src: 'Ibn Majah' },
  { ar: 'اللَّهُمَّ أَعِنِّي عَلَى ذِكْرِكَ وَشُكْرِكَ وَحُسْنِ عِبَادَتِكَ', en: 'O Allah, help me to remember You, to thank You, and to worship You excellently.', src: 'Abu Dawud' },
  { ar: 'يَا مُقَلِّبَ الْقُلُوبِ ثَبِّتْ قَلْبِي عَلَى دِينِكَ', en: 'O Turner of hearts, keep my heart firm upon Your religion.', src: 'Tirmidhi' },
  { ar: 'اللَّهُمَّ إِنِّي أَعُوذُ بِكَ مِنْ عِلْمٍ لَا يَنْفَعُ وَمِنْ قَلْبٍ لَا يَخْشَعُ وَمِنْ نَفْسٍ لَا تَشْبَعُ وَمِنْ دَعْوَةٍ لَا يُسْتَجَابُ لَهَا', en: 'O Allah, I seek refuge in You from knowledge that brings no benefit, a heart that does not humble itself, a soul that is never satisfied, and a supplication that is not answered.', src: 'Muslim' },
  { ar: 'اللَّهُمَّ آتِ نَفْسِي تَقْوَاهَا وَزَكِّهَا أَنْتَ خَيْرُ مَنْ زَكَّاهَا', en: 'O Allah, grant my soul its piety and purify it, for You are the best to purify it.', src: 'Muslim' },
  { ar: 'رَبَّنَا تَقَبَّلْ مِنَّا إِنَّكَ أَنتَ السَّمِيعُ الْعَلِيمُ', en: 'Our Lord, accept this from us. Indeed, You are the All-Hearing, the All-Knowing.', src: 'Quran 2:127' },
  { ar: 'رَبِّ هَبْ لِي مِن لَّدُنكَ ذُرِّيَّةً طَيِّبَةً إِنَّكَ سَمِيعُ الدُّعَاءِ', en: 'My Lord, grant me from Yourself a good offspring. Indeed, You are the Hearer of supplication.', src: 'Quran 3:38' },
  { ar: 'اللَّهُمَّ إِنِّي أَسْأَلُكَ الْعَافِيَةَ فِي الدُّنْيَا وَالْآخِرَةِ', en: 'O Allah, I ask You for well-being in this world and in the Hereafter.', src: 'Ibn Majah' },
  { ar: 'رَبَّنَا أَفْرِغْ عَلَيْنَا صَبْرًا وَثَبِّتْ أَقْدَامَنَا', en: 'Our Lord, pour upon us patience and plant firmly our feet.', src: 'Quran 2:250' },
  { ar: 'اللَّهُمَّ اغْفِرْ لِي ذَنْبِي كُلَّهُ دِقَّهُ وَجِلَّهُ وَأَوَّلَهُ وَآخِرَهُ وَعَلَانِيَتَهُ وَسِرَّهُ', en: 'O Allah, forgive me all my sins — the small and the great, the first and the last, the open and the secret.', src: 'Muslim' },
  { ar: 'رَبِّ إِنِّي لِمَا أَنزَلْتَ إِلَيَّ مِنْ خَيْرٍ فَقِيرٌ', en: 'My Lord, indeed I am in need of whatever good You send down to me.', src: 'Quran 28:24' },
]

/* ---------------- offline hadith (text + source) ---------------- */
const HADITH = [
  { text: 'Actions are but by intentions, and every person shall have only that which he intended.', src: 'Bukhari & Muslim' },
  { text: 'None of you truly believes until he loves for his brother what he loves for himself.', src: 'Bukhari & Muslim' },
  { text: 'Purity is half of faith, and Alhamdulillah (praise be to Allah) fills the scale.', src: 'Muslim' },
  { text: 'The best among you are those who learn the Qur\u2019an and teach it.', src: 'Bukhari' },
  { text: 'Whoever believes in Allah and the Last Day, let him speak good or remain silent.', src: 'Bukhari & Muslim' },
  { text: 'Make things easy and do not make them difficult; give glad tidings and do not repel people.', src: 'Bukhari & Muslim' },
  { text: 'The most beloved deeds to Allah are those done most consistently, even if they are small.', src: 'Bukhari & Muslim' },
  { text: 'He who does not show mercy to others will not be shown mercy.', src: 'Bukhari & Muslim' },
  { text: 'The strong is not the one who overcomes people by wrestling; the strong is the one who controls himself when angry.', src: 'Bukhari & Muslim' },
  { text: 'Allah is Gentle and loves gentleness in all things.', src: 'Bukhari & Muslim' },
  { text: 'Do not envy one another, do not hate one another, and be, O servants of Allah, brothers.', src: 'Muslim' },
  { text: 'The upper hand is better than the lower hand — the upper hand gives, and the lower hand takes.', src: 'Bukhari & Muslim' },
  { text: 'Seven will be shaded by Allah on the Day when there is no shade but His, among them a just ruler and a youth who grew up in the worship of Allah.', src: 'Bukhari & Muslim' },
  { text: 'Whoever builds a mosque for Allah, Allah will build for him a house in Paradise.', src: 'Bukhari & Muslim' },
  { text: 'Seeking knowledge is an obligation upon every Muslim.', src: 'Ibn Majah' },
  { text: 'A Muslim is the one from whose tongue and hand other Muslims are safe.', src: 'Bukhari & Muslim' },
  { text: 'The most complete of the believers in faith are those with the best character.', src: 'Tirmidhi' },
  { text: 'Feed the hungry, visit the sick, and free the captive.', src: 'Bukhari' },
  { text: 'Allah does not look at your bodies or your forms; He looks at your hearts and your deeds.', src: 'Muslim' },
  { text: 'Whoever removes a worldly grief from a believer, Allah will remove from him one of the griefs of the Day of Resurrection.', src: 'Muslim' },
  { text: 'The best of you is the one who is best to his family, and I am the best of you to my family.', src: 'Tirmidhi' },
  { text: 'Richness is not having many possessions; true richness is the contentment of the soul.', src: 'Bukhari & Muslim' },
  { text: 'When a person dies, his deeds end except for three: ongoing charity, knowledge that benefits others, or a righteous child who prays for him.', src: 'Muslim' },
  { text: 'The Prophet ﷺ was asked, "Which deed is most beloved to Allah?" He said: "Prayer offered at its proper time."', src: 'Bukhari & Muslim' },
  { text: 'The most beloved places to Allah are the mosques, and the most disliked places to Allah are the markets.', src: 'Muslim' },
]

module.exports = {
  // Exposed for local tests only — the plugin loader ignores this key.
  _internals: { DUAS, HADITH },
  commands: [
    {
      pattern: 'ayat',
      fromMe: false,
      desc: 'random Quran ayat with translation',
      usage: '.ayat',
      type: 'islamic',
      handler: safe(async (sock, msg, args, ctx) => {
        const n = 1 + Math.floor(Math.random() * 6236)
        try {
          const d = await fetchJson(
            `https://api.alquran.cloud/v1/ayah/${n}/editions/quran-uthmani,en.asad`
          )
          const ar = Array.isArray(d?.data) ? d.data[0] : null
          const en = Array.isArray(d?.data) ? d.data[1] : null
          if (!ar?.text || !en?.text) throw new Error('bad shape')
          const surah = ar.surah || {}
          await ctx.reply(
            `┌─── ❖ *𝐀𝐘𝐀𝐓* ❖ ───┐\n${ar.text}\n\n│ 📖 ${en.text}\n│ ◦ *Surah ${surah.englishName || ''} — Ayah ${ar.numberInSurah}*\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        } catch {
          await ctx.reply(FAIL)
        }
      }),
    },
    {
      pattern: 'dua',
      fromMe: false,
      desc: 'a dua from the Quran & Sunnah',
      usage: '.dua',
      type: 'islamic',
      handler: safe(async (sock, msg, args, ctx) => {
        const d = pick(DUAS)
        await ctx.reply(
          `┌─── ❖ *𝐃𝐔𝐀* ❖ ───┐\n${d.ar}\n\n│ 📖 ${d.en}\n│ ◦ *Source:* ${d.src}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      }),
    },
    {
      pattern: 'hadith',
      fromMe: false,
      desc: 'a hadith of the Prophet ﷺ',
      usage: '.hadith',
      type: 'islamic',
      handler: safe(async (sock, msg, args, ctx) => {
        const h = pick(HADITH)
        await ctx.reply(
          `┌─── ❖ *𝐇𝐀𝐃𝐈𝐓𝐇* ❖ ───┐\n│ 📜 "${h.text}"\n│ ◦ *Source:* ${h.src}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      }),
    },
    {
      pattern: 'pray',
      fromMe: false,
      desc: 'prayer times for a city. .pray Karachi',
      usage: '.pray <city> — e.g. .pray Karachi',
      type: 'islamic',
      handler: safe(async (sock, msg, args, ctx) => {
        const city = (args || '').trim()
        if (!city) return ctx.reply('❌ *Use:* .pray <city>\n◦ *Example:* .pray Karachi')
        try {
          const d = await fetchJson(
            `https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=Pakistan&method=1`
          )
          const t = d?.data?.timings
          if (!t?.Fajr) throw new Error('bad shape')
          const clean = (v) => String(v || '').split(' ')[0]
          const lines = [
            '┌─── ❖ *𝐏𝐑𝐀𝐘𝐄𝐑 𝐓𝐈𝐌𝐄𝐒* ❖ ───┐',
            `│ 🕌 *${city}* — today`,
            `│ ◦ *Fajr:* ${clean(t.Fajr)}`,
            `│ ◦ *Sunrise:* ${clean(t.Sunrise)}`,
            `│ ◦ *Dhuhr:* ${clean(t.Dhuhr)}`,
            `│ ◦ *Asr:* ${clean(t.Asr)}`,
            `│ ◦ *Maghrib:* ${clean(t.Maghrib)}`,
            `│ ◦ *Isha:* ${clean(t.Isha)}`,
            '└━━━━━━━━━━━━━━━━━━━━━━━━┘',
          ]
          await ctx.reply(lines.join('\n'))
        } catch {
          await ctx.reply(`❌ Could not get prayer times for "${city}" right now.`)
        }
      }),
    },
    {
      pattern: 'hijri',
      fromMe: false,
      desc: "today's Hijri date",
      usage: '.hijri',
      type: 'islamic',
      handler: safe(async (sock, msg, args, ctx) => {
        try {
          const now = new Date()
          const dd = String(now.getDate()).padStart(2, '0')
          const mm = String(now.getMonth() + 1).padStart(2, '0')
          const yyyy = now.getFullYear()
          const d = await fetchJson(`https://api.aladhan.com/v1/gToH?date=${dd}-${mm}-${yyyy}`)
          const h = d?.data?.hijri
          const g = d?.data?.gregorian
          if (!h?.day || !h?.year) throw new Error('bad shape')
          await ctx.reply(
            `┌─── ❖ *𝐇𝐈𝐉𝐑𝐈 𝐃𝐀𝐓𝐄* ❖ ───┐\n│ 🌙 *${h.day} ${h.month?.en || ''} ${h.year} AH*\n│ ◦ ${h.month?.ar || ''}${h.weekday?.en ? ` — ${h.weekday.en}` : ''}\n│ 📅 *Gregorian:* ${g?.date || `${dd}-${mm}-${yyyy}`}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
          )
        } catch {
          await ctx.reply(FAIL)
        }
      }),
    },
    {
      pattern: 'zakat',
      fromMe: false,
      desc: 'zakat calculator — 2.5% of an amount. .zakat 100000',
      usage: '.zakat <amount> — e.g. .zakat 100000',
      type: 'islamic',
      handler: safe(async (sock, msg, args, ctx) => {
        const amount = parseFloat(String(args || '').replace(/,/g, '').trim())
        if (!Number.isFinite(amount) || amount < 0) {
          return ctx.reply('❌ *Use:* .zakat <amount>\n◦ *Example:* .zakat 100000')
        }
        const due = amount * 0.025
        const fmt = (n) =>
          n.toLocaleString('en-US', { maximumFractionDigits: 2 })
        await ctx.reply(
          `┌─── ❖ *𝐙𝐀𝐊𝐀𝐓* ❖ ───┐\n│ 💰 *Amount:* ${fmt(amount)}\n│ ◦ *Rate:* 2.5%\n│ ✅ *Zakat due:* ${fmt(due)}\n└━━━━━━━━━━━━━━━━━━━━━━━━┘`
        )
      }),
    },
  ],
}
