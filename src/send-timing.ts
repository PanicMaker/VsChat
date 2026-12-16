import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import * as log from './logger';

// Only monotonic durations leave either process. An attempt can cross awaits,
// overlap another send, or make several platform calls under existing policy.
type Phase = 'hostPrep' | 'transportPrep' | 'uploadPrep' | 'upload' | 'merge' | 'platform' | 'afterResponse';
const current = new AsyncLocalStorage<SendTiming>();

export function sendPhase(phase: Phase): void {
  current.getStore()?.enter(phase);
}

function record(fields: Record<string, unknown>, level: 'info' | 'debug' = 'info'): void {
  // A disposed output channel must never change a send outcome.
  try { log[level]('[Send timing]', fields); } catch {}
}

export class SendTiming {
  private phase: Phase = 'hostPrep';
  private since: number;
  private closed = false;
  private durations: Partial<Record<Phase, number>> = {};
  private platformCalls = 0;

  constructor(readonly operationId: string, private readonly started: number,
    private readonly kind?: 'text' | 'image' | 'file') {
    this.since = started;
  }

  run<T>(fn: () => T): T {
    return current.run(this, fn);
  }

  private accumulate(now: number): void {
    this.durations[this.phase] = (this.durations[this.phase] ?? 0) + now - this.since;
    this.since = now;
  }

  enter(phase: Phase): void {
    if (this.closed) return;
    const now = performance.now();
    this.accumulate(now);
    this.phase = phase;
    if (phase === 'platform') this.platformCalls++;
    record({ operationId: this.operationId, phase, hostElapsedMs: Math.round(now - this.started) }, 'debug');
  }

  finish(outcome: 'sent' | 'uncertain' | 'failed'): void {
    if (this.closed) return;
    this.closed = true;
    const now = performance.now();
    this.accumulate(now);
    const stagesMs = Object.fromEntries(Object.entries(this.durations).map(([key, ms]) => [key, Math.round(ms)]));
    record({ operationId: this.operationId, kind: this.kind, outcome, lastPhase: this.phase, stagesMs,
      platformCalls: this.platformCalls, hostTotalMs: Math.round(now - this.started) });
  }
}

// Webview messages are untrusted. Never forward arbitrary fields, strings,
// request IDs, error details or payloads to the output channel.
export function recordClientTiming(operationId: string, value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const input = value as Record<string, unknown>;
  const metrics: Record<string, number> = {};
  for (const key of ['draftMs', 'busyDomMs', 'busyFrameMs', 'postStartMs', 'postSyncMs', 'ackRoundTripMs', 'resultMs']) {
    const ms = input[key];
    if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= 86400000) metrics[key] = Math.round(ms);
  }
  if (Object.keys(metrics).length) record({ operationId, client: metrics });
}
