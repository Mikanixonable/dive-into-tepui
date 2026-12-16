// 直近ノードの実行の規則: 実行時刻を過ぎたノードの消化と、接近・達成の記録。
import { clamp } from '../../math/scalar';
import {
  deserializeKinematicState, serializeKinematicState, type KinematicState, type SerializedKinematicState,
} from '../../physics/kinematic-state';
import { type OrbitalElements, orbitalElementsOf } from '../../physics/elements';
import { strongestAttractor } from '../../physics/attractor';
import { dot, sameVec } from '../../math/vec3';
import { NODE_APPROACH_LEAD } from './plan';
import type { CelestialBody } from '../../physics/celestial-body';
import type { RunEventSink } from '../run-events';
import type { Controllable } from '../dynamic/entity/controllable';

// マニューバ達成判定(計画軌道への接近許容)
const NODE_TOL_SMA = 0.02 / 3; // 長半径の相対誤差
const NODE_TOL_ECC = 0.02 / 3; // 離心率差
const NODE_TOL_PLANE_DEG = 2.0 / 3; // 軌道面の角度差 [deg]

// 実行時刻をこれだけ過ぎたノードは計画から落とす [s]。多少の遅れなら噴射できる猶予。
const NODE_EXPIRE_GRACE = 60;

// 計画ノードの規則の直列化した形。
export interface SerializedPlanNodeRules {
  // 接近を記録したノード。まだどのノードについても記録していなければ null。
  readonly approachNotified: SerializedKinematicState | null;
}

export class PlanNodeRules {
  // events は接近・達成を記録する先。approachNotified は接近を記録したノードで、省けば未記録で始める。
  private constructor(
    private readonly events: RunEventSink,
    private approachNotified: KinematicState | null = null,
  ) {}

  // どのノードの接近もまだ記録していない状態で始める。
  public static create(events: RunEventSink): PlanNodeRules {
    return new PlanNodeRules(events);
  }

  // 直列化した規則の状態を復元する。
  public static deserialize(serialized: SerializedPlanNodeRules, events: RunEventSink): PlanNodeRules {
    const { approachNotified } = serialized;
    return new PlanNodeRules(events, approachNotified && deserializeKinematicState(approachNotified));
  }

  // 直列化した形へ変換する。
  public serialize(): SerializedPlanNodeRules {
    const node = this.approachNotified;
    return { approachNotified: node && serializeKinematicState(node) };
  }

  // 実行時刻を過ぎたノードを計画から落とし、直近ノードへの接近と計画軌道の達成を
  // ノードごとに一度だけ記録する。操作対象がいなければ何もしない。
  // 到着ノードが猶予で落ちれば、指令は失効として止まる(PLAN.md「航行指令」)。
  public update(controlled: Controllable | null, simTime: number, celestialBodies: readonly CelestialBody[]): void {
    if (!controlled) return;
    const plan = controlled.plan;
    const arrivalBefore = plan.navigationCommandArrival;
    plan.consumeNodesUpTo(simTime - NODE_EXPIRE_GRACE, controlled.motion.state);
    // 達成による消化はこの後で別に走るので、ここで消えた到着は猶予による失効だけが原因になる。
    if (expiredNavigationCommandArrival(arrivalBefore, plan.navigationCommandArrival) !== null) {
      plan.cancelNavigationCommand();
      this.events.record({ kind: 'navigationCommandExpired', ship: controlled.name });
    }

    const node = plan.firstNode();
    // 窓の手前の操作対象はまだ噴射前の軌道にいるので、接近と達成は窓に入ってから記録する。
    if (node && simTime >= node.t - NODE_APPROACH_LEAD) {
      this.notifyApproach(node);
      this.notifyAchieved(node, controlled, celestialBodies, simTime);
    }
  }

  // 実行の窓に入ったことを記録する。
  private notifyApproach(node: KinematicState): void {
    // 編集のたびにノードは別の状態へ置き換わるので、同じノードかは値の一致で見る。
    if (this.approachNotified !== null && sameState(this.approachNotified, node)) return;
    this.approachNotified = node;
    this.events.record({ kind: 'maneuverNodeApproaching' });
  }

  // 操作対象の軌道が目標軌道に十分近づいていれば達成を記録する。ノードと操作対象で最も強く引く
  // 天体が違えば、要素同士の比較自体が意味を持たないので判定しない。
  private notifyAchieved(
    node: KinematicState, controlled: Controllable,
    celestialBodies: readonly CelestialBody[], pivot: number,
  ): void {
    const plan = controlled.plan;
    const controlledCenter = strongestAttractor(
      controlled.motion.state.r, celestialBodies, pivot,
    );
    const nodeCenter = strongestAttractor(node.r, celestialBodies, pivot);
    if (controlledCenter.id !== nodeCenter.id) return;
    const targetEl = orbitalElementsOf(node, nodeCenter, pivot);
    const controlledEl = controlled.motion.orbitalElementsAround(controlledCenter, pivot);
    if (!controlledEl || !targetEl || !orbitalElementsClose(controlledEl, targetEl)) return;
    // 同時刻のノードはまとめて落ちるので、残り件数は落とした後に数える。
    plan.consumeNodesUpTo(node.t, controlled.motion.state);
    this.events.record({ kind: 'maneuverNodeAchieved', remaining: plan.nodes.length });
  }
}

// 猶予による消化の前後で到着の記録を読み、到着ノードがその消化で落ちたときに
// 落ちた到着予定時刻 [simTime s] を返す。消化の前に記録が無い・消化の後も残っている
// ときは null。達成による消化は猶予の消化とは別の呼び出しで行うので、ここで
// 消えた到着は失効だけが原因になる。
export function expiredNavigationCommandArrival(
  arrivalBefore: number | null, arrivalAfter: number | null,
): number | null {
  return arrivalBefore !== null && arrivalAfter === null ? arrivalBefore : null;
}

// 2つの状態の時刻・位置・速度がすべて厳密に一致するか。
function sameState(a: KinematicState, b: KinematicState): boolean {
  return a.t === b.t && sameVec(a.r, b.r) && sameVec(a.v, b.v);
}

// 2 軌道の近さ判定(長半径・離心率・軌道面)
function orbitalElementsClose(a: OrbitalElements, b: OrbitalElements): boolean {
  if (!isFinite(a.a) || !isFinite(b.a) || a.a <= 0 || b.a <= 0) return false;
  const planeCos = clamp(dot(a.hHat, b.hHat), -1, 1);
  return (
    Math.abs(a.a - b.a) / b.a < NODE_TOL_SMA &&
    Math.abs(a.e - b.e) < NODE_TOL_ECC &&
    (Math.acos(planeCos) * 180) / Math.PI < NODE_TOL_PLANE_DEG
  );
}
