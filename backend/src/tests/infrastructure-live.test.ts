import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { expect, it } from 'vitest';
import { connections, topology } from '../../../frontend/src/features/live/infrastructure.js';
import { search } from '../services/observability/client.js';
import { dependencies } from '../services/observability/traces.js';

// Explicitly opt in on a local installation. Only issue one public catalog GET.
it.runIf(process.env.TEST_INFRASTRUCTURE_LIVE === '1')(
  'maps the exact ShopSphere catalog request exported through the collector to Jaeger',
  async () => {
    const correlation = randomUUID();
    const since = Date.now() - 5000;
    const response = await fetch('http://127.0.0.1:5000/api/products', {
      headers: { 'X-Correlation-Id': correlation },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    await response.arrayBuffer();
    expect(response.status).toBe(200);
    expect(response.headers.get('x-correlation-id')).toBe(correlation);

    // The gateway and product service flush spans in separate OTLP batches.
    await wait(6500);
    const rows = await search({ since, until: Date.now() });
    const own = rows.filter((row) =>
      row.spans.some((span) => span.attributes['sentinel.correlation_id'] === correlation),
    );
    expect(own, 'The catalog request must be present in the current map sample').toHaveLength(1);
    const model = topology({ edges: dependencies(own) }, [], 'local-test');
    expect(connections(model.edges, 'shopsphere-gateway')).toContainEqual(
      expect.objectContaining({
        from: 'shopsphere-gateway',
        to: 'shopsphere-product-service',
        calls: 1,
        errors: 0,
      }),
    );
    expect(model.nodes.map((node) => node.label)).toEqual(expect.arrayContaining(['gateway', 'product']));
    console.info('Catalog trace for Trace Explorer:', own[0]!.id);
  },
  25000,
);
