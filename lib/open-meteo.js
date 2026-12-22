'use strict'

const PLACE_TTL = 12 * 60 * 60 * 1000
const WEATHER_TTL = 5 * 60 * 1000
const RATE_FALLBACK = 60_000

function retryAt(header, now) {
  const value = String(header || '').trim()
  if (/^\d+$/.test(value)) {
    const ms = Number(value) * 1000
    return now + Math.max(1000, Number.isFinite(ms) ? ms : RATE_FALLBACK)
  }
  const date = Date.parse(value)
  return Number.isFinite(date) && date > now ? date : now + RATE_FALLBACK
}

function createMeteoClient({ request = (...args) => fetch(...args), now = Date.now,
  maxEntries = 128, maxInFlight = 4 } = {}) {
  const cache = new Map()
  const pending = new Map()
  let cooldownUntil = 0

  async function get(key, ttl, url, parse) {
    const old = cache.get(key)
    if (old && old.until > now()) {
      cache.delete(key)
      cache.set(key, old)
      return old.value
    }
    cache.delete(key)
    if (pending.has(key)) return pending.get(key)
    if (now() < cooldownUntil || pending.size >= maxInFlight) throw new Error('meteo_unavailable')

    const task = Promise.resolve().then(async () => {
      const response = await request(url, { signal: AbortSignal.timeout(5000) })
      if (response.status === 429) {
        const until = retryAt(response.headers?.get('retry-after'), now())
        cooldownUntil = Math.max(cooldownUntil, until)
      }
      if (!response.ok) throw new Error('meteo_unavailable')
      const value = parse(await response.json())
      cache.set(key, { value, until: now() + ttl })
      while (cache.size > maxEntries) cache.delete(cache.keys().next().value)
      return value
    }).finally(() => pending.delete(key))
    pending.set(key, task)
    return task
  }

  function geocode(input) {
    const city = String(input || '').trim().replace(/\s+/g, ' ')
    if (!city || city.length > 100) return Promise.resolve(null)
    const key = city.toLowerCase()
    return get(`geo:${key}`, PLACE_TTL,
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(key)}&count=1&language=en&format=json`,
      raw => {
        if (!raw || (raw.results !== undefined && !Array.isArray(raw.results)) || raw.error) throw new Error('meteo_unavailable')
        const p = raw.results?.[0]
        if (!p) return null
        if (!Number.isFinite(p.latitude) || !Number.isFinite(p.longitude) ||
            typeof p.name !== 'string' || typeof p.timezone !== 'string') throw new Error('meteo_unavailable')
        return { name: p.name, country: typeof p.country === 'string' ? p.country : '',
          latitude: p.latitude, longitude: p.longitude, timezone: p.timezone }
      })
  }

  function weather(place) {
    const lat = place?.latitude, lon = place?.longitude
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return Promise.reject(new Error('meteo_unavailable'))
    const fields = ['temperature_2m', 'relative_humidity_2m', 'apparent_temperature', 'weather_code', 'wind_speed_10m']
    return get(`weather:${lat},${lon}`, WEATHER_TTL,
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=${fields.join(',')}&timezone=auto`,
      raw => {
        if (!fields.every(field => Number.isFinite(raw?.current?.[field]))) throw new Error('meteo_unavailable')
        return Object.fromEntries(fields.map(field => [field, raw.current[field]]))
      })
  }

  return { geocode, weather }
}

function meteoUnavailable(kind) {
  return kind === 'time'
    ? 'City time is temporarily unavailable. Use .time without a city for UTC.'
    : 'Weather is temporarily unavailable. Please try again later.'
}

module.exports = { createMeteoClient, meteoUnavailable }
