/** Runs multi-portfolio comparison in a dedicated Web Worker. */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComparisonRequest, ComparisonResults } from '../engine/comparison';
import type { ComparisonWorkerMessage } from '../engine/comparisonWorker';

export type ComparisonStatus =
  | { kind: 'idle' }
  | { kind: 'running'; progress: number; candidateIndex: number; candidateCount: number }
  | { kind: 'error'; message: string };

export function useComparison(onDone: (r: ComparisonResults, req: ComparisonRequest) => void) {
  const [status, setStatus] = useState<ComparisonStatus>({ kind: 'idle' });
  const worker = useRef<Worker | null>(null);

  useEffect(() => () => {
    worker.current?.terminate();
    worker.current = null;
  }, []);

  const cancel = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    setStatus({ kind: 'idle' });
  }, []);

  const run = useCallback((req: ComparisonRequest) => {
    worker.current?.terminate();
    const w = new Worker(new URL('../engine/comparisonWorker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    setStatus({ kind: 'running', progress: 0, candidateIndex: 0, candidateCount: req.candidates.length });
    w.onmessage = (e: MessageEvent<ComparisonWorkerMessage>) => {
      if (worker.current !== w) return;
      const m = e.data;
      if (m.type === 'progress') {
        setStatus({
          kind: 'running',
          progress: m.done / Math.max(1, m.total),
          candidateIndex: m.candidateIndex,
          candidateCount: m.candidateCount,
        });
      } else {
        w.terminate();
        worker.current = null;
        if (m.type === 'done') {
          setStatus({ kind: 'idle' });
          onDone(m.results, req);
        } else {
          setStatus({ kind: 'error', message: m.message });
        }
      }
    };
    w.onerror = (e) => {
      if (worker.current !== w) return;
      w.terminate();
      worker.current = null;
      setStatus({ kind: 'error', message: e.message || 'Worker error' });
    };
    w.postMessage(req);
  }, [onDone]);

  return { status, run, cancel };
}
