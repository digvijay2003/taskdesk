// A count, short: 950, 1.2k, 12k, 3.4M, 1.2B. The one rule for every shortened number a person or an agent reads
// (token counts in the chat and on Usage, GitHub stars, chart axes, the kit's context hooks). The cases are in
// web/count.cases.json; the phone apps port it (ios ShortCount.swift, android ShortCount.kt) and run the same cases.
// Pure, no dependencies.
//
// - Under 1000: the number itself, rounded ("300", never "0k").
// - Else in k, M or B, with one decimal below 10 of the unit ("1.2k", "12k"); a trailing ".0" is dropped ("2M").
// - A value that rounds to 1000 reads in the next unit: 999,500 is "1M", not "1000k".
// - Halves round up. `sep` is the decimal separator (the apps pass their language's); `places(unit)` gives the
//   decimals at a unit instead (a chart axis keeps enough of them to tell its ticks apart; undefined keeps the rule).

const UNITS = [[1, ''], [1e3, 'k'], [1e6, 'M'], [1e9, 'B']]

/** The count short; `sep` the decimal separator ('.' by default), `places(unit)` the decimals at that unit (1 for the number itself). */
export function shortCount(n, { sep = '.', places } = {}) {
  const a = Math.abs(n)
  let i = a >= 1e9 ? 3 : a >= 1e6 ? 2 : a >= 1e3 ? 1 : 0
  const at = (i) => {
    const u = UNITS[i][0]
    const p = 10 ** (places?.(u) ?? (i > 0 && a < 10 * u ? 1 : 0))
    return Math.round((a * p) / u) / p
  }
  let v = at(i)
  while (v >= 1000 && i < UNITS.length - 1) v = at(++i)
  return `${n < 0 && v !== 0 ? '-' : ''}${String(v).replace('.', sep)}${UNITS[i][1]}`
}

/** The decimal separator of a locale ("," for de, "." for en). */
export const decimalSep = (locale) => (1.5).toLocaleString(locale).charAt(1)
