export const endEach = async <T>(items: Iterable<T>, end: (item: T) => Promise<void>) => {
  let firstFailure: { error: unknown } | undefined;
  for (const item of items) {
    await end(item).catch((error: unknown) => {
      firstFailure ??= { error };
    });
  }

  if (firstFailure) throw firstFailure.error;
};
