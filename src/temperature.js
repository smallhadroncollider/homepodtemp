export function parseTemperature(value) {
  if (typeof value === 'number') {
    return isValidCelsius(value) ? value : null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const match = value.replace(',', '.').match(/-?\d+(\.\d+)?/);
  if (!match) {
    return null;
  }
  const number = Number(match[0]);
  const celsius = /°\s*F|\bF\b|fahrenheit/i.test(value) ? ((number - 32) * 5) / 9 : number;
  return isValidCelsius(celsius) ? Math.round(celsius * 100) / 100 : null;
}

function isValidCelsius(value) {
  return Number.isFinite(value) && value >= -50 && value <= 100;
}

export function parseLocation(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const name = value.trim().replace(/\s+/g, ' ');
  if (name.length === 0 || name.length > 100) {
    return null;
  }
  return name;
}
