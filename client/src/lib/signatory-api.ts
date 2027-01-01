/**
 * Who may sign for a client or a lead (SIG-23): the list on Client 360 and Lead
 * 360, and what a Send window is told about the paper it sends.
 */
import type { NamedSignatory, PartySignatoryInput, PartySignatoryPaper, PartySignatoryPatch } from "@shared";
import { tenant } from "./api-client";

export type SignatoryParty = "client" | "lead";
export type Signatory = {
  signatory_id: string;
  full_name: string;
  role: string | null;
  email: string;
  phone: string | null;
  /** Empty: every paper. */
  papers: PartySignatoryPaper[];
  is_active: boolean;
  added_by_name: string | null;
  created_at: string;
};

/** Who may sign the paper being sent. `needed`: nobody yet, so the window asks for one. Null: no list is kept for it. */
export type WhoMaySign = {
  needed: boolean;
  company: string;
  people: Pick<Signatory, "signatory_id" | "full_name" | "role" | "email">[];
} | null;

/** One press beside somebody who may not sign this kind of paper yet. Answers who may now. */
export const nameSignatory = (paper: { entity_ref: string; doc_type: string }, signatory: NamedSignatory) =>
  tenant<WhoMaySign>("/signature-requests/signatories", { method: "POST", body: { ...paper, signatory } });

const at = (party: SignatoryParty, id: string) => `/${party === "client" ? "clients" : "leads"}/${encodeURIComponent(id)}/signatories`;

export const fetchSignatories = (party: SignatoryParty, id: string) => tenant<Signatory[]>(at(party, id));
export const addSignatory = (party: SignatoryParty, id: string, body: PartySignatoryInput) =>
  tenant<Signatory>(at(party, id), { method: "POST", body });
export const changeSignatory = (party: SignatoryParty, id: string, signatoryId: string, body: PartySignatoryPatch) =>
  tenant<Signatory>(`${at(party, id)}/${encodeURIComponent(signatoryId)}`, { method: "PATCH", body });
export const removeSignatory = (party: SignatoryParty, id: string, signatoryId: string) =>
  tenant<{ deleted: boolean }>(`${at(party, id)}/${encodeURIComponent(signatoryId)}`, { method: "DELETE" });
