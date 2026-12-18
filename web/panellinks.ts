// The desktop panel and the phone panel use the same chat link and PR patterns.
export const URL_RE = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)<>"'`\]]+)/g;
export const PR_RE = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
export const LOCAL_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/;
/** A link found in an agent's text, ending where the chat's Markdown (marked's GFM autolinks) ends it: a `.`, `,`, `;`,
 *  `:`, `!` or `?` after it is not part of it, nor the `*`, `_` or `~` of bold, italics or strikethrough around it
 *  (`**http://localhost:5173**`, #4721). The L list, the side panel and a message's artifact links use it; the phone
 *  apps' `ChatLinks` strip the same. */
export const trimLinkEnd = (url: string) => url.replace(/[.,;:!?*_~]+$/, '');
