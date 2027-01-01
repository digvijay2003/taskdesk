// marked's bare links end as every link finder does (web/urlfind.ts). Apart from urlfind.ts so that file imports no
// package: server code that only finds links (channels, asks, store, msdevice) loads it where no packages are installed,
// such as the Windows import test.

import { Tokenizer, type MarkedExtension } from 'marked';
import { urlChar, urlEnd } from './urlfind.ts';

const ADDRESS = new RegExp(`^${urlChar()}+`, 'u');

/** marked's bare autolinks ("https://…", "www.…") with the same end: marked's GFM autolink runs to the next space, so
 *  "https://example.com，然后" linked the Chinese comma and the words after it. The address is cut at `urlChar`, its
 *  last signs go by `urlEnd(…, true)`, then marked's own rule reads the shorter one. */
export const markedLinkEnd: MarkedExtension = {
  tokenizer: {
    url(src) {
      const own = Tokenizer.prototype.url;
      const found = own.call(this, src);
      if (!found) return false;
      const cut = urlEnd(ADDRESS.exec(found.raw)?.[0] ?? '', true);
      if (cut.length >= found.raw.length) return found;
      return (cut && own.call(this, cut)) || false;
    },
  },
};
