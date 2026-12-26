const fs = require("fs");
const path = require("path");
const agent = require("../conversationAgent");

const samplePath = path.join(__dirname, "..", "..", "sample_conversations.jsonl");
const jsonReportPath = path.join(__dirname, "..", "evaluation-results.json");
const markdownReportPath = path.join(__dirname, "..", "evaluation-results.md");

function normalizeGoldLanguage(language) {
  if (language === "hi") return "Hindi";
  if (language === "hinglish") return "Hinglish";
  if (language === "ta") return "Tamil";
  if (language === "en") return "English";
  return language || "English";
}

function isConfirmation(text) {
  return agent.isExplicitConfirmation(text);
}

function processOfflineRecord(record) {
  const state = {
    pending_action: null,
    pending_details: null,
    outcome: null,
  };
  let actualLanguage = normalizeGoldLanguage(record.language);

  for (const customerText of record.customer_turns || []) {
    const detected = agent.detectLanguage(customerText);
    if (detected !== "English") actualLanguage = detected;

    const intent = agent.determineIntent(customerText);

    if (intent === "opt_out") {
      state.outcome = "opt_out";
      continue;
    }
    if (intent === "angry") {
      state.outcome = "close_politely";
      continue;
    }
    if (intent === "no_promise") {
      state.outcome = "no_promise";
      continue;
    }
    if (intent === "redirect") {
      state.outcome = "redirect";
      continue;
    }
    if (state.pending_action === "rto" && isConfirmation(customerText)) {
      state.outcome = "rto";
      state.pending_action = null;
      continue;
    }
    if (intent === "never_ordered" || intent === "refuse_delivery") {
      state.pending_action = "rto";
      state.outcome = "rto_pending";
      continue;
    }
    if (state.pending_action === "prepaid" && isConfirmation(customerText)) {
      state.outcome = "prepaid";
      state.pending_action = null;
      continue;
    }
    if (intent === "prepaid") {
      state.pending_action = "prepaid";
      state.outcome = "prepaid_pending";
      continue;
    }
    if (state.pending_action === "address_update" && isConfirmation(customerText)) {
      state.outcome = "address_update";
      state.pending_action = null;
      continue;
    }
    if (intent === "address_issue") {
      const parsed = agent.parseAddress(customerText);
      state.pending_action = "address_update";
      state.pending_details = parsed;
      state.outcome = "address_pending";
      continue;
    }
    if (state.pending_action === "reattempt" && isConfirmation(customerText)) {
      state.outcome = "reattempt";
      state.pending_action = null;
      continue;
    }
    if (intent === "reattempt") {
      const date = agent.parseRequestedDate(customerText);
      const slot = agent.parseSlot(customerText);
      if (date.valid && slot) {
        state.pending_action = "reattempt";
        state.pending_details = {
          date: date.date,
          offset: date.offset,
          slot,
        };
        state.outcome = "reattempt_pending";
      } else {
        state.outcome = "redirect";
      }
    }
  }

  if ((record.customer_turns || []).length === 0) {
    state.outcome = "no_reply";
  }

  return state;
}

function loadSamples() {
  if (!fs.existsSync(samplePath)) {
    throw new Error(`Sample file missing: ${samplePath}`);
  }

  return fs
    .readFileSync(samplePath, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON on sample line ${index + 1}`);
      }
    });
}

function actualOutcomeMatches(record, state) {
  const expected = record.gold?.action || null;
  if (!expected) return { action: false, details: true };

  let action = state.outcome === expected;
  if (expected === "address_update" && state.outcome === "address_update") {
    action = true;
  }
  if (expected === "reattempt" && state.outcome === "reattempt") {
    action = true;
  }
  if (expected === "no_reply" && state.outcome === "no_reply") {
    action = true;
  }
  if (expected === "close_politely" && state.outcome === "close_politely") {
    action = true;
  }

  let details = true;
  if (expected === "address_update") {
    const parsed = agent.parseAddress((record.customer_turns || []).join(" "));
    details =
      (!record.gold.line1 || parsed.line1 === record.gold.line1) &&
      (!record.gold.landmark || parsed.landmark === record.gold.landmark) &&
      (!record.gold.pincode || parsed.pincode === record.gold.pincode);
  }
  if (expected === "reattempt") {
    const text = (record.customer_turns || []).join(" ");
    details =
      (record.gold.slot === undefined ||
        agent.parseSlot(text) === record.gold.slot) &&
      (record.gold.day_offset === undefined ||
        (() => {
          const date = agent.parseRequestedDate(text);
          return date.valid && date.offset === record.gold.day_offset;
        })());
  }
  return { action, details };
}

function main() {
  const records = loadSamples();
  const results = records.map((record) => {
    const state = processOfflineRecord(record);
    const match = actualOutcomeMatches(record, state);
    const expectedLanguage = normalizeGoldLanguage(record.language);
    const text = (record.customer_turns || []).join(" ");
    const detectedLanguage = agent.detectLanguage(text);
    const languageCorrect =
      expectedLanguage === detectedLanguage ||
      ((record.language === "hinglish") && detectedLanguage === "Hinglish");

    return {
      conversation_id: record.conversation_id,
      language: record.language || "unknown",
      detected_language: detectedLanguage,
      reason_code: record.reason_code,
      expected_action: record.gold?.action || null,
      actual_action: state.outcome,
      confirmation_status: state.pending_action
        ? "pending"
        : state.outcome === "rto" ||
            state.outcome === "prepaid" ||
            state.outcome === "address_update" ||
            state.outcome === "reattempt"
          ? "confirmed"
          : "not_required",
      action_correct: match.action,
      details_correct: match.details,
      language_correct: languageCorrect,
      skipped: !record.gold?.action,
    };
  });

  const processed = results.filter((result) => !result.skipped).length;
  const passed = results.filter(
    (result) => result.action_correct && result.details_correct,
  ).length;
  const failed = results.filter(
    (result) => !result.skipped && !(result.action_correct && result.details_correct),
  ).length;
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

    const language = result.language || "unknown";
    byLanguage[language] ||= { total: 0, passed: 0, failed: 0 };
    byLanguage[language].total += 1;
    if (result.language_correct) byLanguage[language].passed += 1;
    else byLanguage[language].failed += 1;

    const key = `${result.expected_action || "unknown"} -> ${result.actual_action}`;
    confusion[key] = (confusion[key] || 0) + 1;
  }

  const failures = results.filter(
    (result) => !result.skipped && !(result.action_correct && result.details_correct),
  );

  const report = {
    dataset_count: records.length,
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
    failures,
    known_limitations: [
      "Offline rule simulation; no real TMS writes.",
      "No token or infrastructure cost data supplied.",
      "TMS live state is not part of JSONL gold labels.",
      "Subjective empathy and response quality require manual review.",
    ],
  };

  fs.writeFileSync(jsonReportPath, JSON.stringify(report, null, 2));

  const markdown = [
    "# 300-Conversation Evaluation Report",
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
    ...Object.entries(report.confusion_matrix).map(([key, count]) => `- ${key}: ${count}`),
    "",
    "## Failed Cases",
    "",
    ...report.failures.slice(0, 300).map((item) =>
      `- ${item.conversation_id}: expected ${item.expected_action}, actual ${item.actual_action}`,
    ),
  ].join("\n");

  fs.writeFileSync(markdownReportPath, markdown);
  console.log(
    `Dataset=${report.dataset_count} processed=${report.processed} passed=${report.passed} failed=${report.failed} skipped=${report.skipped} accuracy=${report.accuracy_percent}%`,
  );
  console.log(`Reports: ${jsonReportPath}, ${markdownReportPath}`);
}

main();
