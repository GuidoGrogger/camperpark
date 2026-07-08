// Web Worker: führt die Ideallinien-Planung aus, damit die UI nicht einfriert.
import type { PlanRequest, PlanResponse } from '../types.ts';
import { planPath } from './hybridAStar.ts';

self.onmessage = (ev: MessageEvent<PlanRequest>) => {
  const msg = ev.data;
  if (msg.type !== 'plan') return;
  const post = (r: PlanResponse) => (self as unknown as Worker).postMessage(r);
  try {
    const out = planPath(
      msg.start,
      msg.goal,
      msg.grid,
      msg.profile,
      msg.safetyMargin,
      (expansions) => post({ type: 'progress', reqId: msg.reqId, expansions })
    );
    if (out.result) {
      post({ type: 'result', reqId: msg.reqId, result: out.result });
    } else {
      post({
        type: 'failure',
        reqId: msg.reqId,
        message: out.failure ?? 'Planung fehlgeschlagen.',
        fallback: out.fallback,
      });
    }
  } catch (err) {
    post({
      type: 'failure',
      reqId: msg.reqId,
      message: `Interner Planerfehler: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
};
