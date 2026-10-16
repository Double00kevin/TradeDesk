// The provider history window of a time chart: whole days before the open of the store's session.
import { sessionStart as sessionOpenAt } from '../../core/session.mjs';

/**
 * End (seconds) of a chart's history request: the open of the session holding `sessionStartUs`.
 * A replay store holds a seed (its first recorded event, replay.firstUs) until the first print
 * establishes the session; the seed and the established start give the same end. 0 without a session.
 */
export function historyEndS(exchange: string, sessionStartUs: number): number {
  return sessionStartUs > 0 ? Math.floor(sessionOpenAt(exchange || 'CME', sessionStartUs / 1000) / 1000) : 0;
}
