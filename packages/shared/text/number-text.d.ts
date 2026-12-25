export function commaIsDecimal(cells: readonly unknown[], otherwise?: boolean): boolean;
export function numberIn(cell: unknown, comma?: boolean, points?: boolean): { value: number; unit: string | null } | null;
export function readColumn(
  cells: readonly unknown[],
  about?: { header?: string; french?: boolean; money?: boolean },
): (cell: unknown) => { value: number; unit: string | null } | null;
