export function linearScale(domainMin, domainMax, rangeMin, rangeMax) {
  const span = domainMax - domainMin;
  return (value) => {
    if (span === 0) {
      return (rangeMin + rangeMax) / 2;
    }
    return rangeMin + ((value - domainMin) / span) * (rangeMax - rangeMin);
  };
}

export function niceTicks(min, max, target) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const rough = (max - min) / target;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  let step = 10 * magnitude;
  if (normalised <= 1) {
    step = magnitude;
  } else if (normalised <= 2) {
    step = 2 * magnitude;
  } else if (normalised <= 5) {
    step = 5 * magnitude;
  }
  const first = Math.floor(min / step) * step;
  const last = Math.ceil(max / step) * step;
  const ticks = [];
  for (let index = 0; first + index * step <= last + step / 1000; index += 1) {
    ticks.push(Math.round((first + index * step) * 1000) / 1000);
  }
  return ticks;
}

export function temperatureAxis(lowest, highest, target) {
  const min = Math.floor(lowest - 1);
  const max = Math.ceil(highest + 1);
  let step = 50;
  for (const candidate of [1, 2, 5, 10, 20]) {
    if ((max - min) / candidate <= target) {
      step = candidate;
      break;
    }
  }
  const ticks = [];
  for (let tick = Math.ceil(min / step) * step; tick <= max; tick += step) {
    ticks.push(tick);
  }
  return { min, max, ticks };
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const TIME_STEPS = [
  MINUTE,
  5 * MINUTE,
  15 * MINUTE,
  30 * MINUTE,
  HOUR,
  2 * HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
  14 * DAY,
  30 * DAY,
  90 * DAY,
  180 * DAY,
  365 * DAY,
];

export function timeTicks(minMs, maxMs, maxCount, timezoneOffsetMs) {
  const span = maxMs - minMs;
  let step = TIME_STEPS[TIME_STEPS.length - 1];
  for (const candidate of TIME_STEPS) {
    if (span / candidate <= maxCount) {
      step = candidate;
      break;
    }
  }
  const ticks = [];
  const first = Math.ceil((minMs - timezoneOffsetMs) / step) * step + timezoneOffsetMs;
  for (let tick = first; tick <= maxMs; tick += step) {
    ticks.push(tick);
  }
  return ticks;
}

export function splitSegments(points, gapMs) {
  const segments = [];
  let current = [];
  for (const point of points) {
    if (current.length > 0 && point.x - current[current.length - 1].x > gapMs) {
      segments.push(current);
      current = [];
    }
    current.push(point);
  }
  if (current.length > 0) {
    segments.push(current);
  }
  return segments;
}

export function typicalGap(points, shortestGapMs) {
  const spacings = [];
  for (let index = 1; index < points.length; index += 1) {
    spacings.push(points[index].x - points[index - 1].x);
  }
  if (spacings.length === 0) {
    return shortestGapMs;
  }
  spacings.sort((a, b) => a - b);
  return Math.max(shortestGapMs, spacings[Math.floor(spacings.length / 2)] * 2.5);
}

export function valueAt(points, x, gapMs, holdMs) {
  const next = points.findIndex((point) => point.x >= x);
  if (next === -1) {
    const last = points[points.length - 1];
    return last !== undefined && x - last.x <= holdMs ? last.y : null;
  }
  if (points[next].x === x) {
    return points[next].y;
  }
  if (next === 0) {
    return null;
  }
  const before = points[next - 1];
  const after = points[next];
  if (after.x - before.x > gapMs) {
    return null;
  }
  return before.y + ((x - before.x) / (after.x - before.x)) * (after.y - before.y);
}

export function linePath(points, xScale, yScale) {
  return points
    .map((point, index) => {
      const command = index === 0 ? 'M' : 'L';
      return `${command}${xScale(point.x).toFixed(1)},${yScale(point.y).toFixed(1)}`;
    })
    .join(' ');
}

export function nearestPoint(points, x) {
  let best = null;
  let bestDistance = Infinity;
  for (const point of points) {
    const distance = Math.abs(point.x - x);
    if (distance < bestDistance) {
      best = point;
      bestDistance = distance;
    }
  }
  return best;
}

export function formatAge(seconds) {
  if (seconds < 60) {
    return 'just now';
  }
  if (seconds < 60 * 60) {
    const minutes = Math.floor(seconds / 60);
    return `${minutes} min ago`;
  }
  if (seconds < 24 * 60 * 60) {
    const hours = Math.floor(seconds / (60 * 60));
    return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  }
  const days = Math.floor(seconds / (24 * 60 * 60));
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

export function seriesStyle(index) {
  const dashes = ['', '6 4', '2 3'];
  return {
    colour: `var(--series-${(index % 8) + 1})`,
    dash: dashes[Math.floor(index / 8) % dashes.length],
  };
}
