/** The two ports of a quote request, and which of them are still to confirm. See quote-ports.js. */

export type RouteEnd = "origin" | "destination";
export type PortKind = "SEAPORT" | "AIRPORT";

export type RequestPorts = {
  stage?: string | null;
  service_type_id?: string | null;
  service_mode?: string | null;
  quote_routing?: unknown;
  origin_location?: string | null;
  destination_location?: string | null;
  origin_place_id?: string | null;
  destination_place_id?: string | null;
};

export declare const ENDS: ReadonlyArray<RouteEnd>;
export declare function kindOfCard(card: string | null | undefined): PortKind | null;
export declare function kindOf(request: RequestPorts | null | undefined): PortKind | null;
export declare function toConfirm(request: RequestPorts | null | undefined): RouteEnd[];
