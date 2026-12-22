// HUD 表示用の数値整形。
import {
  SECONDS_PER_DAY, SECONDS_PER_HOUR, julianDateToCalendarDate, type TdbJulianDate,
} from '../physics/time';
import type { ProjectionMode } from '../math/projection';

// 値と単位に分けた表記(例: 値 "1.23"・単位 "km")。非有限値は値が "---" で単位は空。
export interface ValueParts {
  readonly value: string;
  readonly unit: string;
}

// パネル用距離の値と単位。fmtDist はこれを連結したもの。
export function fmtDistParts(m: number): ValueParts {
  if (!isFinite(m)) return { value: '---', unit: '' };
  if (Math.abs(m) >= 1e6) return { value: (m / 1e6).toFixed(2), unit: 'Mm' };
  if (Math.abs(m) >= 1e3) return { value: (m / 1e3).toFixed(2), unit: 'km' };
  return { value: m.toFixed(0), unit: 'm' };
}

// パネル用距離表記(例: "420 m" / "1.23 km" / "1.50 Mm")
export function fmtDist(m: number): string {
  const { value, unit } = fmtDistParts(m);
  return unit === '' ? value : `${value} ${unit}`;
}

// マーカーラベル用コンパクト距離表記(例: "420m" / "2.2km")
export function fmtMarkerDist(m: number, kmDecimals = 1): string {
  return Math.abs(m) >= 1000 ? `${(m / 1000).toFixed(kmDecimals)}km` : `${m.toFixed(0)}m`;
}

// パネル用電力量表記(例: "820 kJ" / "1.50 MJ")
export function fmtEnergy(j: number): string {
  if (!isFinite(j)) return '---';
  if (Math.abs(j) >= 1e6) return `${(j / 1e6).toFixed(2)} MJ`;
  if (Math.abs(j) >= 1e3) return `${(j / 1e3).toFixed(0)} kJ`;
  return `${j.toFixed(0)} J`;
}

// パネル用速度の値と単位。fmtSpeed はこれを連結したもの。
export function fmtSpeedParts(ms: number): ValueParts {
  if (!isFinite(ms)) return { value: '---', unit: '' };
  if (Math.abs(ms) >= 1000) return { value: (ms / 1000).toFixed(2), unit: 'km/s' };
  return { value: ms.toFixed(1), unit: 'm/s' };
}

// パネル用速度表記(例: "7.80 km/s" / "12.3 m/s")
export function fmtSpeed(ms: number): string {
  const { value, unit } = fmtSpeedParts(ms);
  return unit === '' ? value : `${value} ${unit}`;
}

// m/s 固定の速度表記(例: "12.3 m/s" / "7660.0 m/s")。km/s へ換算せず、
// 非有限値もそのまま出す — fmtSpeed とは契約が違う。
export function fmtSpeedMps(ms: number): string {
  return `${ms.toFixed(1)} m/s`;
}

// 質量の桁区切り表記(例: "1,000 kg")。丸めも非有限値・負値のクランプもせず、
// 小数部と非有限値はそのまま出す — 燃焼管理・建造パネルの kg 表記とは契約が違う。
export function fmtKg(kg: number): string {
  return `${kg.toLocaleString()} kg`;
}

// パネル用傾斜角表記(例: "51.64°")。非有限値は "---"。
export function fmtInclinationDeg(deg: number): string {
  return isFinite(deg) ? `${deg.toFixed(2)}°` : '---';
}

// 比率の百分率表記(例: "42%")。丸めは Math.round のまま(負値もそのまま出す)。
export function fmtPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

// レンズ要約表記(例: "平行投影" / "透視 60°")。平行投影では画角を使わない。
export function fmtLensSummary(projection: ProjectionMode, fovDeg: number): string {
  return projection === 'orthographic' ? '平行投影' : `透視 ${fovDeg.toFixed(0)}°`;
}

// ランの元期(simTime=0 が指す絶対時刻)を、fmtDateTime へ渡せる unix 秒相当へ変換する。
// simTime を足せばその瞬間の表示用 unix 秒になる。Date.UTC は西暦 0〜99 年を 1900+year
// として解釈するため、年だけは setUTCFullYear で明示的に再設定する — 開始日時は西暦0年以降を受ける。
export function epochUnixSeconds(epoch: TdbJulianDate): number {
  const c = julianDateToCalendarDate(epoch);
  const date = new Date(0);
  date.setUTCFullYear(c.year, c.month - 1, c.day);
  date.setUTCHours(c.hour, c.minute, c.second, 0);
  return date.getTime() / 1000;
}

// UTC 絶対時刻を ISO 8601 (例: "2026-08-08T14:16:00") で表記する。toISOString() の
// 拡張年表記(4桁を超える年に符号を前置する形式)は遠未来の年代表記と整合しないため使わず、
// 各成分を直接取り出して組む。
export function fmtDateTime(unixSec: number): string {
  if (!isFinite(unixSec)) return '-------------------';
  const d = new Date(unixSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  return `${y}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

// 経過秒 sec を単位付きで表記する(例: "0Y-01M-02D-03h-04m-05s")。年だけ自由桁、
// 月日時分秒は2桁固定。1970-01-01T00:00:00 UTC を経過0とする換算(年月日は暦通りの繰り上がり)。
export function fmtElapsedUnits(sec: number): string {
  if (!isFinite(sec)) return '--';
  const d = new Date(Math.max(0, sec) * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = d.getUTCFullYear() - 1970;
  const mo = pad(d.getUTCMonth());
  const day = pad(d.getUTCDate() - 1);
  return `${y}Y-${mo}M-${day}D-${pad(d.getUTCHours())}h-${pad(d.getUTCMinutes())}m-${pad(d.getUTCSeconds())}s`;
}

// 経過秒 sec を、目盛り間隔 unitHintSec が示す単位で表記する
// (1時間未満なら分、1日未満なら時間、30日未満なら日、それ以上は1ヶ月=30日換算の月)。
// 例: "30m" / "6h" / "10d" / "3mo"
export function fmtDuration(sec: number, unitHintSec: number): string {
  if (!isFinite(sec)) return '--';
  if (sec === 0) return '0';
  if (unitHintSec < SECONDS_PER_HOUR) return `${Math.round(sec / 60)}m`;
  if (unitHintSec < SECONDS_PER_DAY) return `${Math.round(sec / SECONDS_PER_HOUR)}h`;
  if (unitHintSec < 30 * SECONDS_PER_DAY) return `${Math.round(sec / SECONDS_PER_DAY)}d`;
  return `${Math.round(sec / (30 * SECONDS_PER_DAY))}mo`;
}

// "HH:MM:SS"
export function fmtTime(s: number): string {
  if (!isFinite(s)) return '--:--:--';
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / SECONDS_PER_HOUR);
  const m = Math.floor((t % SECONDS_PER_HOUR) / 60);
  const sec = t % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}
