/** Runs the maximum-sustainable-withdrawal search in its own Web Worker, after the main simulation. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { SustainableResult } from '../engine/sustainable';
import type { SustainableWorkerMessage } from '../engine/sustainableWorker';
import type { SimulationRequest } from '../engine/types';

export type SustainableState =
  | { kind: 'idle' }
  | { kind: 'running'; progress: number }
  | { kind: 'done'; result: SustainableResult }
  | { kind: 'error'; message: string };

export function useSustainable() {
  const [state, setState] = useState<SustainableState>({ kind: 'idle' });
  const worker = useRef<Worker | null>(null);

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  const cancel = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    setState({ kind: 'idle' });
  }, []);

  const run = useCallback((req: SimulationRequest) => {
    worker.current?.terminate();
    const w = new Worker(new URL('../engine/sustainableWorker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    setState({ kind: 'running', progress: 0 });
    w.onmessage = (e: MessageEvent<SustainableWorkerMessage>) => {
      if (worker.current !== w) return;
      const m = e.data;
      if (m.type === 'progress') {
        setState({ kind: 'running', progress: m.done / Math.max(1, m.total) });
        return;
      }
      w.terminate();
      worker.current = null;
      setState(m.type === 'done' ? { kind: 'done', result: m.result } : { kind: 'error', message: m.message });
    };
    w.onerror = (e) => {
      if (worker.current !== w) return;
      w.terminate();
      worker.current = null;
      setState({ kind: 'error', message: e.message || 'Worker error' });
    };
    w.postMessage(req);
  }, []);

  return { state, run, cancel };
}
