export const hasCode = (code: string) => (error: unknown) =>
  (error as { code?: unknown } | undefined)?.code === code;
