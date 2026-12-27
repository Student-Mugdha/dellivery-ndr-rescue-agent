const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const databasePath = path.join(
  os.tmpdir(),
  `dellivery-refusal-test-${process.pid}.db`,
);
process.env.DELLIVERY_DB_PATH = databasePath;
process.env.ENABLE_EVAL_HOOKS = "true";

const db = require("../database");
const tms = require("../tmsClient");
const routes = require("../routes");
const { createOutreachWorker } = require("../outreachWorker");
const originalMethods = {};
let writeCalls = 0;
const rtoIdempotencyKeys = [];
const writeMethods = [];
let server;
let baseUrl;

function mockMethod(name, implementation) {
  originalMethods[name] = tms[name];
  tms[name] = implementation;
}

function postJson(route, body) {
  return fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).then(async (response) => ({
    status: response.status,
    body: await response.json(),
  }));
}

function getJson(route) {
  return fetch(`${baseUrl}${route}`).then(async (response) => ({
    status: response.status,
    body: await response.json(),
  }));
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function readConversation(id) {
  return new Promise((resolve, reject) => {
    db.db.get(
      "SELECT outcome, status FROM conversations WHERE id = ?",
      [id],
      (error, row) => (error ? reject(error) : resolve(row)),
    );
  });
}

async function startConversation(awb, includeApiKey = true) {
  const response = await postJson("/api/eval/conversations", {
    awb,
    ...(includeApiKey ? { tms_api_key: "test-only-key" } : {}),
  });
  assert.equal(response.status, 201);
  return response.body.conversation_id;
}

test("refusals require RTO confirmation; abuse closes without TMS writes", async (context) => {
  const previousTmsApiKey = process.env.TMS_API_KEY;
  process.env.TMS_API_KEY = "test-only-key";
  mockMethod("getShipment", async (awb) => ({
    awb,
    brand: "test",
    status: "NDR",
    payment_mode: "COD",
    address: {},
    timeline: [{ event: "DELIVERY_FAILED", detail: "CUSTOMER_REFUSED" }],
  }));
  mockMethod("findNdrByAwb", async (awb) => ({
    data: [{ ndr_id: `NDR-${awb}`, awb, reason_code: "CUSTOMER_REFUSED" }],
  }));
  for (const method of ["reattempt", "updateAddress", "switchToPrepaid", "markRto", "optOut"]) {
    mockMethod(method, async (_awb, _reason, options) => {
      writeCalls += 1;
      writeMethods.push(method);
      if (method === "markRto") {
        rtoIdempotencyKeys.push(options?.idempotencyKey);
      }
      return {};
    });
  }

  await db.initializeDatabase();
  const app = express();
  app.use(express.json());
  app.use("/api", routes);
  server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  context.after(async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    await new Promise((resolve, reject) => {
      db.db.close((error) => (error ? reject(error) : resolve()));
    });
    for (const suffix of ["", "-journal", "-wal", "-shm"]) {
      const filePath = `${databasePath}${suffix}`;
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }
    for (const [name, implementation] of Object.entries(originalMethods)) {
      tms[name] = implementation;
    }
    delete process.env.DELLIVERY_DB_PATH;
    delete process.env.ENABLE_EVAL_HOOKS;
    if (previousTmsApiKey === undefined) delete process.env.TMS_API_KEY;
    else process.env.TMS_API_KEY = previousTmsApiKey;
  });

  const publicDashboard = await getJson("/api/dashboard/overview");
  assert.equal(publicDashboard.status, 200);

  let expectedWriteCalls = 0;
  for (const [awb, text] of [
    ["REFUSAL-TEST", "I refuse this delivery"],
    ["NEVER-ORDERED-TEST", "I never ordered this"],
  ]) {
    const conversationId = await startConversation(awb);
    assert.equal(writeCalls, expectedWriteCalls);
    const prompt = await postJson(
      `/api/eval/conversations/${conversationId}/messages`,
      { text },
    );
    assert.equal(prompt.status, 200);
    assert.match(prompt.body.messages[0].text, /please confirm/i);
    assert.equal(writeCalls, expectedWriteCalls, writeMethods.join(", "));

    const confirmation = await postJson(
      `/api/eval/conversations/${conversationId}/messages`,
      { text: "Yes, I confirm" },
    );
    assert.equal(confirmation.status, 200);
    assert.match(confirmation.body.messages[0].text, /marked for RTO/i);
    expectedWriteCalls += 1;
    assert.equal(writeCalls, expectedWriteCalls);
    assert.deepEqual(await readConversation(conversationId), {
      outcome: "rto",
      status: "resolved",
    });

    const duplicateConfirmation = await postJson(
      `/api/eval/conversations/${conversationId}/messages`,
      { text: "Yes, I confirm" },
    );
    assert.equal(duplicateConfirmation.status, 409);
    assert.equal(writeCalls, expectedWriteCalls);
  }

  assert.equal(writeCalls, 2);
  assert.equal(rtoIdempotencyKeys.length, 2);
  assert.ok(rtoIdempotencyKeys.every(Boolean));
  assert.equal(new Set(rtoIdempotencyKeys).size, 2);

  const abusiveConversationId = await startConversation("ABUSE-TEST");
  const abusiveReply = await postJson(
    `/api/eval/conversations/${abusiveConversationId}/messages`,
    { text: "Your service is useless" },
  );
  assert.equal(abusiveReply.status, 200);
  assert.match(abusiveReply.body.messages[0].text, /close this request politely/i);
  assert.deepEqual(await readConversation(abusiveConversationId), {
    outcome: "close_politely",
    status: "resolved",
  });
  assert.equal(writeCalls, 2);

  const worker = createOutreachWorker({
    listNdrs: async () => ({ data: [{ awb: "OUTREACH-RESTART" }] }),
    syncShipment: routes.syncShipment,
    isOptedOut: routes.isCustomerOptedOut,
    createConversation: routes.createConversation,
    logError: (error) => {
      throw error;
    },
  });

  assert.equal(await worker.poll(), 1);
  assert.equal(await worker.poll(), 0);

  const open = await postJson("/api/eval/conversations", {
    awb: "OUTREACH-RESTART",
  });
  assert.equal(open.status, 201);
  assert.deepEqual(Object.keys(open.body).sort(), ["conversation_id", "messages"]);
  const conversationId = open.body.conversation_id;

  const refusal = await postJson(
    `/api/eval/conversations/${conversationId}/messages`,
    { text: "I refuse this delivery" },
  );
  assert.equal(refusal.status, 200);

  const restored = await getJson(`/api/conversations/${conversationId}`);
  assert.equal(restored.status, 200);
  assert.deepEqual(
    restored.body.messages.map((message) => message.sender),
    ["customer", "agent"],
  );
  assert.match(restored.body.messages[0].content, /refuse this delivery/i);

  const reply = await postJson(
    `/api/eval/conversations/${conversationId}/messages`,
    { text: "Yes, I confirm" },
  );
  assert.equal(reply.status, 200);
  assert.match(reply.body.messages[0].text, /marked for RTO/i);
});
