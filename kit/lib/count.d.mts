/** A count short: 950, 1.2k, 12k, 3.4M, 1.2B (web/count.cases.json). `sep`: the decimal separator ('.' by default);
 *  `places(unit)`: the decimals at that unit (1 for the number itself) instead of the rule's; undefined keeps the rule. */
export function shortCount(n: number, opts?: { sep?: string; places?: (unit: number) => number | undefined }): string;
/** The decimal separator of a locale ("," for de, "." for en). */
export function decimalSep(locale?: string): string;
