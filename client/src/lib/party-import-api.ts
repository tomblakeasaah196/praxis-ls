/**
 * Client and supplier bulk import (D7, 14/12/2026): template, preview, commit.
 * The server is src/modules/master/_shared/party.import.*; the commit body is
 * the shared `partyCommon.importCommit` shape, so the screen sends exactly
 * what the API validates.
 */
import type { z } from "zod";
import type { partyCommon } from "@shared";
import { tenant, tenantDownload, tenantWithProgress } from "./api-client";

export type PartyKind = "client" | "supplier";

export type PartyImportAction = "create" | "fill" | "unchanged" | "review" | "skip" | "blocked";

export type PartyImportChange = {
  key: string;
  column: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
};

/** A value the record on file holds that the file disagrees with. Never written. */
export type PartyImportKept = {
  column: string;
  recorded: string | number | boolean | null;
  file: string | number | boolean | null;
};

/** A record on file the duplicate check thinks this row may be. */
export type PartyImportCandidate = {
  id: string;
  name: string;
  ref: string | null;
  status: string | null;
  score: number;
  reasons: string[];
};

export type PartyImportRow = {
  row: number;
  action: PartyImportAction;
  party_id: string | null;
  name: string | null;
  ref: string | null;
  changes: PartyImportChange[];
  kept: PartyImportKept[];
  errors: string[];
  warnings: string[];
  candidates: PartyImportCandidate[];
};

export type PartyImportPreview = {
  summary: Record<PartyImportAction | "total" | "fields_filled", number>;
  rows: PartyImportRow[];
  unknown_headers: string[];
};

/** Sheet row number → a record id, "new" or "skip". */
export type PartyImportDecisions = NonNullable<z.input<typeof partyCommon.importCommit>["decisions"]>;

export type PartyImportResult = {
  summary: {
    created: number;
    filled: number;
    unchanged: number;
    skipped: number;
    not_loaded: number;
    failed: number;
    pending: number;
  };
  results: {
    row: number;
    status: "created" | "filled" | "unchanged" | "skip" | "not_loaded" | "failed";
    party_id: string | null;
    name: string | null;
    ref?: string | null;
    fields?: number;
    pending?: number;
    message: string | null;
  }[];
};

const base = (kind: PartyKind) => (kind === "client" ? "/clients" : "/suppliers");

export const downloadPartyImportTemplate = (kind: PartyKind) =>
  tenantDownload(`${base(kind)}/import/template`, `${kind}-import-template.xlsx`);

export const previewPartyImport = (
  kind: PartyKind,
  file: string,
  filename: string,
  onProgress: (percent: number) => void,
) => tenantWithProgress<PartyImportPreview>(`${base(kind)}/import/preview`, { file, filename }, onProgress);

export const commitPartyImport = (
  kind: PartyKind,
  file: string,
  filename: string,
  decisions: PartyImportDecisions,
) =>
  tenant<PartyImportResult>(`${base(kind)}/import/commit`, {
    method: "POST",
    body: { file, filename, decisions },
  });
