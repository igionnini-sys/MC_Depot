/// <reference lib="webworker" />
import { runPortfolioComparison, type ComparisonRequest, type ComparisonResults } from './comparison';

export type ComparisonWorkerMessage =
  | { type: 'progress'; done: number; total: number; candidateIndex: number; candidateCount: number }
  | { type: 'done'; results: ComparisonResults }
  | { type: 'error'; message: string };

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = (e: MessageEvent<ComparisonRequest>) => {
  try {
    const results = runPortfolioComparison(e.data, (done, total, candidateIndex, candidateCount) => {
      self.postMessage({ type: 'progress', done, total, candidateIndex, candidateCount } satisfies ComparisonWorkerMessage);
    });
    const transfer: Transferable[] = [];
    for (const item of results.items) {
      transfer.push(
        item.trajectory.p10.buffer,
        item.trajectory.p25.buffer,
        item.trajectory.p50.buffer,
        item.trajectory.p75.buffer,
        item.trajectory.p90.buffer,
      );
    }
    self.postMessage({ type: 'done', results } satisfies ComparisonWorkerMessage, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies ComparisonWorkerMessage);
  }
};
