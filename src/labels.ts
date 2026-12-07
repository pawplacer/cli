export interface Choice<T extends string = string> {
  name: string;
  value: T;
}

const LABELS: Record<string, string> = {
  small_furry: "Small & furry",
  scales_fins_other: "Scales, fins & other",
  xSmall: "Extra small",
  xLarge: "Extra large",
};

export function humanize(value: string): string {
  return (
    LABELS[value] ??
    value
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^\w/, (character) => character.toUpperCase())
  );
}

export function choicesFrom<T extends string>(
  values: readonly T[],
): Choice<T>[] {
  return values.map((value) => ({ name: humanize(value), value }));
}
