const AUTH_ERROR_CODES = ['AUTHENTICATION_FAILED', 'AUTHENTICATION_REQUIRED'];

export class CloudKitError extends Error {
  constructor({ code, reason, status, retryAfterSeconds = null, redirectUrl = null }) {
    super(reason ? `${code}: ${reason}` : code);
    this.name = 'CloudKitError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.redirectUrl = redirectUrl;
    this.isAuthError = AUTH_ERROR_CODES.includes(code);
  }
}

function errorFrom(body, status) {
  return new CloudKitError({
    code: body?.serverErrorCode ?? `HTTP_${status}`,
    reason: body?.reason,
    status,
    retryAfterSeconds: Number.isFinite(body?.retryAfter) ? body.retryAfter : null,
    redirectUrl: body?.redirectURL ?? null,
  });
}

export function createCloudKitClient({
  container,
  environment,
  apiToken,
  getWebAuthToken,
  setWebAuthToken,
  fetch = globalThis.fetch,
}) {
  const baseUrl = `https://api.apple-cloudkit.com/database/1/${container}/${environment}/private`;
  let queue = Promise.resolve();

  function enqueue(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function send(path, { method, body, webAuthToken }) {
    let url = `${baseUrl}/${path}?ckAPIToken=${encodeURIComponent(apiToken)}`;
    if (webAuthToken !== null) {
      url += `&ckWebAuthToken=${encodeURIComponent(webAuthToken)}`;
    }
    const response = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const renewedToken = response.headers.get('x-apple-cloudkit-web-auth-token');
    if (webAuthToken !== null && renewedToken) {
      setWebAuthToken(renewedToken);
    }
    let parsed = null;
    try {
      parsed = JSON.parse(await response.text());
    } catch (error) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
    }
    if (!response.ok || parsed === null || parsed.serverErrorCode) {
      throw errorFrom(parsed, response.status);
    }
    return parsed;
  }

  return {
    getSignInUrl() {
      return enqueue(async () => {
        try {
          await send('zones/list', { method: 'GET', webAuthToken: null });
        } catch (error) {
          if (error instanceof CloudKitError && error.redirectUrl !== null) {
            return error.redirectUrl;
          }
          throw error;
        }
        throw new CloudKitError({ code: 'NO_SIGN_IN_URL', reason: 'iCloud did not return a sign-in page' });
      });
    },

    betweenRequests(change) {
      return enqueue(async () => change());
    },

    listZones() {
      return enqueue(() => send('zones/list', { method: 'GET', webAuthToken: getWebAuthToken() }));
    },

    createZone(zoneName) {
      return enqueue(async () => {
        const result = await send('zones/modify', {
          method: 'POST',
          body: { operations: [{ operationType: 'create', zone: { zoneID: { zoneName } } }] },
          webAuthToken: getWebAuthToken(),
        });
        const failed = (result.zones ?? []).find((zone) => zone.serverErrorCode);
        if (failed) {
          throw errorFrom(failed, 200);
        }
      });
    },

    saveRecords(zoneName, records) {
      return enqueue(async () => {
        const result = await send('records/modify', {
          method: 'POST',
          body: {
            zoneID: { zoneName },
            atomic: false,
            operations: records.map((record) => ({ operationType: 'forceReplace', record })),
          },
          webAuthToken: getWebAuthToken(),
        });
        const entries = result.records ?? [];
        return {
          savedNames: entries.filter((entry) => !entry.serverErrorCode).map((entry) => entry.recordName),
          errors: entries.filter((entry) => entry.serverErrorCode).map((entry) => errorFrom(entry, 200)),
        };
      });
    },
  };
}
