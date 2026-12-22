export const replaceOwnProperty = <T extends object>(
  target: T,
  key: keyof T & string,
  value: unknown,
) => {
  const ownProperty = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { value, configurable: true, writable: true });

  return () => {
    if (ownProperty) {
      Object.defineProperty(target, key, ownProperty);
      return;
    }

    Reflect.deleteProperty(target, key);
  };
};

export const restoreAll = (restorers: (() => void)[]) => () => {
  for (const restore of [...restorers].reverse()) restore();
};
