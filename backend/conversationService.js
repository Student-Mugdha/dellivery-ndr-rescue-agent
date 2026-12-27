const crypto = require("crypto");
const db = require("./database");
const { getBrandPolicy } = require("./brandPolicy");
const { scheduleReminder } = require("./reminderScheduler");
const { initialMessage } = require("./conversationAgent");

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

async function createConversation(localShipment) {
  const brandPolicy = getBrandPolicy(localShipment.brand);
  const brandName = localShipment.brand || "default";
  const state = {
    awb: localShipment.awb,
    reason_code: localShipment.reason_code,
    brand: brandName,
    brand_policy: brandPolicy,
    reminder_sent: 0,
    step: null,
    pending_action: null,
    pending_details: null,
  };

  const result = await dbRun(
    `INSERT INTO conversations
     (external_id, shipment_id, language, customer_turns, session_state, reminder_sent, status)
     VALUES (?, ?, ?, '[]', ?, ?, 'active')`,
    [
      crypto.randomUUID(),
      localShipment.id,
      "English",
      JSON.stringify(state),
      state.reminder_sent,
    ],
  );
  const conversationId = result.lastID;

  await dbRun(
    `INSERT INTO conversation_events
     (conversation_id, event_type, event_details)
     VALUES (?, 'conversation_created', ?)`,
    [conversationId, JSON.stringify({ awb: localShipment.awb })],
  );
  await dbRun(
    `INSERT OR IGNORE INTO shipment_timeline
     (shipment_id, awb, event_type, event_source, event_details, dedupe_key)
     VALUES (?, ?, 'CONVERSATION_CREATED', 'agent', ?, ?)`,
    [
      localShipment.id,
      localShipment.awb,
      JSON.stringify({ conversation_id: conversationId, brand: brandName }),
      `conversation-created:${conversationId}`,
    ],
  );

  if (
    brandPolicy.reminder?.enabled &&
    ["CUSTOMER_NOT_REACHABLE", "UNKNOWN"].includes(localShipment.reason_code)
  ) {
    await scheduleReminder({
      conversationId,
      shipmentId: localShipment.id,
      awb: localShipment.awb,
      delayMinutes: Number(
        process.env.REMINDER_DELAY_MINUTES ||
          brandPolicy.reminder.delay_minutes ||
          120,
      ),
    });
  }

  return {
    conversationId,
    message: initialMessage(localShipment.reason_code, "English"),
  };
}

module.exports = { createConversation };
