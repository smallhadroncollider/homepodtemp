import {
  formatAge,
  linearScale,
  linePath,
  nearestPoint,
  seriesStyle,
  splitSegments,
  temperatureAxis,
  timeTicks,
  typicalGap,
  valueAt,
} from '/chart.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RANGE_LABELS = {
  minute: 'Per minute, last 6 hours',
  hour: 'Per hour, last 3 days',
  day: 'Per day, last 60 days',
  week: 'Per week, last year',
  month: 'Per month, last 5 years',
};
const MARGIN = { top: 12, right: 16, bottom: 28, left: 44 };

const plot = document.getElementById('plot');
const tooltip = document.getElementById('tooltip');
const legend = document.getElementById('legend');
const tiles = document.getElementById('tiles');
const table = document.getElementById('table');
const empty = document.getElementById('empty');
const chart = document.getElementById('chart');
const subtitle = document.getElementById('chart-subtitle');
const buttons = [...document.querySelectorAll('[data-bucket]')];
const settingsForm = document.getElementById('settings');
const intervalInput = document.getElementById('interval');
const settingsStatus = document.getElementById('settings-status');
const ticks = document.getElementById('ticks');

const icloudCard = document.getElementById('icloud');
const icloudState = document.getElementById('icloud-state');
const icloudDetail = document.getElementById('icloud-detail');
const icloudError = document.getElementById('icloud-error');
const icloudConnect = document.getElementById('icloud-connect');
const icloudDisconnect = document.getElementById('icloud-disconnect');

let bucket = localStorage.getItem('bucket') ?? 'hour';
if (!Object.hasOwn(RANGE_LABELS, bucket)) {
  bucket = 'hour';
}
let styleByLocationId = new Map();
let current = null;
let signInWindow = null;

function styleFor(locationId) {
  return styleByLocationId.get(locationId) ?? seriesStyle(0);
}

function svg(name, attributes) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, value);
  }
  return element;
}

function el(name, className, text) {
  const element = document.createElement(name);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function swatch(style) {
  const element = svg('svg', { class: 'swatch', viewBox: '0 0 22 4', 'aria-hidden': 'true' });
  element.append(
    svg('line', { x1: 0, x2: 22, y1: 2, y2: 2, stroke: style.colour, 'stroke-dasharray': style.dash }),
  );
  return element;
}

function formatCelsius(value) {
  return `${value.toFixed(1)} °C`;
}

function formatBucket(ms) {
  const date = new Date(ms);
  if (bucket === 'minute' || bucket === 'hour') {
    return date.toLocaleString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  if (bucket === 'day') {
    return date.toLocaleDateString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  if (bucket === 'week') {
    const day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    return `Week of ${day}`;
  }
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function formatTick(ms, spanMs) {
  const date = new Date(ms);
  if (spanMs <= 36 * 60 * 60 * 1000) {
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  if (spanMs <= 5 * 24 * 60 * 60 * 1000) {
    if (date.getHours() === 0) {
      return date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });
    }
    return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }
  if (spanMs <= 400 * 24 * 60 * 60 * 1000) {
    return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
  return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

function renderLegend(series) {
  legend.replaceChildren();
  if (series.length < 2) {
    return;
  }
  for (const entry of series) {
    const item = el('span', 'legend-item');
    item.append(swatch(entry), el('span', '', entry.name));
    legend.append(item);
  }
}

function renderTable(series) {
  table.replaceChildren();
  const head = el('tr');
  head.append(el('th', '', 'Time'));
  for (const entry of series) {
    head.append(el('th', '', entry.name));
  }
  table.append(head);
  const times = [...new Set(series.flatMap((entry) => entry.points.map((point) => point.bucket)))];
  times.sort((a, b) => b - a);
  for (const time of times) {
    const row = el('tr');
    row.append(el('td', '', formatBucket(time)));
    for (const entry of series) {
      const point = entry.points.find((candidate) => candidate.bucket === time);
      row.append(el('td', '', point ? formatCelsius(point.y) : '–'));
    }
    table.append(row);
  }
}

function renderPlot() {
  plot.replaceChildren();
  tooltip.hidden = true;
  if (current === null) {
    return;
  }
  const { series, gapMs } = current;
  const allPoints = series.flatMap((entry) => entry.points);
  empty.hidden = allPoints.length > 0;
  chart.hidden = allPoints.length === 0;
  if (allPoints.length === 0) {
    return;
  }

  const width = plot.clientWidth;
  const height = plot.clientHeight;
  plot.setAttribute('viewBox', `0 0 ${width} ${height}`);

  let minX = Math.min(...allPoints.map((point) => point.x));
  let maxX = Math.max(...allPoints.map((point) => point.x));
  if (minX === maxX) {
    minX -= gapMs;
    maxX += gapMs;
  }
  const yAxis = temperatureAxis(
    Math.min(...allPoints.map((point) => point.y)),
    Math.max(...allPoints.map((point) => point.y)),
    6,
  );
  const xScale = linearScale(minX, maxX, MARGIN.left, width - MARGIN.right);
  const yScale = linearScale(yAxis.min, yAxis.max, height - MARGIN.bottom, MARGIN.top);

  plot.append(
    svg('line', {
      class: 'baseline',
      x1: MARGIN.left,
      x2: width - MARGIN.right,
      y1: height - MARGIN.bottom,
      y2: height - MARGIN.bottom,
    }),
  );
  for (const tick of yAxis.ticks) {
    const y = yScale(tick);
    if (tick !== yAxis.min) {
      plot.append(
        svg('line', {
          class: 'grid',
          x1: MARGIN.left,
          x2: width - MARGIN.right,
          y1: y,
          y2: y,
        }),
      );
    }
    const label = svg('text', { x: MARGIN.left - 8, y: y + 4, 'text-anchor': 'end' });
    label.textContent = `${tick}°`;
    plot.append(label);
  }

  const maxXTicks = Math.max(2, Math.floor((width - MARGIN.left - MARGIN.right) / 90));
  const offsetMs = new Date(maxX).getTimezoneOffset() * 60 * 1000;
  for (const tick of timeTicks(minX, maxX, maxXTicks, offsetMs)) {
    const label = svg('text', {
      x: xScale(tick),
      y: height - MARGIN.bottom + 18,
      'text-anchor': 'middle',
    });
    label.textContent = formatTick(tick, maxX - minX);
    plot.append(label);
  }

  const crosshair = svg('line', {
    class: 'crosshair',
    y1: MARGIN.top,
    y2: height - MARGIN.bottom,
    visibility: 'hidden',
  });
  plot.append(crosshair);

  for (const entry of series) {
    for (const segment of splitSegments(entry.points, typicalGap(entry.points, gapMs))) {
      if (segment.length === 1) {
        plot.append(
          svg('circle', {
            class: 'dot',
            cx: xScale(segment[0].x),
            cy: yScale(segment[0].y),
            r: 4,
            fill: entry.colour,
          }),
        );
      } else {
        plot.append(
          svg('path', {
            class: 'series',
            d: linePath(segment, xScale, yScale),
            stroke: entry.colour,
            'stroke-dasharray': entry.dash,
            'stroke-linecap': entry.dash === '' ? 'round' : 'butt',
          }),
        );
      }
    }
  }

  const hoverDots = svg('g', {});
  plot.append(hoverDots);

  function showAt(clientX) {
    const bounds = plot.getBoundingClientRect();
    const pointerX = clientX - bounds.left;
    const pointerTime = minX + ((pointerX - MARGIN.left) / (width - MARGIN.left - MARGIN.right)) * (maxX - minX);
    const snapped = nearestPoint(allPoints, pointerTime);
    const x = xScale(snapped.x);
    crosshair.setAttribute('x1', x);
    crosshair.setAttribute('x2', x);
    crosshair.setAttribute('visibility', 'visible');
    hoverDots.replaceChildren();
    tooltip.replaceChildren(el('div', 'tooltip-title', formatBucket(snapped.bucket)));
    for (const entry of series) {
      const entryGapMs = typicalGap(entry.points, gapMs);
      const point = entry.points.find((candidate) => candidate.bucket === snapped.bucket) ?? {
        x: snapped.x,
        y: valueAt(entry.points, snapped.x, entryGapMs, bucket === 'minute' ? entryGapMs : 0),
      };
      if (point.y === null) {
        continue;
      }
      hoverDots.append(
        svg('circle', {
          class: 'dot',
          cx: xScale(point.x),
          cy: yScale(point.y),
          r: 4,
          fill: entry.colour,
        }),
      );
      const row = el('div', 'tooltip-row');
      row.append(
        swatch(entry),
        el('span', 'tooltip-value', formatCelsius(point.y)),
        el('span', 'tooltip-name', entry.name),
      );
      tooltip.append(row);
    }
    tooltip.hidden = false;
    const tooltipWidth = tooltip.offsetWidth;
    const left = x + 12 + tooltipWidth > width ? x - 12 - tooltipWidth : x + 12;
    tooltip.style.left = `${Math.max(0, left)}px`;
  }

  function hide() {
    crosshair.setAttribute('visibility', 'hidden');
    hoverDots.replaceChildren();
    tooltip.hidden = true;
  }

  plot.onpointermove = (event) => showAt(event.clientX);
  plot.onpointerdown = (event) => showAt(event.clientX);
  plot.onpointerleave = hide;
}

function renderTiles(latest) {
  tiles.replaceChildren();
  const nowSeconds = Date.now() / 1000;
  for (const reading of latest) {
    const tile = el('div', 'tile');
    const label = el('div', 'tile-label');
    label.append(swatch(styleFor(reading.location_id)), el('span', '', reading.location));
    tile.append(
      label,
      el('div', 'tile-value', formatCelsius(reading.celsius)),
      el('div', 'tile-age', formatAge(Math.max(0, nowSeconds - reading.recorded_at))),
    );
    tiles.append(tile);
  }
}

async function loadReadings() {
  for (const button of buttons) {
    button.setAttribute('aria-pressed', String(button.dataset.bucket === bucket));
  }
  subtitle.textContent = RANGE_LABELS[bucket];
  const requested = bucket;
  const [readingsResponse, latestResponse] = await Promise.all([
    fetch(`/api/readings?bucket=${requested}`),
    fetch('/api/latest'),
  ]);
  const readings = await readingsResponse.json();
  const latest = await latestResponse.json();
  if (requested !== bucket) {
    return;
  }
  styleByLocationId = new Map(
    latest.locations.map((reading, index) => [reading.location_id, seriesStyle(index)]),
  );
  const series = readings.locations.map((location) => ({
    name: location.name,
    ...styleFor(location.id),
    points: location.points.map((point) => ({
      x: point.at * 1000,
      y: point.avg,
      bucket: new Date(point.t).getTime(),
    })),
  }));
  current = { series, gapMs: readings.gapSeconds * 1000 };
  renderTiles(latest.locations);
  renderLegend(series);
  renderTable(series);
  renderPlot();
}

async function loadStatus() {
  const response = await fetch('/api/status');
  const status = await response.json();
  document.getElementById('homekit-name').textContent = status.homekit.name;
  document.getElementById('homekit-pincode').textContent = status.homekit.pincode;
  intervalInput.min = status.minIntervalSeconds;
  intervalInput.max = status.maxIntervalSeconds;
  if (document.activeElement !== intervalInput) {
    intervalInput.value = status.intervalSeconds;
  }
  const last = status.lastTickAt === null ? 'not yet' : new Date(status.lastTickAt).toLocaleTimeString();
  const next = status.nextTickAt === null ? 'not scheduled' : new Date(status.nextTickAt).toLocaleTimeString();
  ticks.textContent = `Last fired: ${last}. Next: ${next}.`;
}

function renderICloud(status) {
  icloudCard.hidden = status.state === 'off';
  if (status.state === 'off') {
    return;
  }
  const connected = status.state === 'connected';
  icloudConnect.hidden = connected;
  icloudDisconnect.hidden = !connected;
  icloudError.textContent = status.error ?? '';
  if (!connected) {
    icloudState.textContent = 'Not connected. Tick "Keep me signed in" when you sign in.';
    icloudDetail.textContent = '';
    return;
  }
  icloudState.textContent = `Connected since ${new Date(status.signedInAt).toLocaleString()}.`;
  const synced = status.syncedAt === null ? 'not yet' : new Date(status.syncedAt).toLocaleString();
  const renewed = status.renewedAt === null ? 'not yet' : new Date(status.renewedAt).toLocaleString();
  icloudDetail.textContent = `Last upload: ${synced}. Sign-in last renewed: ${renewed}. Days waiting to upload: ${status.pendingDays}.`;
}

async function loadICloud() {
  const response = await fetch('/api/icloud');
  renderICloud(await response.json());
}

for (const button of buttons) {
  button.addEventListener('click', () => {
    bucket = button.dataset.bucket;
    localStorage.setItem('bucket', bucket);
    loadReadings();
  });
}

settingsForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const response = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ intervalSeconds: Number(intervalInput.value) }),
  });
  if (response.ok) {
    settingsStatus.textContent = 'Saved';
    loadStatus();
  } else {
    const body = await response.json();
    settingsStatus.textContent = body.error;
  }
});

icloudConnect.addEventListener('click', async () => {
  icloudError.textContent = '';
  signInWindow = window.open('', 'icloud-sign-in', 'width=700,height=700');
  if (signInWindow === null) {
    icloudError.textContent = 'Allow pop-ups for this page, then try again.';
    return;
  }
  const response = await fetch('/api/icloud/sign-in', { method: 'POST' });
  const body = await response.json();
  if (!response.ok) {
    signInWindow.close();
    icloudError.textContent = body.error;
    return;
  }
  signInWindow.location.href = body.url;
});

window.addEventListener('message', async (event) => {
  if (signInWindow === null || event.source !== signInWindow) {
    return;
  }
  const token = event.data?.ckWebAuthToken ?? event.data?.ckSession;
  if (typeof token !== 'string') {
    return;
  }
  signInWindow.close();
  signInWindow = null;
  const response = await fetch('/api/icloud/token', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  const body = await response.json();
  if (response.ok) {
    renderICloud(body);
  } else {
    icloudError.textContent = body.error;
  }
});

icloudDisconnect.addEventListener('click', async () => {
  const response = await fetch('/api/icloud', { method: 'DELETE' });
  renderICloud(await response.json());
});

new ResizeObserver(renderPlot).observe(plot);
setInterval(loadReadings, 60 * 1000);
setInterval(loadStatus, 30 * 1000);
setInterval(loadICloud, 30 * 1000);
loadReadings();
loadStatus();
loadICloud();
