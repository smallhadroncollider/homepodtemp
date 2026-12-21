export const MIN_INTERVAL_SECONDS = 10;
export const MAX_INTERVAL_SECONDS = 24 * 60 * 60;

export function parseIntervalSeconds(value) {
  const seconds = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isInteger(seconds)) {
    return null;
  }
  if (seconds < MIN_INTERVAL_SECONDS || seconds > MAX_INTERVAL_SECONDS) {
    return null;
  }
  return seconds;
}

export function createTicker({ intervalSeconds, onTick }) {
  let currentIntervalSeconds = intervalSeconds;
  let timer = null;
  let lastTickAt = null;
  let nextTickAt = null;

  function tick() {
    lastTickAt = Date.now();
    nextTickAt = lastTickAt + currentIntervalSeconds * 1000;
    onTick();
  }

  function start() {
    stop();
    nextTickAt = Date.now() + currentIntervalSeconds * 1000;
    timer = setInterval(tick, currentIntervalSeconds * 1000);
  }

  function stop() {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    nextTickAt = null;
  }

  return {
    start,
    stop,
    setIntervalSeconds(seconds) {
      currentIntervalSeconds = seconds;
      if (timer !== null) {
        start();
      }
    },
    status() {
      return { intervalSeconds: currentIntervalSeconds, lastTickAt, nextTickAt };
    },
  };
}
