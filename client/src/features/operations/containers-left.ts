/**
 * Containers Left on a file: the ones the client has not signed for yet. One on
 * the road is still left, so the figure goes down when they sign and at no other
 * moment (owner, 26/12/2026, DEL-08). One count, wherever it is said.
 */
import type { DeliveryProgress } from "@/lib/operations-api";

export const containersLeft = (p: Pick<DeliveryProgress, "total" | "delivered">): number => Math.max(0, p.total - p.delivered);
