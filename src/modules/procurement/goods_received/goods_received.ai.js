"use strict";
const service = require("./goods_received.service");
const validator = require("./goods_received.validator");
const { asks, idFrom } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "goods_received_note", module_key: "MOD-61", screens: [],
  reads: [
    { key: "list_goods_received", service: service.list, permission: { module: "MOD-61", action: "view" }, describe: "List goods-received notes." },
    { key: "get_goods_received", service: service.get, permission: { module: "MOD-61", action: "view" }, describe: "Get a GRN by id, with the delivery note it points to." },
    { key: "list_order_delivery_notes", service: (c, p) => service.deliveryNotes(c, { poId: p.po_id }), schema: asks({ po_id: idFrom("list_purchase_orders") }), permission: { module: "MOD-61", action: "view" }, describe: "The delivery notes of a purchase order's operations file (po_id), each with whether a goods receipt may point to it." },
  ],
  writes: [
    { key: "record_goods_received", service: (c, p, actor) => service.record(c, { poId: p.po_id, receivedBy: p.received_by, supplierInvoiceRef: p.supplier_invoice_ref, entityId: p.entity_id, date: p.date, lines: p.lines, note: p.note, deliveryNoteId: p.delivery_note_id, actor }), schema: validator.schemas.create, permission: { module: "MOD-61", action: "create" }, confirm: true, describe: "Record what arrived on an approved PO, paid or not yet. A PO can be received in several deliveries: each line is one of its own and never more than is still to come, and with no lines all that was still to come arrived. The PO becomes RECEIVED with the last of it. The goods count at once; the note waits for its approver, and prints as not approved until they answer. For goods delivered straight to a client, delivery_note_id is the note of the order's file that the client signed or answered for; one with neither is refused." },
    { key: "link_goods_received_delivery_note", service: (c, p, actor) => service.linkDeliveryNote(c, { id: p.grn_id, deliveryNoteId: p.delivery_note_id, actor }), schema: validator.schemas.aiDeliveryNote, permission: { module: "MOD-61", action: "edit" }, confirm: true, describe: "Point a goods receipt to the delivery note the client signed, for goods delivered straight to them; null takes it off. A note the client has not signed or answered for is refused." },
    { key: "send_goods_received_to_warehouse", service: (c, p, actor) => service.sendToWarehouse(c, { id: p.grn_id, actor }), schema: validator.schemas.aiSendToWarehouse, permission: { module: "MOD-61", action: "edit" }, confirm: true, describe: "Hand a GRN to the warehouse: creates the WMS inbound (QA HOLD) with the received lines, links it back. Once per GRN." },
  ],
};
