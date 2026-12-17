import * as assert from 'node:assert/strict';
import {
  fmtDist, fmtDistParts, fmtInclinationDeg, fmtKg, fmtLensSummary, fmtPercent, fmtSpeed, fmtSpeedMps, fmtSpeedParts,
} from '../../src/hud-kit/format';
import { worstAlarmLevel } from '../../src/hud-kit/alarm-level-ui';
import { test } from '../harness';

// HUD の値と単位の分け方(距離は m/km/Mm、速度は m/s・km/s の境界)と、段の重さの順を確かめる。
export function register(): void {
  // 単位境界の前後と、表示値・単位への分解結果を確認する。
  test('hud format: distance parts switch unit at 1 km and 1 Mm, and join back to fmtDist', () => {
    assert.deepEqual(fmtDistParts(420), { value: '420', unit: 'm' });
    assert.deepEqual(fmtDistParts(1000), { value: '1.00', unit: 'km' });
    assert.deepEqual(fmtDistParts(420_000), { value: '420.00', unit: 'km' });
    assert.deepEqual(fmtDistParts(1.5e6), { value: '1.50', unit: 'Mm' });
    assert.deepEqual(fmtDistParts(Number.NaN), { value: '---', unit: '' });
    for (const m of [420, 1000, 60_000, 384_400_000, Number.POSITIVE_INFINITY]) {
      const { value, unit } = fmtDistParts(m);
      assert.equal(fmtDist(m), unit === '' ? value : `${value} ${unit}`);
    }
  });

  test('hud format: speed parts switch unit at 1000 m/s', () => {
    assert.deepEqual(fmtSpeedParts(12.34), { value: '12.3', unit: 'm/s' });
    assert.deepEqual(fmtSpeedParts(-67.6), { value: '-67.6', unit: 'm/s' });
    assert.deepEqual(fmtSpeedParts(7660), { value: '7.66', unit: 'km/s' });
    assert.deepEqual(fmtSpeedParts(Number.NaN), { value: '---', unit: '' });
    assert.equal(fmtSpeed(7660), '7.66 km/s');
    assert.equal(fmtSpeed(Number.NaN), '---');
  });

  test('hud format: m/s speed keeps one decimal without km/s conversion or non-finite guard', () => {
    assert.equal(fmtSpeedMps(12.34), '12.3 m/s');
    assert.equal(fmtSpeedMps(0), '0.0 m/s');
    assert.equal(fmtSpeedMps(-0), '0.0 m/s');
    assert.equal(fmtSpeedMps(-0.04), '-0.0 m/s');
    assert.equal(fmtSpeedMps(0.25), '0.3 m/s');
    assert.equal(fmtSpeedMps(-0.25), '-0.3 m/s');
    assert.equal(fmtSpeedMps(999.95), '1000.0 m/s');
    assert.equal(fmtSpeedMps(7660), '7660.0 m/s');
    assert.equal(fmtSpeedMps(Number.NaN), 'NaN m/s');
    assert.equal(fmtSpeedMps(Number.POSITIVE_INFINITY), 'Infinity m/s');
    assert.equal(fmtSpeedMps(Number.NEGATIVE_INFINITY), '-Infinity m/s');
  });

  test('hud format: kg mass groups digits without rounding or non-finite guard', () => {
    assert.equal(fmtKg(0), '0 kg');
    assert.equal(fmtKg(-0), '-0 kg');
    assert.equal(fmtKg(999), '999 kg');
    assert.equal(fmtKg(1000), `${(1000).toLocaleString()} kg`);
    assert.equal(fmtKg(1234567.891), `${(1234567.891).toLocaleString()} kg`);
    assert.equal(fmtKg(0.5), '0.5 kg');
    assert.equal(fmtKg(-1234.5), `${(-1234.5).toLocaleString()} kg`);
    assert.equal(fmtKg(Number.NaN), 'NaN kg');
    assert.equal(fmtKg(Number.POSITIVE_INFINITY), `${Number.POSITIVE_INFINITY.toLocaleString()} kg`);
    assert.equal(fmtKg(Number.NEGATIVE_INFINITY), `${Number.NEGATIVE_INFINITY.toLocaleString()} kg`);
  });

  test('hud format: inclination degrees keep two decimals and dash non-finite values', () => {
    assert.equal(fmtInclinationDeg(51.64), '51.64°');
    assert.equal(fmtInclinationDeg(0), '0.00°');
    assert.equal(fmtInclinationDeg(-0), '0.00°');
    assert.equal(fmtInclinationDeg(179.999), '180.00°');
    assert.equal(fmtInclinationDeg(Number.NaN), '---');
    assert.equal(fmtInclinationDeg(Number.POSITIVE_INFINITY), '---');
    assert.equal(fmtInclinationDeg(Number.NEGATIVE_INFINITY), '---');
  });

  test('hud format: lens summary ignores fov when orthographic and rounds fov when perspective', () => {
    assert.equal(fmtLensSummary('orthographic', 60), '平行投影');
    assert.equal(fmtLensSummary('orthographic', Number.NaN), '平行投影');
    assert.equal(fmtLensSummary('orthographic', Number.POSITIVE_INFINITY), '平行投影');
    assert.equal(fmtLensSummary('perspective', 60), '透視 60°');
    assert.equal(fmtLensSummary('perspective', 59.49), '透視 59°');
    assert.equal(fmtLensSummary('perspective', 59.5), '透視 60°');
    assert.equal(fmtLensSummary('perspective', -0), '透視 0°');
    assert.equal(fmtLensSummary('perspective', Number.NaN), '透視 NaN°');
    assert.equal(fmtLensSummary('perspective', Number.POSITIVE_INFINITY), '透視 Infinity°');
    assert.equal(fmtLensSummary('perspective', Number.NEGATIVE_INFINITY), '透視 -Infinity°');
  });

  test('hud format: percent rounds the ratio with Math.round and keeps non-finite values', () => {
    assert.equal(fmtPercent(0), '0%');
    assert.equal(fmtPercent(-0), '0%');
    assert.equal(fmtPercent(0.42), '42%');
    assert.equal(fmtPercent(1), '100%');
    assert.equal(fmtPercent(0.424), '42%');
    assert.equal(fmtPercent(0.425), '43%');
    assert.equal(fmtPercent(-0.425), '-42%');
    assert.equal(fmtPercent(-1), '-100%');
    assert.equal(fmtPercent(Number.NaN), 'NaN%');
    assert.equal(fmtPercent(Number.POSITIVE_INFINITY), 'Infinity%');
    assert.equal(fmtPercent(Number.NEGATIVE_INFINITY), '-Infinity%');
  });

  test('hud format: worst alarm level picks warning over caution over normal', () => {
    assert.equal(worstAlarmLevel(), 'normal');
    assert.equal(worstAlarmLevel('normal', 'normal'), 'normal');
    assert.equal(worstAlarmLevel('normal', 'caution'), 'caution');
    assert.equal(worstAlarmLevel('caution', 'warning', 'normal'), 'warning');
  });
}
