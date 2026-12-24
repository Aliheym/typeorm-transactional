export const numberedPages = (count: number) =>
  Array.from({ length: count }, (_, index) => `page ${String(index).padStart(2, '0')}`);
