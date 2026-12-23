import { useTranslation } from "react-i18next";
import { MAX_ROWS } from "@praxis/shared/rules/packages";
import { cn } from "@/lib/cn";
import { quantity } from "@/lib/format";
import { answered, EMPTY_PACKAGES, EMPTY_ROW, readPackages, type PackageAnswer, type PackageDraft, type PackageRow } from "@/lib/package-draft";
// Its words load with it. Imported for the side effect.
import "@/components/quote/package-sizes-i18n";

/**
 * How many packages and how big (E2E-19), shared by both quote forms. Air
 * freight is priced on the larger of its weight and its volume, so an air
 * request asks for both; everything here may be left blank.
 *
 * One row per size, because a shipment is rarely all one box. The volume is
 * worked out from the sizes, and asked for only while they do not give it.
 */
export function PackageSizes({
  value = EMPTY_PACKAGES,
  onChange,
  variant,
  idPrefix = "quote",
  wrong,
}: {
  /** Nothing until the question is answered. */
  value: PackageDraft | undefined;
  onChange: (next: PackageAnswer) => void;
  variant: "site" | "portal";
  idPrefix?: string;
  /** The visitor tried to go on: only then is a half-said row marked. */
  wrong?: boolean;
}) {
  const { t } = useTranslation();
  const { rows } = value;
  const { sum, bad } = readPackages(value);
  const give = (next: PackageDraft) => onChange(answered(next));
  const portal = variant === "portal";
  const label = portal ? "pt-label" : "field-label";
  const control = portal ? "pt-field pt-num" : "field aria-[invalid=true]:border-[rgb(var(--bad))]";
  const button = portal
    ? "pt-btn pt-btn-soft pt-btn-sm"
    : "inline-flex min-h-[44px] items-center rounded-[calc(var(--radius)-2px)] border px-4 text-sm font-medium hover:bg-[var(--secondary)]";
  const setRow = (at: number, patch: Partial<PackageRow>) =>
    give({ ...value, rows: rows.map((r, i) => (i === at ? { ...r, ...patch } : r)) });

  const input = (at: number, key: keyof PackageRow, name: string) => (
    <div className="min-w-0">
      <label htmlFor={`${idPrefix}-pkg-${key}-${at}`} className={label}>
        {name}
      </label>
      <input
        id={`${idPrefix}-pkg-${key}-${at}`}
        className={control}
        inputMode={key === "qty" ? "numeric" : "decimal"}
        autoComplete="off"
        maxLength={9}
        value={rows[at][key]}
        aria-invalid={wrong && bad.includes(at) ? true : undefined}
        onChange={(e) => setRow(at, { [key]: e.target.value })}
      />
    </div>
  );

  return (
    <fieldset className="min-w-0">
      <legend className={label}>{t("site.packageSizes.title")}</legend>
      <p className="mb-3 text-sm text-muted-foreground">{t("site.packageSizes.hint")}</p>
      <ul className="space-y-4">
        {rows.map((_, at) => (
          // Rows are only ever added at the end and hold no state of their own.
          <li key={at} className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", at > 0 && "border-t pt-4")}>
            {input(at, "qty", t("site.packageSizes.qty"))}
            {input(at, "length", t("site.packageSizes.length"))}
            {input(at, "width", t("site.packageSizes.width"))}
            {input(at, "height", t("site.packageSizes.height"))}
            {rows.length > 1 ? (
              <button
                type="button"
                className="col-span-full justify-self-start text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                onClick={() => give({ ...value, rows: rows.filter((_r, i) => i !== at) })}
              >
                {t("site.packageSizes.remove")}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {wrong ? (
        <p role="alert" className="mt-2 text-sm text-[rgb(var(--bad))]">
          {t("site.packageSizes.incomplete")}
        </p>
      ) : null}
      {rows.length < MAX_ROWS ? (
        <button type="button" className={cn(button, "mt-3")} onClick={() => give({ ...value, rows: [...rows, EMPTY_ROW] })}>
          {t("site.packageSizes.add")}
        </button>
      ) : null}
      {sum ? (
        <p className="mt-4 text-sm" aria-live="polite">
          {t("site.packageSizes.volumeIs", { volume: quantity(sum) })}
        </p>
      ) : (
        <div className="mt-4 sm:max-w-[16rem]">
          <label htmlFor={`${idPrefix}-pkg-volume`} className={label}>
            {t("site.packageSizes.volume")}
          </label>
          <input
            id={`${idPrefix}-pkg-volume`}
            className={control}
            inputMode="decimal"
            autoComplete="off"
            maxLength={12}
            value={value.volume}
            aria-describedby={`${idPrefix}-pkg-volume-hint`}
            onChange={(e) => give({ ...value, volume: e.target.value })}
          />
          <p id={`${idPrefix}-pkg-volume-hint`} className="mt-1.5 text-sm text-muted-foreground">
            {t("site.packageSizes.volumeHint")}
          </p>
        </div>
      )}
    </fieldset>
  );
}
