/**
 * A small Prometheus-format metrics registry (counters, gauges, histograms with labels), so
 * GET /metrics can be scraped without a client library. In-process: each server instance
 * reports its own numbers, which is how Prometheus expects it.
 */

type Labels = Record<string, string>;

const key = (labels: Labels) =>
  Object.keys(labels)
    .sort()
    .map((name) => `${name}=${labels[name]}`)
    .join(",");

const escapeLabel = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');

function formatLabels(labels: Labels, extra: Labels = {}): string {
  const all = { ...labels, ...extra };
  const names = Object.keys(all);
  if (names.length === 0) return "";
  return `{${names.map((name) => `${name}="${escapeLabel(all[name])}"`).join(",")}}`;
}

interface Metric {
  readonly name: string;
  render(): string;
}

export class Counter implements Metric {
  private readonly values = new Map<string, { labels: Labels; value: number }>();
  constructor(
    readonly name: string,
    private readonly help: string
  ) {}

  inc(labels: Labels = {}, by = 1): void {
    const id = key(labels);
    const entry = this.values.get(id) ?? { labels, value: 0 };
    entry.value += by;
    this.values.set(id, entry);
  }

  get(labels: Labels = {}): number {
    return this.values.get(key(labels))?.value ?? 0;
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} counter`];
    for (const { labels, value } of this.values.values()) {
      lines.push(`${this.name}${formatLabels(labels)} ${value}`);
    }
    return lines.join("\n");
  }
}

/** Seconds-based buckets from 5 ms to 30 s: covers HTTP, database and AI calls. */
export const DEFAULT_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

export class Histogram implements Metric {
  private readonly values = new Map<
    string,
    { labels: Labels; counts: number[]; sum: number; count: number }
  >();
  constructor(
    readonly name: string,
    private readonly help: string,
    private readonly buckets = DEFAULT_BUCKETS
  ) {}

  observe(labels: Labels, seconds: number): void {
    const id = key(labels);
    const entry = this.values.get(id) ?? {
      labels,
      counts: this.buckets.map(() => 0),
      sum: 0,
      count: 0
    };
    this.buckets.forEach((bound, index) => {
      if (seconds <= bound) entry.counts[index] += 1;
    });
    entry.sum += seconds;
    entry.count += 1;
    this.values.set(id, entry);
  }

  /** Starts a timer; call the returned function to record the elapsed time. */
  startTimer(labels: Labels = {}): (extra?: Labels) => number {
    const started = process.hrtime.bigint();
    return (extra = {}) => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      this.observe({ ...labels, ...extra }, seconds);
      return seconds;
    };
  }

  count(labels: Labels = {}): number {
    return this.values.get(key(labels))?.count ?? 0;
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const { labels, counts, sum, count } of this.values.values()) {
      this.buckets.forEach((bound, index) => {
        lines.push(
          `${this.name}_bucket${formatLabels(labels, { le: String(bound) })} ${counts[index]}`
        );
      });
      lines.push(`${this.name}_bucket${formatLabels(labels, { le: "+Inf" })} ${count}`);
      lines.push(`${this.name}_sum${formatLabels(labels)} ${sum}`);
      lines.push(`${this.name}_count${formatLabels(labels)} ${count}`);
    }
    return lines.join("\n");
  }
}

/** A gauge read when scraped (e.g. queue depth from the database). */
export class CollectedGauge implements Metric {
  private latest: Array<{ labels: Labels; value: number }> = [];
  constructor(
    readonly name: string,
    private readonly help: string,
    private readonly collect: () => Promise<Array<{ labels: Labels; value: number }>>
  ) {}

  async refresh(): Promise<void> {
    this.latest = await this.collect();
  }

  render(): string {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} gauge`];
    for (const { labels, value } of this.latest) {
      lines.push(`${this.name}${formatLabels(labels)} ${value}`);
    }
    return lines.join("\n");
  }
}

export class Registry {
  private readonly metrics: Metric[] = [];
  private readonly gauges: CollectedGauge[] = [];

  counter(name: string, help: string): Counter {
    return this.add(new Counter(name, help));
  }

  histogram(name: string, help: string, buckets?: number[]): Histogram {
    return this.add(new Histogram(name, help, buckets));
  }

  /** Replaces any gauge of the same name (the server registers these at startup). */
  collectedGauge(
    name: string,
    help: string,
    collect: () => Promise<Array<{ labels: Labels; value: number }>>
  ): CollectedGauge {
    const gauge = new CollectedGauge(name, help, collect);
    const index = this.gauges.findIndex((existing) => existing.name === name);
    if (index >= 0) this.gauges.splice(index, 1, gauge);
    else this.gauges.push(gauge);
    return gauge;
  }

  /** The Prometheus text format. A gauge that fails to collect is left out, not fatal. */
  async render(): Promise<string> {
    const process = [
      `# HELP process_uptime_seconds Seconds since the server started.`,
      `# TYPE process_uptime_seconds gauge`,
      `process_uptime_seconds ${globalThis.process.uptime()}`,
      `# HELP process_heap_used_bytes V8 heap in use.`,
      `# TYPE process_heap_used_bytes gauge`,
      `process_heap_used_bytes ${globalThis.process.memoryUsage().heapUsed}`
    ].join("\n");
    const gauges = await Promise.all(
      this.gauges.map(async (gauge) => {
        try {
          await gauge.refresh();
          return gauge.render();
        } catch {
          return "";
        }
      })
    );
    return [process, ...this.metrics.map((metric) => metric.render()), ...gauges]
      .filter(Boolean)
      .join("\n\n")
      .concat("\n");
  }

  private add<T extends Metric>(metric: T): T {
    this.metrics.push(metric);
    return metric;
  }
}

/** The server's metrics. One registry per process, like the event bus. */
export const registry = new Registry();

export const metrics = {
  httpRequests: registry.counter("http_requests_total", "HTTP requests by route and status."),
  httpDuration: registry.histogram(
    "http_request_duration_seconds",
    "Time to answer an HTTP request."
  ),
  webhookEvents: registry.counter(
    "webhook_events_total",
    "Webhook deliveries by result (accepted, invalid_signature, unavailable)."
  ),
  webhookMessages: registry.counter("webhook_messages_total", "Messages queued from webhooks."),
  jobs: registry.counter("jobs_total", "Background jobs finished, by outcome (done, retry, dead)."),
  jobDuration: registry.histogram("job_duration_seconds", "Time a background job ran."),
  drafts: registry.counter(
    "drafts_created_total",
    "Reply drafts by source (TEMPLATE, RULE, LLM) and decision (auto_send, held)."
  ),
  replies: registry.counter(
    "replies_total",
    "Replies sent to Instagram, by mode (auto, manual) and result (sent, failed)."
  ),
  instagramSendDuration: registry.histogram(
    "instagram_send_duration_seconds",
    "Time Instagram took to accept a reply."
  ),
  llmCalls: registry.counter("llm_calls_total", "AI calls by provider, model and result."),
  llmDuration: registry.histogram("llm_call_duration_seconds", "AI call latency."),
  llmTokens: registry.counter(
    "llm_tokens_total",
    "AI tokens by provider and kind (input, output, cache_read, cache_write)."
  )
};
