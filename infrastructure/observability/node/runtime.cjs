// Loaded only by opted-in Node processes. Explicit hooks avoid global patching and exporter recursion.
const { ROOT_CONTEXT, trace } = require('@opentelemetry/api');
const { W3CTraceContextPropagator } = require('@opentelemetry/core');
const { resourceFromAttributes } = require('@opentelemetry/resources');
const { NodeTracerProvider } = require('@opentelemetry/sdk-trace-node');
const {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
} = require('@opentelemetry/sdk-trace-base');
const { MeterProvider, PeriodicExportingMetricReader } = require('@opentelemetry/sdk-metrics');
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
const { OTLPMetricExporter } = require('@opentelemetry/exporter-metrics-otlp-http');
const { randomUUID } = require('node:crypto');
const { PerformanceObserver, monitorEventLoopDelay } = require('node:perf_hooks');
const { getHeapStatistics } = require('node:v8');

module.exports = function start(service, version, environment, ratio, interval) {
  const resource = resourceFromAttributes({
    'service.name': service,
    'service.version': version,
    'service.instance.id': randomUUID(),
    'deployment.environment.name': environment,
  });
  const transport = (kind) => ({
    url: 'http://127.0.0.1:4318/v1/' + kind,
    timeoutMillis: 2000,
    concurrencyLimit: 1,
  });
  const provider = new NodeTracerProvider({
    resource,
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(ratio) }),
    spanProcessors: [
      new BatchSpanProcessor(new OTLPTraceExporter(transport('traces')), {
        maxQueueSize: 2048,
        maxExportBatchSize: 256,
        scheduledDelayMillis: 1500,
        exportTimeoutMillis: 2500,
      }),
    ],
  });
  const tracer = provider.getTracer('shopsphere', version);
  const propagator = new W3CTraceContextPropagator();
  const reader = new PeriodicExportingMetricReader({
    exporter: new OTLPMetricExporter(transport('metrics')),
    exportIntervalMillis: interval,
    exportTimeoutMillis: 3000,
  });
  const meters = new MeterProvider({ resource, readers: [reader] });
  const meter = meters.getMeter('shopsphere', version);
  const instruments = new Map();
  function record(kind, name, value, labels = {}) {
    let i = instruments.get(name);
    if (!i) {
      i =
        kind === 'duration'
          ? meter.createHistogram(name, {
              advice: {
                explicitBucketBoundaries: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
              },
            })
          : kind === 'gauge'
            ? meter.createGauge(name)
            : meter.createCounter(name);
      instruments.set(name, i);
    }
    const attrs = { ...labels, service };
    if (kind === 'count') i.add(value, attrs);
    else i.record(value, attrs);
  }
  const loop = monitorEventLoopDelay({ resolution: 20 });
  loop.enable();
  const gc = new PerformanceObserver((list) => {
    try {
      for (const e of list.getEntries()) record('duration', 'shop_gc_seconds', e.duration / 1000);
    } catch {
      /* best effort */
    }
  });
  gc.observe({ entryTypes: ['gc'] });
  const sample = () => {
    try {
      const mem = process.memoryUsage(),
        cpu = process.cpuUsage();
      for (const [key, val] of Object.entries({
        rss_bytes: mem.rss,
        heap_used_bytes: mem.heapUsed,
        heap_available_bytes: getHeapStatistics().total_available_size,
        event_loop_p99_seconds: loop.percentile(99) / 1e9,
        uptime_seconds: process.uptime(),
        last_sample_seconds: Date.now() / 1000,
      }))
        record('gauge', 'shop_' + key, val);
      loop.reset();
      const total = cpu.user + cpu.system;
      record('count', 'shop_cpu_seconds', (total - lastCpu) / 1e6);
      lastCpu = total;
    } catch {
      /* no application dependency */
    }
  };
  let lastCpu = 0;
  sample();
  const timer = setInterval(sample, Math.max(1000, interval / 2));
  timer.unref();
  return {
    record,
    start(name, kind, attrs, parent, elapsed) {
      const ctx = parent
        ? propagator.extract(
            ROOT_CONTEXT,
            { traceparent: parent },
            { get: (c, k) => c[k], keys: Object.keys },
          )
        : ROOT_CONTEXT;
      const span = tracer.startSpan(
        name,
        { kind, attributes: attrs, startTime: elapsed === undefined ? undefined : Date.now() - elapsed },
        ctx,
      );
      const carrier = {};
      propagator.inject(trace.setSpan(ctx, span), carrier, {
        set: (c, k, v) => {
          c[k] = v;
        },
      });
      return {
        header: carrier.traceparent,
        finish(failed, operation, extra) {
          if (operation) span.updateName(operation);
          if (extra) span.setAttributes(extra);
          span.setStatus({ code: failed ? 2 : 1 });
          span.end();
        },
      };
    },
    async close() {
      clearInterval(timer);
      loop.disable();
      gc.disconnect();
      await Promise.allSettled([provider.shutdown(), meters.shutdown()]);
    },
  };
};
