export type ForeignKeyEdge = {
  child: string;
  parent: string;
};

// Children first, so a DELETE of one table does not trip a foreign key.
export function deletionOrder(tables: string[], edges: ForeignKeyEdge[]): string[] {
  const names = new Set(tables);
  const childrenOf = new Map<string, Set<string>>();
  for (const table of tables) childrenOf.set(table, new Set());
  for (const edge of edges) {
    if (edge.child === edge.parent) continue;
    if (!names.has(edge.child) || !names.has(edge.parent)) continue;
    childrenOf.get(edge.parent)?.add(edge.child);
  }

  const remaining = new Set(tables);
  const order: string[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((table) => [...(childrenOf.get(table) ?? [])].every((child) => !remaining.has(child)))
      .sort();
    if (ready.length === 0) {
      throw new Error(`Cycle in tenant foreign keys: ${[...remaining].sort().join(', ')}`);
    }
    for (const table of ready) {
      order.push(table);
      remaining.delete(table);
    }
  }
  return order;
}
