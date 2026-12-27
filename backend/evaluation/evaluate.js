const fs = require("fs");
const os = require("os");
const path = require("path");
const express = require("express");
const http = require("http");

const samplePath = path.join(__dirname, "..", "..", "sample_conversations.jsonl");
const jsonReportPath = path.join(__dirname, "evaluation-results.json");
const markdownReportPath = path.join(__dirname, "evaluation-results.md");
const databasePath = path.join(
  os.tmpdir(),
  `dellivery-evaluation-${process.pid}-${Date.now()}.db`,
);
process.env.DELLIVERY_DB_PATH = databasePath;
process.env.ENABLE_EVAL_HOOKS = "true";

const db = require("../database");
const tms = require("../tmsClient");
const agent = require("../conversationAgent");
const { safeError } = require("../piiRedaction");

function normalizeLanguage(language) {
  if (language === "hi") return "Hindi";
  if (language === "hinglish") return "Hinglish";
  if (language === "ta") return "Tamil";
  if (language === "en") return "English";
  return language || "English";
}

function loadSamples() {
  if (!fs.existsSync(samplePath)) {
    throw new Error("Evaluation sample file is missing.");
  }

  return fs
    .readFileSync(samplePath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON on sample line ${index + 1}.`);
      }
    });
}

function createTmsMocks() {
  const recordsByAwb = new Map();
  const originalMethods = {};
  const mockMethod = (name, implementation) => {
    originalMethods[name] = tms[name];
    tms[name] = implementation;
  };

  mockMethod("getShipment", async (awb) => {
    const record = recordsByAwb.get(awb);
    if (!record) return null;
    return {
      awb,
      brand: record.brand || "evaluation",
      status: "NDR",
      payment_mode: "COD",
      address: {},
      timeline: [{
        event: "DELIVERY_FAILED",
        detail: record.reason_code || "UNKNOWN",
        at: "evaluation",
      }],
    };
  });
  mockMethod("findNdrByAwb", async (awb) => {
    const record = recordsByAwb.get(awb);
    return {
      data: record
        ? [{
            ndr_id: `EVAL-${awb}`,
            awb,
            reason_code: record.reason_code || "UNKNOWN",
            brand: record.brand || "evaluation",
          }]
        : [],
    };
  });
  mockMethod("checkPincode", async (pincode) => ({
    pincode,
    valid: true,
    serviceable: true,
  }));
  for (const method of [
    "reattempt",
    "updateAddress",
    "switchToPrepaid",
    "markRto",
    "optOut",
  ]) {
    mockMethod(method, async () => ({}));
  }

  return {
    setRecord(awb, record) {
      recordsByAwb.set(awb, record);
    },
    restore() {
      for (const [name, implementation] of Object.entries(originalMethods)) {
        tms[name] = implementation;
      }
    },
  };
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function postJson(baseUrl, route, body) {
  const response = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  return { status: response.status, payload };
}

async function readConversation(conversationId) {
  return new Promise((resolve, reject) => {
    db.db.get(
      `SELECT c.outcome, c.language, c.session_state
       FROM conversations c
       WHERE c.id = ?`,
      [conversationId],
      (error, row) => {
        if (error) reject(error);
        else resolve(row);
      },
    );
  });
}

function getActualOutcome(record, conversation) {
  if (!conversation) return "route_error";
  let state = {};
  try {
    state = JSON.parse(conversation.session_state || "{}");
  } catch {
    state = {};
  }

  if (conversation.outcome) {
    const normalized = {
      address_updated: "address_update",
      reattempted: "reattempt",
      opted_out: "opt_out",
      human_takeover:
        state.last_intent === "angry" ? "close_politely" : "redirect",
      escalated_operations: "redirect",
      resolved_by_operator: "resolved_by_operator",
    };
    return normalized[conversation.outcome] || conversation.outcome;
  }

  const pending = {
    address_update: "address_pending",
    prepaid: "prepaid_pending",
    reattempt: "reattempt_pending",
    rto: "rto_pending",
  };
  if (state.pending_action) return pending[state.pending_action] || state.pending_action;
  if (!(record.customer_turns || []).length) return "no_reply";
  return state.last_intent || "unknown";
}

function detailsMatch(record, state) {
  const text = (record.customer_turns || []).join(" ");
  const details = state.pending_details || {};

  if (record.gold?.action === "address_update") {
    const parsed = Object.keys(details).length ? details : agent.parseAddress(text);
    return (
      (!record.gold.line1 || parsed.line1 === record.gold.line1) &&
      (!record.gold.landmark || parsed.landmark === record.gold.landmark) &&
      (!record.gold.pincode || parsed.pincode === record.gold.pincode)
    );
  }
  if (record.gold?.action === "reattempt") {
    const requestedDate = agent.parseRequestedDate(text);
    return (
      (record.gold.slot === undefined ||
        details.slot === record.gold.slot ||
        agent.parseSlot(text) === record.gold.slot) &&
      (record.gold.day_offset === undefined ||
        (requestedDate.valid && requestedDate.offset === record.gold.day_offset) ||
        details.offset === record.gold.day_offset)
    );
  }
  return true;
}

async function runEvaluation(records) {
  const mocks = createTmsMocks();
  const app = express();
  const routes = require("../routes");
  app.use(express.json());
  app.use("/api", routes);
  const server = http.createServer(app);

  try {
    await db.initializeDatabase();
    await listen(server);
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const results = [];

    for (const record of records) {
      const awb = `EVAL-${record.conversation_id}`;
      mocks.setRecord(awb, record);
      const started = await postJson(baseUrl, "/api/eval/conversations", {
        awb,
        tms_api_key: "mocked-evaluation-key",
      });
      let conversationId = started.payload.conversation_id;
      let apiError = started.status >= 400 ? started.status : null;

      if (conversationId) {
        for (const customerText of record.customer_turns || []) {
          const result = await postJson(
            baseUrl,
            `/api/eval/conversations/${conversationId}/messages`,
            { text: customerText },
          );
          if (result.status >= 400) apiError = result.status;
        }
      }

      const conversation = conversationId
        ? await readConversation(Number(conversationId))
        : null;
      let state = {};
      try {
        state = JSON.parse(conversation?.session_state || "{}");
      } catch {
        state = {};
      }

      const expected = record.gold?.action || null;
      const actual = getActualOutcome(record, conversation);
      const language = normalizeLanguage(record.language);
      const expectedOutcome = expected === "no_reply" && !record.customer_turns?.length
        ? "no_reply"
        : expected;
      const actionCorrect = Boolean(expectedOutcome) && actual === expectedOutcome;
      const detailsCorrect = detailsMatch(record, state);
      const actualLanguage = conversation?.language || "unknown";

      results.push({
        conversation_id: record.conversation_id,
        expected_action: expected,
        actual_action: apiError ? `route_error_${apiError}` : actual,
        action_correct: !apiError && actionCorrect,
        details_correct: !apiError && detailsCorrect,
        expected_language: language,
        actual_language: actualLanguage,
        language_correct: language === actualLanguage,
        confirmation_status: conversation?.outcome
          ? "confirmed"
          : state.pending_action
            ? "pending"
            : "not_required",
        skipped: !expected,
      });
    }

    return results;
  } finally {
    if (server.listening) await closeServer(server);
    await new Promise((resolve, reject) => {
      db.db.close((error) => (error ? reject(error) : resolve()));
    });
    mocks.restore();
  }
}

function buildReport(results) {
  const processed = results.filter((result) => !result.skipped).length;
  const passed = results.filter(
    (result) => result.action_correct && result.details_correct,
  ).length;
  const failed = processed - passed;
  const skipped = results.length - processed;
  const accuracy = processed ? Number(((passed / processed) * 100).toFixed(2)) : 0;
  const byIntent = {};
  const byLanguage = {};
  const confusion = {};

  for (const result of results) {
    if (result.skipped) continue;
    const intent = result.expected_action || "unknown";
    byIntent[intent] ||= { total: 0, passed: 0, failed: 0 };
    byIntent[intent].total += 1;
    if (result.action_correct && result.details_correct) byIntent[intent].passed += 1;
    else byIntent[intent].failed += 1;

    const language = result.expected_language || "unknown";
    byLanguage[language] ||= { total: 0, passed: 0, failed: 0 };
    byLanguage[language].total += 1;
    if (result.language_correct) byLanguage[language].passed += 1;
    else byLanguage[language].failed += 1;

    const key = `${result.expected_action} -> ${result.actual_action}`;
    confusion[key] = (confusion[key] || 0) + 1;
  }

  return {
    dataset_count: results.length,
    processed,
    passed,
    failed,
    skipped,
    accuracy_percent: accuracy,
    cost_per_rescued_shipment: null,
    cost_status: "unavailable",
    by_intent: byIntent,
    by_language: byLanguage,
    confusion_matrix: confusion,
    failures: results.filter(
      (result) => !result.skipped &&
        !(result.action_correct && result.details_correct),
    ),
    known_limitations: [
      "Conversation creation and customer turns use the live Express routes.",
      "All TMS requests are mocked; results do not include live TMS behavior.",
      "No token or infrastructure cost data was supplied.",
      "Subjective empathy and response quality require manual review.",
    ],
  };
}

function writeReport(report) {
  fs.writeFileSync(jsonReportPath, JSON.stringify(report, null, 2));
  const markdown = [
    "# Live-route Evaluation Report",
    "",
    `- Dataset count: ${report.dataset_count}`,
    `- Processed: ${report.processed}`,
    `- Passed: ${report.passed}`,
    `- Failed: ${report.failed}`,
    `- Skipped: ${report.skipped}`,
    `- Accuracy: ${report.accuracy_percent}%`,
    `- Cost per rescued shipment: unavailable`,
    "",
    "## Confusion Matrix",
    "",
    ...Object.entries(report.confusion_matrix).map(
      ([key, count]) => `- ${key}: ${count}`,
    ),
    "",
    "## Failed Cases",
    "",
    ...report.failures.map(
      (item) =>
        `- ${item.conversation_id}: expected ${item.expected_action}, actual ${item.actual_action}`,
    ),
  ].join("\n");
  fs.writeFileSync(markdownReportPath, markdown);
}

async function main() {
  const records = loadSamples();
  const results = await runEvaluation(records);
  const report = buildReport(results);
  writeReport(report);
  console.log(
    `Dataset=${report.dataset_count} processed=${report.processed} passed=${report.passed} failed=${report.failed} skipped=${report.skipped} accuracy=${report.accuracy_percent}%`,
  );
  console.log(`Reports: ${jsonReportPath}, ${markdownReportPath}`);
}

main().catch((error) => {
  console.error("Evaluation failed:", safeError(error));
  process.exitCode = 1;
}).finally(() => {
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    const filePath = `${databasePath}${suffix}`;
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
});
