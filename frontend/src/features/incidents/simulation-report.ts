export interface ReportRow {
  id: string;
  severity: string;
  status: string;
}

interface ReportPage {
  items: readonly ReportRow[];
  total: number;
  totalPages: number;
}

const maxPages = 10;

// Keep a fixed detection window across requests. Counts describe the rows actually
// received, even if a page moves or an incident changes during pagination.
export async function simulationReport(
  hours: number,
  read: (filters: { from: string; to: string; page: number; pageSize: number }) => Promise<ReportPage>,
  signal: AbortSignal,
  now = Date.now(),
) {
  const from = new Date(now - hours * 3_600_000).toISOString();
  const to = new Date(now).toISOString();
  const seen = new Set<string>();
  const statuses = new Map<string, number>();
  const severities = new Map<string, number>();
  let total = 0;
  let changed = false;
  for (let page = 1; page <= maxPages; page++) {
    signal.throwIfAborted();
    const response = await read({ from, to, page, pageSize: 15 });
    signal.throwIfAborted();
    if (page === 1) total = response.total;
    if (total !== response.total) changed = true;
    for (const row of response.items) {
      if (seen.has(row.id)) {
        changed = true;
        continue;
      }
      seen.add(row.id);
      statuses.set(row.status, (statuses.get(row.status) ?? 0) + 1);
      severities.set(row.severity, (severities.get(row.severity) ?? 0) + 1);
    }
    if (page >= response.totalPages || !response.items.length) break;
  }
  return {
    source: 'simulation' as const,
    from,
    to,
    total,
    included: seen.size,
    partial: changed || total !== seen.size,
    statuses: Object.fromEntries(statuses),
    severities: Object.fromEntries(severities),
  };
}
