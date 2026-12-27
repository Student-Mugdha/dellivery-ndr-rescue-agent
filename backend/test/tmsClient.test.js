const test = require("node:test");
const assert = require("node:assert/strict");

process.env.TMS_BASE_URL = "https://tms.test";
process.env.TMS_API_KEY = "test-key";
process.env.TMS_RATE_LIMIT_PER_MINUTE = "45";
const tms = require("../tmsClient");

test("open NDR polling follows every advertised page without exceeding the TMS cap", async () => {
  const originalFetch = global.fetch;
  const requestedPages = [];
  global.fetch = async (url) => {
    const page = Number(new URL(url).searchParams.get("page"));
    requestedPages.push(page);
    return {
      ok: true,
      text: async () => JSON.stringify({
        data: [{ awb: `page-${page}` }],
        next_page: page < 3 ? page + 1 : null,
      }),
    };
  };

  try {
    const result = await tms.listAllNdr();
    assert.deepEqual(requestedPages, [1, 2, 3]);
    assert.deepEqual(result.data.map((row) => row.awb), [
      "page-1",
      "page-2",
      "page-3",
    ]);
    assert.equal(tms.getRequestConfig().rate_limit_per_minute, 30);
  } finally {
    global.fetch = originalFetch;
  }
});
