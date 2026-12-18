/** Propagates the current correlation id to a downstream service (fetch). */
import { injectHeaders } from '@sentinel-ai/sdk';

export async function callInventory(productId) {
  // Adds x-correlation-id and x-parent-request-id from the active request context, nothing else.
  return fetch(`http://127.0.0.1:5002/api/products/${encodeURIComponent(productId)}`, { headers: injectHeaders({ accept: 'application/json' }) });
}
