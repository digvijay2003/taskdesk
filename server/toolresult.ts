// The text of a tool's result, for the own loop's model and for the chat's tool rows.

type Block = { type?: string; text?: unknown; uri?: string; name?: string; mimeType?: string; resource?: { uri?: string; mimeType?: string; text?: unknown; blob?: unknown } };

const type = (mimeType?: string) => (mimeType ? `, ${mimeType}` : '');

/** One content block as text. A connector may put what was asked for into an embedded resource or a link and only a
 *  note into its text (GitHub's get_file_contents does). Binary data and audio are named, never passed on as base64. */
function blockText(c: Block | null | undefined): string {
  if (!c || typeof c !== 'object') return '';
  if (c.type === 'resource' && c.resource) {
    const { uri, mimeType, text, blob } = c.resource;
    if (typeof text === 'string') return `[resource ${uri}]\n${text}`;
    return `[${blob === undefined ? 'resource' : 'binary resource'} ${uri}${type(mimeType)}]`;
  }
  if (c.type === 'resource_link') return `[resource link ${c.name}: ${c.uri}${type(c.mimeType)}]`;
  if ('text' in c) return String(c.text);
  return c.type === 'image' || c.type === 'audio' ? `[${c.type}]` : '';
}

export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  return Array.isArray(content) ? content.map(blockText).join('\n') : '';
}
