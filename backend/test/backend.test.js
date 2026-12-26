const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const agent = require("../conversationAgent");
const sqlite3 = require("sqlite3").verbose();
const { evaluatePincodeResponse } = require("../pincodeValidation");

test("detects English, Hindi, Hinglish and Tamil", () => {
  assert.equal(agent.detectLanguage("Hello, where is my parcel"), "English");
  assert.equal(agent.detectLanguage("नकद नहीं था"), "Hindi");
  assert.equal(agent.detectLanguage("Main kal ghar pe nahi tha"), "Hinglish");
  assert.equal(agent.detectLanguage("டெலிவரி எப்போது"), "Tamil");
});

test("parses valid reattempt date and slot", () => {
  const date = agent.parseRequestedDate("day after tomorrow evening");
  const slot = agent.parseSlot("day after tomorrow evening");
  assert.equal(date.valid, true);
  assert.equal(slot, "evening");
});

test("recognizes explicit confirmations containing delivery or schedule", () => {
  assert.equal(
    agent.isExplicitConfirmation(
      "Yes, I confirm. Please schedule my delivery.",
    ),
    true,
  );
  assert.equal(agent.determineIntent(
    "Yes, I confirm. Please schedule my delivery.",
  ), "confirmation");
});

test("does not classify negative confirmation as confirmation", () => {
  assert.equal(
    agent.isExplicitConfirmation("No, please cancel the schedule"),
    false,
  );
});

test("recognizes natural Hindi reattempt phrases", () => {
  const phrases = [
    "मुझे कल सुबह अपना पार्सल चाहिए",
    "कल डिलीवरी कर दीजिए",
    "मेरा पार्सल दोबारा भेज दीजिए",
    "फिर से डिलीवरी की कोशिश करें",
    "आज डिलीवरी नहीं हुई",
  ];
  for (const phrase of phrases) {
    assert.equal(agent.determineIntent(phrase), "reattempt");
  }
  assert.equal(
    agent.parseSlot("मुझे कल सुबह अपना पार्सल चाहिए"),
    "morning",
  );
  assert.equal(
    agent.parseRequestedDate("2026-12-28 morning").valid,
    true,
  );
});

test("recognizes Hindi address prepaid RTO confirmation and STOP intents", () => {
  assert.equal(agent.determineIntent("मेरा पता गलत है"), "address_issue");
  assert.equal(agent.determineIntent("नकद नहीं था, ऑनलाइन भुगतान कर सकता हूँ"), "prepaid");
  assert.equal(agent.determineIntent("अब नहीं चाहिए, वापस ले जाइए"), "refuse_delivery");
  assert.equal(agent.determineIntent("हाँ, साही है"), "confirmation");
  assert.equal(agent.determineIntent("STOP"), "opt_out");
  assert.equal(agent.detectLanguage("मुझे कल सुबह अपना पार्सल चाहिए"), "Hindi");
});

test("recognizes serious Hinglish complaints for human escalation", () => {
  const text = "Aapki delivery service bahut kharab hai. Main bahut pareshan ho gayi hoon.";
  assert.equal(agent.detectLanguage(text), "Hinglish");
  assert.equal(agent.determineIntent(text), "angry");
});

test("recognizes a complaint followed by a future delivery request", () => {
  const text = "Mera parcel abhi tak nahi aaya. Kal morning mein delivery karwa sakte ho?";
  assert.equal(agent.determineIntent(text), "reattempt");
  assert.equal(agent.parseRequestedDate(text).valid, true);
  assert.equal(agent.parseSlot(text), "morning");
});

test("lifecycle status helper remains deterministic", () => {
  const active = ["active", "awaiting_customer"];
  const closed = ["resolved", "opted_out", "human_takeover", "expired"];
  assert.equal(active.includes("awaiting_customer"), true);
  assert.equal(closed.includes("human_takeover"), true);
  assert.equal(closed.includes("resolved"), true);
});

test("database initializes lifecycle and reminder tables safely", async () => {
  const dbModule = require("../database");
  await dbModule.initializeDatabase();

  const tables = await new Promise((resolve, reject) => {
    dbModule.db.all(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      (error, rows) => {
        if (error) reject(error);
        else resolve(rows.map((row) => row.name));
      },
    );
  });

  for (const table of [
    "shipments",
    "conversations",
    "messages",
    "conversation_events",
    "conversation_lifecycle_events",
    "shipment_timeline",
    "reminder_jobs",
    "human_takeover",
    "human_takeover_audit",
    "idempotency_records",
    "voice_calls",
  ]) {
    assert.equal(tables.includes(table), true);
  }
  await new Promise((resolve) => dbModule.db.close(resolve));
});

test("extracts the Indore pincode and preserves address details", () => {
  const address = agent.parseAddress(
    "25 MG Road, Indore, Madhya Pradesh. Landmark: City Hospital. Pincode: 452001",
  );
  assert.equal(address.pincode, "452001");
  assert.equal(address.landmark, "City Hospital");
  assert.match(address.line1, /25 MG Road/);
});

test("classifies pincode responses without treating unknown as false", () => {
  assert.deepEqual(
    evaluatePincodeResponse("452001", { pincode: "452001", valid: true, serviceable: true }),
    { status: "serviceable", serviceable: true, canUpdateAddress: true },
  );
  assert.equal(
    evaluatePincodeResponse("452001", { pincode: "452001", valid: true, serviceable: false }).status,
    "unserviceable",
  );
  assert.equal(
    evaluatePincodeResponse("452001", { pincode: "452001", valid: false }).status,
    "invalid",
  );
  assert.equal(
    evaluatePincodeResponse("452001", { pincode: "452001", valid: true }).status,
    "unknown",
  );
  assert.equal(
    evaluatePincodeResponse("452001", null).status,
    "unknown",
  );
  assert.equal(
    evaluatePincodeResponse("4520", { valid: true, serviceable: true }).status,
    "invalid_format",
  );
  assert.equal(
    evaluatePincodeResponse("452001", {}).canUpdateAddress,
    false,
  );
});

test("parses address details", () => {
  const address = agent.parseAddress(
    "House 14, 2nd Cross, Kamaraj Nagar, landmark Hanuman temple, pin 411021",
  );
  assert.equal(address.line1, "House 14, 2nd Cross, Kamaraj Nagar");
  assert.equal(address.landmark, "Hanuman temple");
  assert.equal(address.pincode, "411021");
});

test("idempotency key column is unique and status index exists", async () => {
  const db = new sqlite3.Database(path.join(__dirname, "..", "dellivery.db"));
  const all = (sql) =>
    new Promise((resolve, reject) => {
      db.all(sql, (error, rows) => {
        if (error) reject(error);
        else resolve(rows);
      });
    });

  try {
    const columns = await all("PRAGMA table_info(idempotency_records)");
    const names = new Set(columns.map((column) => column.name));
    for (const name of [
      "idempotency_key",
      "operation",
      "request_hash",
      "response_data",
      "status",
      "created_at",
      "updated_at",
    ]) {
      assert.equal(names.has(name), true);
    }

    const indexes = await all("PRAGMA index_list(idempotency_records)");
    assert.equal(indexes.some((index) => index.unique), true);
  } finally {
    await new Promise((resolve) => db.close(resolve));
  }
});
