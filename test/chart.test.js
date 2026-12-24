import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAge,
  linearScale,
  linePath,
  nearestPoint,
  niceTicks,
  seriesStyle,
  splitSegments,
  temperatureAxis,
  timeTicks,
  typicalGap,
  valueAt,
} from '../public/chart.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

test('linearScale maps the domain onto the range', () => {
  const scale = linearScale(0, 10, 100, 200);
  assert.equal(scale(0), 100);
  assert.equal(scale(5), 150);
  assert.equal(scale(10), 200);
});

test('linearScale supports an inverted range', () => {
  const scale = linearScale(18, 22, 300, 0);
  assert.equal(scale(18), 300);
  assert.equal(scale(22), 0);
  assert.equal(scale(20), 150);
});

test('linearScale centres everything for an empty domain', () => {
  const scale = linearScale(5, 5, 0, 100);
  assert.equal(scale(5), 50);
});

test('niceTicks covers the data with round steps', () => {
  assert.deepEqual(niceTicks(18.2, 22.7, 5), [18, 19, 20, 21, 22, 23]);
});

test('niceTicks uses fractional steps for a narrow range', () => {
  assert.deepEqual(niceTicks(20.1, 20.9, 5), [20, 20.2, 20.4, 20.6, 20.8, 21]);
});

test('niceTicks widens a flat range', () => {
  assert.deepEqual(niceTicks(20, 20, 5), [19, 19.5, 20, 20.5, 21]);
});

test('niceTicks handles negative temperatures', () => {
  assert.deepEqual(niceTicks(-4, 6, 5), [-4, -2, 0, 2, 4, 6]);
});

test('timeTicks picks a step that fits the maximum count', () => {
  const start = Date.UTC(2026, 11, 21, 6, 10);
  const end = Date.UTC(2026, 11, 21, 12, 10);
  assert.deepEqual(timeTicks(start, end, 6, 0), [
    Date.UTC(2026, 11, 21, 7),
    Date.UTC(2026, 11, 21, 8),
    Date.UTC(2026, 11, 21, 9),
    Date.UTC(2026, 11, 21, 10),
    Date.UTC(2026, 11, 21, 11),
    Date.UTC(2026, 11, 21, 12),
  ]);
});

test('timeTicks aligns daily ticks to local midnight', () => {
  const offset = -HOUR;
  const start = Date.UTC(2026, 5, 18, 12);
  const end = Date.UTC(2026, 5, 21, 12);
  assert.deepEqual(timeTicks(start, end, 4, offset), [
    Date.UTC(2026, 5, 18, 23),
    Date.UTC(2026, 5, 19, 23),
    Date.UTC(2026, 5, 20, 23),
  ]);
});

test('timeTicks falls back to yearly steps for very long spans', () => {
  const ticks = timeTicks(0, 20 * 365 * DAY, 4, 0);
  assert.equal(ticks[1] - ticks[0], 365 * DAY);
});

test('splitSegments breaks the line where readings are missing', () => {
  const points = [
    { x: 0, y: 20 },
    { x: 5 * MINUTE, y: 20 },
    { x: 60 * MINUTE, y: 21 },
    { x: 65 * MINUTE, y: 21 },
    { x: 200 * MINUTE, y: 22 },
  ];
  const segments = splitSegments(points, 12 * MINUTE);
  assert.deepEqual(
    segments.map((segment) => segment.map((point) => point.x / MINUTE)),
    [[0, 5], [60, 65], [200]],
  );
});

test('splitSegments keeps points exactly one gap apart together', () => {
  const points = [
    { x: 0, y: 20 },
    { x: 10, y: 20 },
  ];
  assert.equal(splitSegments(points, 10).length, 1);
});

test('splitSegments returns nothing for no points', () => {
  assert.deepEqual(splitSegments([], 1000), []);
});

test('linePath draws a move followed by lines', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 5, y: 10 },
    { x: 10, y: 5 },
  ];
  const path = linePath(points, linearScale(0, 10, 0, 100), linearScale(0, 10, 100, 0));
  assert.equal(path, 'M0.0,100.0 L50.0,0.0 L100.0,50.0');
});

test('nearestPoint finds the closest point by x', () => {
  const points = [
    { x: 0, y: 1 },
    { x: 10, y: 2 },
    { x: 20, y: 3 },
  ];
  assert.equal(nearestPoint(points, 4).x, 0);
  assert.equal(nearestPoint(points, 6).x, 10);
  assert.equal(nearestPoint(points, 1000).x, 20);
  assert.equal(nearestPoint(points, -1000).x, 0);
});

test('nearestPoint returns null for no points', () => {
  assert.equal(nearestPoint([], 5), null);
});

test('formatAge describes how old a reading is', () => {
  assert.equal(formatAge(0), 'just now');
  assert.equal(formatAge(59), 'just now');
  assert.equal(formatAge(60), '1 min ago');
  assert.equal(formatAge(59 * 60), '59 min ago');
  assert.equal(formatAge(60 * 60), '1 hour ago');
  assert.equal(formatAge(5 * 60 * 60), '5 hours ago');
  assert.equal(formatAge(24 * 60 * 60), '1 day ago');
  assert.equal(formatAge(3 * 24 * 60 * 60), '3 days ago');
});

test('temperatureAxis leaves at least one degree above and below, rounded out to whole degrees', () => {
  const axis = temperatureAxis(18.4, 22.7, 6);
  assert.equal(axis.min, 17);
  assert.equal(axis.max, 24);
  assert.deepEqual(axis.ticks, [18, 20, 22, 24]);
});

test('temperatureAxis leaves exactly one degree around whole temperatures', () => {
  const axis = temperatureAxis(19, 22, 6);
  assert.equal(axis.min, 18);
  assert.equal(axis.max, 23);
  assert.deepEqual(axis.ticks, [18, 19, 20, 21, 22, 23]);
});

test('temperatureAxis handles a single flat temperature', () => {
  const axis = temperatureAxis(20.3, 20.3, 6);
  assert.equal(axis.min, 19);
  assert.equal(axis.max, 22);
  assert.deepEqual(axis.ticks, [19, 20, 21, 22]);
});

test('temperatureAxis handles temperatures below zero', () => {
  const axis = temperatureAxis(-3.5, 2, 6);
  assert.equal(axis.min, -5);
  assert.equal(axis.max, 3);
  assert.deepEqual(axis.ticks, [-4, -2, 0, 2]);
});

test('temperatureAxis uses wider steps for a wide range', () => {
  const axis = temperatureAxis(-10, 35, 6);
  assert.equal(axis.min, -11);
  assert.equal(axis.max, 36);
  assert.deepEqual(axis.ticks, [-10, 0, 10, 20, 30]);
});

test('seriesStyle gives 24 rooms a different colour and dash', () => {
  assert.deepEqual(seriesStyle(0), { colour: 'var(--series-1)', dash: '' });
  assert.deepEqual(seriesStyle(7), { colour: 'var(--series-8)', dash: '' });
  assert.deepEqual(seriesStyle(8), { colour: 'var(--series-1)', dash: '6 4' });
  const styles = Array.from({ length: 24 }, (_, index) => JSON.stringify(seriesStyle(index)));
  assert.equal(new Set(styles).size, 24);
});

test('typicalGap widens for a series with sparse readings', () => {
  const points = [{ x: 0 }, { x: 15 * MINUTE }, { x: 30 * MINUTE }, { x: 120 * MINUTE }];
  assert.equal(typicalGap(points, 5 * MINUTE), 37.5 * MINUTE);
});

test('typicalGap is never shorter than the given gap', () => {
  assert.equal(typicalGap([{ x: 0 }, { x: MINUTE }], 5 * MINUTE), 5 * MINUTE);
  assert.equal(typicalGap([{ x: 0 }], 5 * MINUTE), 5 * MINUTE);
  assert.equal(typicalGap([], 5 * MINUTE), 5 * MINUTE);
});

test('valueAt reads along the line between two points', () => {
  const points = [{ x: 0, y: 8 }, { x: 10, y: 10 }];
  assert.equal(valueAt(points, 0, 20, 0), 8);
  assert.equal(valueAt(points, 5, 20, 0), 9);
  assert.equal(valueAt(points, 10, 20, 0), 10);
});

test('valueAt holds the last value only for the time given', () => {
  const points = [{ x: 0, y: 8 }, { x: 10, y: 10 }];
  assert.equal(valueAt(points, 30, 20, 20), 10);
  assert.equal(valueAt(points, 31, 20, 20), null);
  assert.equal(valueAt(points, 11, 20, 0), null);
});

test('valueAt is empty in a gap, before the first point and with no points', () => {
  const points = [{ x: 0, y: 8 }, { x: 100, y: 10 }];
  assert.equal(valueAt(points, 50, 20, 20), null);
  assert.equal(valueAt(points, -1, 20, 20), null);
  assert.equal(valueAt([], 0, 20, 20), null);
});
