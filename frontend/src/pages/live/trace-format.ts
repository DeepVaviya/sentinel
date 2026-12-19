export const short = (s: string) => s.replace(/^shopsphere-/, '').replace(/-service$/, '');
export const ms = (v: number) => v.toFixed(v < 10 ? 2 : 1) + ' ms';
export const linkTrace = (id: string) => '/live/observability/traces?traceId=' + id;
