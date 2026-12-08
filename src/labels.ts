export interface Choice<T extends string = string> {
  name: string;
  value: T;
}

export function humanize(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\w/, (character) => character.toUpperCase());
}

export function choicesFrom<T extends string>(
  values: readonly T[],
): Choice<T>[] {
  return values.map((value) => ({ name: humanize(value), value }));
}
