// 艦の計画の列が持つ航行指令のうち、最も早い到着予定時刻を読む。
import type { Plan } from '../plan/plan';

// 計画の列が持つ航行指令の到着予定時刻のうち、最も早いもの。指令が無ければ null。
export function nextNavigationCommandArrival(plans: readonly Plan[]): number | null {
  let next: number | null = null;
  for (const plan of plans) {
    const arrival = plan.navigationCommandArrival;
    if (arrival !== null && (next === null || arrival < next)) next = arrival;
  }
  return next;
}
