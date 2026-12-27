const test = require("node:test");
const assert = require("node:assert/strict");
const { requireEvalHooks } = require("../operatorAuth");

test("evaluation hooks are disabled unless explicitly enabled", () => {
  const previousFlag = process.env.ENABLE_EVAL_HOOKS;
  delete process.env.ENABLE_EVAL_HOOKS;
  try {
    let nextCalled = false;
    let responseStatus = 200;
    let responseBody = null;
    const res = {
      status(status) {
        responseStatus = status;
        return this;
      },
      json(body) {
        responseBody = body;
        return this;
      },
    };
    requireEvalHooks({}, res, () => {
      nextCalled = true;
    });
    assert.equal(responseStatus, 404);
    assert.deepEqual(responseBody, { error: "Not found." });
    assert.equal(nextCalled, false);

    process.env.ENABLE_EVAL_HOOKS = "true";
    requireEvalHooks({}, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
  } finally {
    if (previousFlag === undefined) delete process.env.ENABLE_EVAL_HOOKS;
    else process.env.ENABLE_EVAL_HOOKS = previousFlag;
  }
});
