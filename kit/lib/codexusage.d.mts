export type CodexUsageRow = { id: string; at?: number; model: string; input: number; cached: number; written: number; output: number };
export function codexUsageRows(file: string, threadId: string, turnId: string): Promise<CodexUsageRow[]>;
