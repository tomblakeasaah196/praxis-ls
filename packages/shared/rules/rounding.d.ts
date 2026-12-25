/** The amount in its currency's smallest unit, whole. `decimals` is the currency's own. */
export declare function units(v: unknown, decimals: number): number;
/** The amount as its currency writes it: 91,437.5 francs are 91,438. */
export declare function round(v: unknown, decimals: number): number;
/** So many percent of an amount, rounded to its currency. */
export declare function percentOf(amount: unknown, percent: unknown, decimals: number): number;
/** A sum, each amount rounded first. */
export declare function sumOf(amounts: readonly unknown[], decimals: number): number;
