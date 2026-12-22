export const isObject = (value: unknown): value is object =>
  typeof value === 'object' && value !== null;

export const causeChainOf = (error: unknown) => {
  const chain: object[] = [];
  let link = error;

  while (isObject(link) && !chain.includes(link)) {
    chain.push(link);
    link = 'cause' in link ? link.cause : undefined;
  }

  return chain;
};
