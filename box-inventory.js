export const slotNames = (rows, columns) => Array.from({length: rows}, (_, r) =>
  Array.from({length: columns}, (_, c) => String.fromCharCode(65 + r) + (c + 1))).flat();

export function boxSlots(box) {
  return slotNames(box.rows, box.columns).slice(0, box.capacity ?? box.rows * box.columns);
}

export function checkShape(rows, columns, capacity) {
  if (!Number.isInteger(rows) || rows < 1 || rows > 26 ||
      !Number.isInteger(columns) || columns < 1 || columns > 20 ||
      !Number.isInteger(capacity) || capacity < 1 || capacity > rows * columns)
    throw Error('capacity_exceeded');
}

export function occupiedProbes(data, box) {
  return data.probes.filter(p => p.table_id === box.id && p.status !== 'retired');
}

export function stockStamp(items) {
  return items.map(p => [p.slot,p.id,p.status,p.holder ?? '',p.lab_id ?? ''].join(':')).sort().join('|');
}

// Keep the original probe, serial and usage rows when retiring a position.
export function reconcileBox(data, box, args, receiveAt, recordMovement) {
  checkShape(args.rows,args.columns,args.capacity);
  const allowed = new Set(boxSlots(args));
  const desired = new Set(args.occupied_slots);
  if (!Array.isArray(args.occupied_slots) || desired.size !== args.occupied_slots.length ||
      [...desired].some(slot => !allowed.has(slot))) throw Error('invalid_input');
  const current = occupiedProbes(data,box);
  if (args.stock_stamp !== stockStamp(current)) throw Error('stale_request');
  const removed = current.filter(p => !desired.has(p.slot));
  const confirmed = new Set(args.confirm_removals || []);
  if (removed.some(p => !confirmed.has(p.id))) throw Error('confirm_removals');
  if (removed.some(p => p.holder || p.status === 'in_use' || p.lab_id !== box.lab_id ||
      data.purchases.some(x => x.probe_id === p.id && x.status === 'pending'))) throw Error('occupied_slot_locked');
  for (const p of removed) {
    const before = structuredClone(p);
    p.status = 'retired';
    recordMovement(p,'inventory_removal','',before);
  }
  Object.assign(box,{rows:args.rows,columns:args.columns,capacity:args.capacity});
  const previous = new Set(current.map(p => p.slot));
  const additions = [...desired].filter(s => !previous.has(s));
  // Procurement counters track receipts. Shrinking the grid does not erase them.
  box.ordered_quantity = Math.max(box.ordered_quantity, box.received_quantity + additions.length);
  receiveAt(box, additions.length, args.price ?? box.unit_price ?? 0, box.prefix || 'ITEM', additions);
}
