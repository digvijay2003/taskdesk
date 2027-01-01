import type http from 'node:http';
/** The request's chunks for a reader that may stop early without destroying the connection. */
export function chunksOf(req: http.IncomingMessage): AsyncIterableIterator<Buffer>;
/** The whole body, or null once it passes `limit` bytes (the rest left in the stream). */
export function collect(req: http.IncomingMessage, limit: number): Promise<Buffer | null>;
/** Drops the rest of a body unread for a while, then closes the connection. */
export function drain(req: http.IncomingMessage): void;
/** Answers 413 with `{ error }`; the answer reaches the client. */
export function tooLarge(req: http.IncomingMessage, res: http.ServerResponse, error: string): true;
/** The raw body, or null when over `limit` (the 413 then answered). */
export function readCapped(req: http.IncomingMessage, res: http.ServerResponse, limit: number, error: string): Promise<Buffer | null>;
