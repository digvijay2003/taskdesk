import type { EventEmitter } from 'node:events';
export interface JsonLines extends EventEmitter, AsyncIterable<string> {
  on(event: 'line', listener: (line: string) => void): this;
  on(event: 'close', listener: () => void): this;
  on(event: 'error', listener: (err: Error) => void): this;
  close(): void;
  pause(): void;
  resume(): void;
}
export function jsonLines(input: NodeJS.ReadableStream): JsonLines;
