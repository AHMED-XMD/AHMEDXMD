'use strict'

// Local arithmetic only: no code evaluation, network or cryptographic use.
function calculateExpression(input) {
  const text = String(input ?? '')
  if (!text.trim() || text.length > 512) throw new Error('invalid expression')
  const tokenPattern = /\s+|\d+(?:\.\d*)?|\.\d+|[-+*/%^()]/gy
  const tokens = []
  for (let offset = 0; offset < text.length;) {
    tokenPattern.lastIndex = offset
    const match = tokenPattern.exec(text)
    if (!match) throw new Error('invalid token')
    if (!/^\s/.test(match[0])) tokens.push(match[0])
    offset = tokenPattern.lastIndex
  }
  let i = 0
  function finite(value) {
    if (!Number.isFinite(value)) throw new Error('non-finite result')
    return value
  }
  function sum() {
    let value = product()
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = tokens[i++]
      const rhs = product()
      value = finite(op === '+' ? value + rhs : value - rhs)
    }
    return value
  }
  function product() {
    let value = signed()
    while (tokens[i] === '*' || tokens[i] === '/' || tokens[i] === '%') {
      const op = tokens[i++]
      const rhs = signed()
      if (op !== '*' && rhs === 0) throw new Error('zero divisor')
      value = finite(op === '*' ? value * rhs : op === '/' ? value / rhs : value % rhs)
    }
    return value
  }
  function signed() {
    if (tokens[i] === '+') { i++; return signed() }
    if (tokens[i] === '-') { i++; return -signed() }
    return power()
  }
  function power() {
    const base = primary()
    if (tokens[i] !== '^') return base
    i++
    // A signed exponent allows 2^-3; recursing makes powers right-associative.
    return finite(Math.pow(base, signed()))
  }
  function primary() {
    const token = tokens[i++]
    if (token === '(') {
      const value = sum()
      if (tokens[i++] !== ')') throw new Error('missing parenthesis')
      return value
    }
    if (typeof token !== 'string' || !/^\d|^\.\d/.test(token)) throw new Error('expected number')
    return finite(Number(token))
  }
  const value = sum()
  if (i !== tokens.length) throw new Error('unexpected token')
  return value
}

const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
function parseConversionInput(args, aliases) {
  const parts = String(args ?? '').trim().split(/\s+/)
  if (parts.length !== 3 || !decimal.test(parts[0])) return null
  const value = Number(parts[0])
  const from = parts[1].toLowerCase()
  const to = parts[2].toLowerCase()
  if (!Number.isFinite(value) || !Object.hasOwn(aliases, from) || !Object.hasOwn(aliases, to)) return null
  return { value, from: aliases[from], to: aliases[to] }
}

const DAY_MS = 86_400_000
function civilAge(day, month, year, now = new Date()) {
  const born = new Date(Date.UTC(year, month - 1, day))
  if (year < 1900 || born.getUTCFullYear() !== year ||
      born.getUTCMonth() !== month - 1 || born.getUTCDate() !== day) return null
  // Compare civil dates at UTC midnight to avoid hour/DST shifts. The current
  // civil day is still the server's current day, consistent with the command.
  const thisYear = now.getFullYear()
  const today = Date.UTC(thisYear, now.getMonth(), now.getDate())
  if (born.getTime() > today) return { future: true }
  // Preserve the previous command's March 1 observation in non-leap years.
  const birthday = (y) => Date.UTC(y, month - 1, day)
  const anniversaryYear = thisYear - Number(birthday(thisYear) > today)
  const anniversary = new Date(birthday(anniversaryYear))
  const yearPart = anniversaryYear - year
  const plusMonths = (count) => {
    const y = anniversary.getUTCFullYear()
    const m = anniversary.getUTCMonth() + count
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate()
    return Date.UTC(y, m, Math.min(anniversary.getUTCDate(), lastDay))
  }
  let monthPart = 0
  while (monthPart < 11 && plusMonths(monthPart + 1) <= today) monthPart++
  const next = birthday(thisYear) >= today ? birthday(thisYear) : birthday(thisYear + 1)
  return {
    years: yearPart,
    months: monthPart,
    days: (today - plusMonths(monthPart)) / DAY_MS,
    daysToBirthday: (next - today) / DAY_MS,
  }
}
module.exports = { calculateExpression, parseConversionInput, civilAge }
