require("dotenv").config();
const { randomUUID } = require("crypto");

const BASE_URL = process.env.TMS_BASE_URL;
const DEFAULT_TIMEOUT_MS = 8000;
const MAX_ATTEMPTS = 4;
const configuredRateLimit = Number(process.env.TMS_RATE_LIMIT_PER_MINUTE || 30);
const RATE_LIMIT_PER_MINUTE = Number.isFinite(configuredRateLimit)
  ? Math.min(30, Math.max(1, configuredRateLimit))
  : 30;

let requestWindowStartedAt = Date.now();
let requestCountInWindow = 0;
let requestQueue = Promise.resolve();

function enqueueRateLimited(operation) {
  const run = async () => {
    const now = Date.now();
    if (now - requestWindowStartedAt >= 60_000) {
      requestWindowStartedAt = now;
      requestCountInWindow = 0;
    }

    if (requestCountInWindow >= RATE_LIMIT_PER_MINUTE) {
      const waitMs = 60_000 - (now - requestWindowStartedAt);
      if (waitMs > 0) {
        await sleep(waitMs + 25);
      }
      requestWindowStartedAt = Date.now();
      requestCountInWindow = 0;
    }

    requestCountInWindow += 1;
    return operation();
  };

  const queued = requestQueue.then(run, run);
  requestQueue = queued.catch(() => undefined);
  return queued;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function tmsRequest(path, options = {}) {
  if (!BASE_URL) {
    throw new Error("TMS_BASE_URL is not configured");
  }

  const apiKey = options.apiKey || process.env.TMS_API_KEY;
  if (!apiKey) {
    throw new Error("TMS_API_KEY is not configured");
  }

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    await enqueueRateLimited(async () => undefined);
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      options.timeoutMs || DEFAULT_TIMEOUT_MS,
    );

    try {
      const response = await fetch(`${BASE_URL}${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          ...(options.headers || {}),
        },
        signal: controller.signal,
      });

      if (response.ok) {
        const text = await response.text();
        return text ? JSON.parse(text) : {};
      }

      if (response.status !== 429 && response.status < 500) {
        const text = await response.text();
        const error = new Error(`TMS error: ${response.status}`);
        error.status = response.status;
        error.details = text;
        throw error;
      }

      if (attempt === MAX_ATTEMPTS - 1) {
        throw new Error(`TMS failed: ${response.status}`);
      }

      const retryAfter = Number(response.headers.get("Retry-After"));
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : 500 * Math.pow(2, attempt);

      await sleep(delay);
    } catch (error) {
      if (error.status && error.status < 500 && error.status !== 429) {
        throw error;
      }
      if (attempt === MAX_ATTEMPTS - 1) {
        throw error;
      }
      await sleep(500 * Math.pow(2, attempt));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error("TMS request failed");
}

function writeRequest(path, body, options = {}) {
  const idempotencyKey = options.idempotencyKey || randomUUID();
  return tmsRequest(path, {
    ...options,
    method: "POST",
    headers: {
      "Idempotency-Key": idempotencyKey,
      ...(options.headers || {}),
    },
    body: JSON.stringify(body),
  });
}

module.exports = {
  getRequestConfig: () => ({
    timeout_ms: DEFAULT_TIMEOUT_MS,
    max_attempts: MAX_ATTEMPTS,
    rate_limit_per_minute: RATE_LIMIT_PER_MINUTE,
  }),

  createSandboxNdr: (data, apiKey, options = {}) =>
    writeRequest("/v1/sandbox/ndr", data, { ...options, apiKey }),

  listNdr: (page = 1, apiKey, perPage = 50) =>
    tmsRequest(
      `/v1/ndr?status=open&page=${page}&per_page=${perPage}`,
      { apiKey },
    ),

  listAllNdr: async (apiKey, options = {}) => {
    const perPage = Math.max(1, Number(options.perPage || 50));
    const configuredMaxPages = Number(options.maxPages);
    const maxPages = Number.isFinite(configuredMaxPages) && configuredMaxPages > 0
      ? configuredMaxPages
      : Infinity;
    const events = [];
    let page = 1;
    const visitedPages = new Set();

    while (page <= maxPages && !visitedPages.has(page)) {
      visitedPages.add(page);
      const response = await tmsRequest(
        `/v1/ndr?status=open&page=${page}&per_page=${perPage}`,
        { apiKey },
      );
      const rows = response.data || response.events || [];
      events.push(...rows);

      const nextPage = response.next_page;
      if (!nextPage || rows.length === 0) break;
      const parsedNextPage = Number(nextPage);
      page = Number.isFinite(parsedNextPage) && parsedNextPage > 0
        ? parsedNextPage
        : page + 1;
    }

    return {
      data: events,
      page,
      per_page: perPage,
      total: events.length,
      next_page: null,
    };
  },

  findNdrByAwb: (awb, apiKey) =>
    tmsRequest(
      `/v1/ndr?status=open&per_page=50&page=1&awb=${encodeURIComponent(awb)}`,
      { apiKey },
    ),

  getShipment: (awb, apiKey) =>
    tmsRequest(`/v1/shipments/${encodeURIComponent(awb)}`, { apiKey }),

  checkPincode: (pincode, apiKey) =>
    tmsRequest(`/v1/pincodes/${encodeURIComponent(pincode)}`, { apiKey }),

  reattempt: (awb, data, options = {}) =>
    writeRequest(
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      data,
      options,
    ),

  updateAddress: (awb, data, options = {}) =>
    writeRequest(
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      data,
      options,
    ),

  switchToPrepaid: (awb, options = {}) =>
    writeRequest(
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      { mode: "prepaid" },
      options,
    ),

  markRto: (awb, reason, options = {}) =>
    writeRequest(
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      { reason },
      options,
    ),

  optOut: (awb, options = {}) =>
    writeRequest(
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      {},
      options,
    ),

  randomUUID,
};
