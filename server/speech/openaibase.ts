// Where the server's OpenAI calls for speech go (speech to text, the clean-up and the merge of two transcripts):
// `TASKDESK_OPENAI_BASE_URL` points them at any OpenAI-compatible endpoint, e.g. a gateway that holds the real key and
// gives each server a token of its own in `TASKDESK_SECRET_OPENAI_KEY`. Only https, or http to this machine itself;
// anything else is ignored (logged once) and the calls go to OpenAI.
import { isLoopbackName } from '../../kit/lib/localaddr.mjs';
export const OPENAI_BASE = 'https://api.openai.com/v1';

let warned = '';

/** The base address from a value of the env. Pure apart from the one log line. */
export function openaiBaseOf(raw: string | undefined): string {
  const value = raw?.trim().replace(/\/+$/, '') || '';
  if (!value) return OPENAI_BASE;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return refuse(value, 'not an address');
  }
  const local = isLoopbackName(u.hostname);
  if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return value;
  return refuse(value, 'only https, or http to 127.0.0.1/localhost');
}

function refuse(value: string, why: string): string {
  if (warned !== value) {
    warned = value;
    console.warn(`[voice] TASKDESK_OPENAI_BASE_URL ignored (${why}); using ${OPENAI_BASE}`);
  }
  return OPENAI_BASE;
}

/** The address of one OpenAI path (`/audio/transcriptions`, `/chat/completions`) for the server's own OpenAI key. */
export function openaiUrl(path: string): string {
  return openaiBaseOf(process.env.TASKDESK_OPENAI_BASE_URL) + path;
}
