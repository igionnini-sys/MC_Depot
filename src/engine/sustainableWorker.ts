/// <reference lib="webworker" />
import { sustainableWithdrawals, type SustainableResult } from './sustainable';
import type { SimulationRequest } from './types';

export type SustainableWorkerMessage =
  | { type: 'progress'; done: number; total: number }
  | { type: 'done'; result: SustainableResult }
  | { type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<SimulationRequest>) => {
  try {
    const result = sustainableWithdrawals(e.data, {
      onProgress: (done, total) => ctx.postMessage({ type: 'progress', done, total } satisfies SustainableWorkerMessage),
    });
    ctx.postMessage({ type: 'done', result } satisfies SustainableWorkerMessage);
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies SustainableWorkerMessage);
  }
};
