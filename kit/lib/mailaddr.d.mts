/** Whether `s` is one plain mail address (EMAIL, at most 254 characters as mail allows). */
export function isEmail(s: unknown): s is string;
/** A git commit email (a person's git.email): any text around one @ without spaces, commas or control characters. */
export const GIT_EMAIL: RegExp;
