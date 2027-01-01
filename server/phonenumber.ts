// Phone numbers as the messengers key them (WhatsApp jids): digits with the country code, no trunk prefix. The one rule
// for every app: web, iPhone and Android send the number as typed and show the number the server answers with.

/** Every assigned country calling code (ITU-T E.164: the countries and NANP's 1, plus the non-geographic codes).
 *  No code is the start of another, so the first match along the digits is the code. */
const CODES = new Set(
  (
    '1 7 20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98 ' +
    '211 212 213 216 218 220 221 222 223 224 225 226 227 228 229 230 231 232 233 234 235 236 237 238 239 240 241 242 243 244 245 246 247 248 249 ' +
    '250 251 252 253 254 255 256 257 258 260 261 262 263 264 265 266 267 268 269 290 291 297 298 299 350 351 352 353 354 355 356 357 358 359 ' +
    '370 371 372 373 374 375 376 377 378 379 380 381 382 383 385 386 387 389 420 421 423 500 501 502 503 504 505 506 507 508 509 590 591 592 593 ' +
    '594 595 596 597 598 599 670 672 673 674 675 676 677 678 679 680 681 682 683 685 686 687 688 689 690 691 692 800 808 850 852 853 855 856 870 ' +
    '878 880 881 882 883 886 888 960 961 962 963 964 965 966 967 968 970 971 972 973 974 975 976 977 979 992 993 994 995 996 997 998'
  ).split(' '),
);

/** What a person may type after the country code that is dialled only inside the country (the trunk prefix): "0" for
 *  most, "06" in Hungary, and nothing where a 0 there is part of the number (Italy, San Marino and the Vatican's landlines;
 *  the mobile or all numbers of Côte d'Ivoire, Burkina Faso, Benin, Gabon, Congo and Tajikistan; the non-geographic codes). */
const TRUNK: Record<string, string> = { '36': '06' };
for (const c of '39 225 226 229 241 242 378 379 992 800 808 870 878 881 882 883 888 979'.split(' ')) TRUNK[c] = '';

/** A phone number as WhatsApp keys it: digits with the country code, without a trunk prefix typed after it
 *  ("+1 555 …" and "001555…" → "1555…", "+44 07700 …" and "+49 (0) 170 …" → "447700 …"/"49170 …", Italy's "+39 06 …"
 *  keeps its 0). Else null. */
export function normalizeNumber(raw: unknown): string | null {
  let d = String(raw ?? '').trim().replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  d = d.replace(/\D/g, '');
  const code = [1, 2, 3].map((n) => d.slice(0, n)).find((c) => CODES.has(c));
  const trunk = code === undefined ? '' : (TRUNK[code] ?? '0');
  if (code && trunk && d.startsWith(trunk, code.length)) d = code + d.slice(code.length + trunk.length);
  return /^[1-9]\d{6,14}$/.test(d) ? d : null;
}
