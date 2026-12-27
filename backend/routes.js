const express = require("express");
const crypto = require("crypto");
const router = express.Router();

const db = require("./database");
const tms = require("./tmsClient");
const { cancelPendingReminders } = require("./reminderScheduler");
const { getBrandPolicy, isActionAllowed } = require("./brandPolicy");
const { safeError, redactSensitiveText } = require("./piiRedaction");
const { getVoiceProvider } = require("./voiceProvider");
const { evaluatePincodeResponse } = require("./pincodeValidation");
const { requireEvalHooks } = require("./operatorAuth");
const { createConversation } = require("./conversationService");
const {
  detectLanguage,
  determineIntent,
  generateResponse,
  parseRequestedDate,
  parseSlot,
  parseAddress,
  getDeliveryChoices,
  getLocalizedResponse,
  createStructuredOutcome,
  resolveConversationLanguage,
  isExplicitConfirmation,
} = require("./conversationAgent");

const conversationApiKeys = new Map();
const pendingMessageRequests = new Set();

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve(this);
    });
  });
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.db.get(sql, params, (error, row) => {
      if (error) reject(error);
      else resolve(row);
    });
  });
}

async function transitionConversationStatus(conversationId, fromStatus, toStatus, reason) {
  const normalizedFrom = fromStatus === "closed" ? "resolved" : String(fromStatus || "unknown");
  if (normalizedFrom === toStatus) return;

  await dbRun(
    "UPDATE conversations SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    [toStatus, conversationId],
  );
  await dbRun(
    `INSERT INTO conversation_lifecycle_events
     (conversation_id, from_status, to_status, reason)
     VALUES (?, ?, ?, ?)`,
    [conversationId, normalizedFrom, toStatus, String(reason || "state_transition")],
  );
}

function statusFromConversationState(state) {
  if (state.outcome === "opted_out") return "opted_out";
  if (state.outcome === "human_takeover" || state.outcome === "escalated_operations") {
    return "human_takeover";
  }
  if (
    ["reattempted", "address_updated", "prepaid", "rto", "resolved_by_operator", "close_politely"].includes(
      state.outcome,
    )
  ) {
    return "resolved";
  }
  if (state.pending_action || state.step === "awaiting_customer") {
    return "awaiting_customer";
  }
  return "active";
}

function phoneHash(phone) {
  if (!phone) return null;
  return crypto.createHash("sha256").update(String(phone).trim()).digest("hex");
}

async function isCustomerOptedOut(phone) {
  const hash = phoneHash(phone);
  if (!hash) return false;
  return Boolean(await dbGet("SELECT id FROM opt_outs WHERE phone_hash = ?", [hash]));
}

async function addShipmentTimelineEvent({
  shipmentId,
  awb,
  eventType,
  eventSource = "system",
  eventDetails = {},
  dedupeKey,
}) {
  if (!dedupeKey) {
    dedupeKey = crypto
      .createHash("sha256")
      .update(JSON.stringify({ shipmentId, awb, eventType, eventDetails }))
      .digest("hex");
  }

  await dbRun(
    `INSERT OR IGNORE INTO shipment_timeline
     (shipment_id, awb, event_type, event_source, event_details, dedupe_key)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      shipmentId,
      awb,
      eventType,
      eventSource,
      JSON.stringify(eventDetails),
      dedupeKey,
    ],
  );
}

function requestHash(operation, awb, body) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ operation, awb, body }))
    .digest("hex");
}

async function reconcileWriteOutcome(operation, awb, body, apiKey) {
  try {
    const shipment = await tms.getShipment(awb, apiKey);
    if (!shipment) return { state: "uncertain" };

    if (operation === "reattempt") {
      const nextAttempt = shipment.next_attempt;
      if (
        nextAttempt?.date === body.date &&
        nextAttempt?.slot === body.slot
      ) {
        return { state: "completed", response: shipment };
      }
      return { state: "unconfirmed" };
    }
    if (operation === "address_update") {
      const address = shipment.address || {};
      if (
        address.line1 === body.line1 &&
        address.landmark === body.landmark &&
        address.pincode === body.pincode
      ) {
        return { state: "completed", response: shipment };
      }
      return { state: "unconfirmed" };
    }
    if (operation === "prepaid") {
      if (shipment.payment_mode === "PREPAID_PENDING") {
        return { state: "completed", response: shipment };
      }
      return { state: "unconfirmed" };
    }
    if (operation === "rto") {
      if (shipment.status === "RTO_CONFIRMED") {
        return { state: "completed", response: shipment };
      }
      return { state: "unconfirmed" };
    }
    if (operation === "opt_out") {
      if (shipment.opted_out === true) {
        return { state: "completed", response: shipment };
      }
      return { state: "unconfirmed" };
    }
  } catch {
    return { state: "uncertain" };
  }
  return { state: "unconfirmed" };
}

async function executeIdempotentWrite({
  conversationId,
  operation,
  awb,
  body,
  apiKey,
  write,
}) {
  const hash = requestHash(operation, awb, body);
  const idempotencyKey = crypto
    .createHash("sha256")
    .update(`${operation}:${awb}:${hash}`)
    .digest("hex");

  let record = await dbGet(
    "SELECT * FROM idempotency_records WHERE idempotency_key = ?",
    [idempotencyKey],
  );

  if (record && record.status === "completed") {
    return record.response_data ? JSON.parse(record.response_data) : {};
  }

  if (record && record.status === "uncertain") {
    const reconciled = await reconcileWriteOutcome(operation, awb, body, apiKey);
    if (reconciled.state === "completed") {
      await dbRun(
        `UPDATE idempotency_records
         SET response_data = ?, status = 'completed', updated_at = CURRENT_TIMESTAMP
         WHERE idempotency_key = ?`,
        [JSON.stringify(reconciled.response), idempotencyKey],
      );
      return reconciled.response;
    }
    const uncertainError = new Error(
      "The previous write outcome is uncertain. Automatic retry is disabled pending reconciliation.",
    );
    uncertainError.status = 409;
    throw uncertainError;
  }

  if (record && record.status === "processing") {
    const reconciled = await reconcileWriteOutcome(operation, awb, body, apiKey);
    if (reconciled.state === "completed") {
      await dbRun(
        `UPDATE idempotency_records
         SET response_data = ?, status = 'completed', updated_at = CURRENT_TIMESTAMP
         WHERE idempotency_key = ?`,
        [JSON.stringify(reconciled.response), idempotencyKey],
      );
      return reconciled.response;
    }
    await dbRun(
      "UPDATE idempotency_records SET status = 'uncertain', updated_at = CURRENT_TIMESTAMP WHERE idempotency_key = ?",
      [idempotencyKey],
    );
    const processingError = new Error(
      "The write outcome is uncertain. Automatic retry is disabled pending reconciliation.",
    );
    processingError.status = 409;
    throw processingError;
  }

  if (!record) {
    try {
      await dbRun(
        `INSERT INTO idempotency_records
         (idempotency_key, operation, request_hash, status)
         VALUES (?, ?, ?, 'processing')`,
        [idempotencyKey, operation, hash],
      );
    } catch (error) {
      if (!String(error.message || "").includes("UNIQUE constraint")) {
        throw error;
      }
      record = await dbGet(
        "SELECT * FROM idempotency_records WHERE idempotency_key = ?",
        [idempotencyKey],
      );
      if (record?.status === "completed") {
        return record.response_data ? JSON.parse(record.response_data) : {};
      }
      if (record?.status === "uncertain") {
        const uncertainError = new Error(
          "The previous write outcome is uncertain. Automatic retry is disabled pending reconciliation.",
        );
        uncertainError.status = 409;
        throw uncertainError;
      }
      if (record?.status === "processing") {
        const processingError = new Error(
          "This write is already processing. Wait for its result before retrying.",
        );
        processingError.status = 409;
        throw processingError;
      }
    }
  } else {
    await dbRun(
      "UPDATE idempotency_records SET status = 'processing', updated_at = CURRENT_TIMESTAMP WHERE idempotency_key = ?",
      [idempotencyKey],
    );
  }

  try {
    const response = await write({
      apiKey,
      idempotencyKey,
    });
    await dbRun(
      `UPDATE idempotency_records
       SET response_data = ?, status = 'completed', updated_at = CURRENT_TIMESTAMP
       WHERE idempotency_key = ?`,
      [JSON.stringify(response), idempotencyKey],
    );

    await dbRun(
      `INSERT INTO conversation_events
       (conversation_id, event_type, event_details)
       VALUES (?, ?, ?)`,
      [
        conversationId,
        `${operation}_completed`,
        JSON.stringify({ awb, request_hash: hash }),
      ],
    );

    const writeShipment = await dbGet(
      `SELECT s.id AS shipment_id
       FROM conversations c
       JOIN shipments s ON s.id = c.shipment_id
       WHERE c.id = ?`,
      [conversationId],
    );
    if (writeShipment) {
      await addShipmentTimelineEvent({
        shipmentId: writeShipment.shipment_id,
        awb,
        eventType: `${operation}_TMS_SUCCESS`,
        eventSource: "agent",
        eventDetails: { operation, response },
        dedupeKey: `write:${operation}:${awb}:${hash}:success`,
      });
    }

    return response;
  } catch (error) {
    const transient =
      error?.name === "AbortError" ||
      error?.status === 429 ||
      error?.status >= 500 ||
      /timed out|timeout|network|fetch failed/i.test(error?.message || "");

    let reconciled = { state: "uncertain" };
    if (transient) {
      reconciled = await reconcileWriteOutcome(operation, awb, body, apiKey);
    }

    await dbRun(
      `UPDATE idempotency_records
       SET status = ?, updated_at = CURRENT_TIMESTAMP
       WHERE idempotency_key = ?`,
      [
        reconciled.state === "completed"
          ? "completed"
          : transient
            ? "uncertain"
            : "failed",
        idempotencyKey,
      ],
    );

    if (reconciled.state === "completed") {
      await dbRun(
        `UPDATE idempotency_records
         SET response_data = ?, updated_at = CURRENT_TIMESTAMP
         WHERE idempotency_key = ?`,
        [JSON.stringify(reconciled.response), idempotencyKey],
      );
      const reconciledShipment = await dbGet(
        `SELECT s.id AS shipment_id
         FROM conversations c
         JOIN shipments s ON s.id = c.shipment_id
         WHERE c.id = ?`,
        [conversationId],
      );
      if (reconciledShipment) {
        await addShipmentTimelineEvent({
          shipmentId: reconciledShipment.shipment_id,
          awb,
          eventType: `${operation}_TMS_RECONCILED`,
          eventSource: "agent",
          eventDetails: { operation, response: reconciled.response },
          dedupeKey: `write:${operation}:${awb}:${hash}:reconciled`,
        });
      }
      return reconciled.response;
    }
    const writeShipment = await dbGet(
      `SELECT s.id AS shipment_id
       FROM conversations c
       JOIN shipments s ON s.id = c.shipment_id
       WHERE c.id = ?`,
      [conversationId],
    );
    if (writeShipment) {
      await addShipmentTimelineEvent({
        shipmentId: writeShipment.shipment_id,
        awb,
        eventType: `${operation}_TMS_FAILED`,
        eventSource: "agent",
        eventDetails: { operation, error: safeError(error) },
        dedupeKey: `write:${operation}:${awb}:${hash}:failed`,
      });
    }
    throw error;
  }
}

async function syncShipment(awb, apiKey) {
  const shipment = await tms.getShipment(awb, apiKey);
  if (!shipment || !shipment.awb) {
    return null;
  }

  const timeline = Array.isArray(shipment.timeline) ? shipment.timeline : [];
  const reasonCode =
    timeline.find((item) => item.event === "DELIVERY_FAILED")?.detail ||
    "UNKNOWN";

  let ndr = null;
  try {
    const ndrResult = await tms.findNdrByAwb(awb, apiKey);
    const rows = ndrResult.data || ndrResult.events || ndrResult.results || [];
    ndr = rows.find((item) => item.awb === awb) || null;
  } catch {
    ndr = null;
  }

  await dbRun(
    `INSERT INTO shipments
     (ndr_id, awb, brand, reason_code, attempted_at, payment_mode,
      customer_name, customer_phone, address_line1, city, pincode, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
     ON CONFLICT(ndr_id) DO UPDATE SET
       awb = excluded.awb,
       brand = excluded.brand,
       reason_code = excluded.reason_code,
       attempted_at = excluded.attempted_at,
       payment_mode = excluded.payment_mode,
       customer_name = excluded.customer_name,
       customer_phone = excluded.customer_phone,
       address_line1 = excluded.address_line1,
       city = excluded.city,
       pincode = excluded.pincode,
       updated_at = CURRENT_TIMESTAMP`,
    [
      ndr?.ndr_id || `TMS-${awb}`,
      awb,
      shipment.brand || ndr?.brand || null,
      ndr?.reason_code || reasonCode,
      ndr?.attempted_at || null,
      shipment.payment_mode || ndr?.payment_mode || "COD",
      ndr?.customer?.name || null,
      ndr?.customer?.phone || null,
      shipment.address?.line1 || ndr?.address?.line1 || null,
      shipment.address?.city || ndr?.address?.city || null,
      shipment.address?.pincode || ndr?.address?.pincode || null,
    ],
  );

  const localShipment = await dbGet(
    "SELECT * FROM shipments WHERE awb = ?",
    [awb],
  );
  localShipment.opted_out =
    ndr?.opted_out === true || ndr?.customer?.opted_out === true;
  if (localShipment.opted_out) {
    const hash = phoneHash(localShipment.customer_phone);
    if (hash) {
      await dbRun(
        "INSERT OR IGNORE INTO opt_outs (phone_hash) VALUES (?)",
        [hash],
      );
    }
  }

  for (const event of timeline) {
    await addShipmentTimelineEvent({
      shipmentId: localShipment.id,
      awb,
      eventType: event.event || "TMS_EVENT",
      eventSource: "tms",
      eventDetails: event,
      dedupeKey: `tms:${awb}:${event.at || ""}:${event.event || ""}:${event.detail || ""}`,
    });
  }

  await addShipmentTimelineEvent({
    shipmentId: localShipment.id,
    awb,
    eventType: "SHIPMENT_SYNCED",
    eventSource: "system",
    eventDetails: { status: shipment.status, reason_code: reasonCode },
  });

  return localShipment;
}

router.get("/ndr", async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = Math.min(200, Math.max(1, Number(req.query.per_page || 50)));
    const aggregate = req.query.all === "true";
    if (aggregate) {
      res.json(await tms.listAllNdr(undefined, { perPage }));
      return;
    }
    res.json(await tms.listNdr(page, undefined, perPage));
  } catch (error) {
    console.error("NDR fetch failed:", safeError(error));
    res.status(error.status || 502).json({ error: "Could not fetch NDR events" });
  }
});

router.get("/shipments/:awb", async (req, res) => {
  try {
    res.json(await tms.getShipment(req.params.awb));
  } catch (error) {
    console.error("Shipment fetch failed:", safeError(error));
    res.status(error.status || 502).json({ error: "Could not fetch shipment" });
  }
});

router.post("/shipments/:awb/sync", async (req, res) => {
  const awb = String(req.params.awb || "").trim();
  const apiKey =
    typeof req.body?.tms_api_key === "string"
      ? req.body.tms_api_key.trim()
      : process.env.TMS_API_KEY;

  if (!awb || !apiKey) {
    return res.status(400).json({ error: "AWB and TMS API key are required." });
  }

  try {
    const shipment = await syncShipment(awb, apiKey);
    if (!shipment) {
      return res.status(404).json({ error: "Shipment not found in TMS." });
    }
    res.json({
      source: "live_tms_synced",
      shipment,
    });
  } catch (error) {
    console.error("Shipment synchronization failed:", safeError(error));
    res.status(error.status || 502).json({
      error: "Could not synchronize shipment from TMS.",
    });
  }
});

router.get("/pincodes/:pincode", async (req, res) => {
  try {
    res.json(await tms.checkPincode(req.params.pincode));
  } catch (error) {
    console.error("Pincode check failed:", safeError(error));
    res.status(error.status || 502).json({ error: "Pincode check failed" });
  }
});

router.post("/eval/conversations", requireEvalHooks, async (req, res) => {
  const awb = typeof req.body?.awb === "string" ? req.body.awb.trim() : "";
  const requestApiKey = typeof req.body?.tms_api_key === "string"
    ? req.body.tms_api_key.trim()
    : "";
  const apiKey = requestApiKey || process.env.TMS_API_KEY;

  if (!awb || !apiKey) {
    return res.status(400).json({
      error: "AWB and TMS API key are required.",
    });
  }

  try {
    const localShipment = await syncShipment(awb, apiKey);
    if (!localShipment) {
      return res.status(404).json({ error: "Shipment not found in TMS." });
    }
    if (
      localShipment.opted_out ||
      await isCustomerOptedOut(localShipment.customer_phone)
    ) {
      return res.status(409).json({ error: "This customer has opted out." });
    }

    const existing = await dbGet(
      `SELECT c.id
       FROM conversations c
       JOIN shipments s ON s.id = c.shipment_id
       WHERE s.awb = ? AND c.status IN ('active', 'awaiting_customer', 'human_takeover')
       ORDER BY c.created_at DESC
       LIMIT 1`,
      [awb],
    );
    if (existing) {
      conversationApiKeys.set(existing.id, apiKey);
      return res.status(201).json({
        conversation_id: String(existing.id),
        messages: [{ text: "Your existing active conversation has been reused." }],
      });
    }

    const created = await createConversation(localShipment);
    const conversationId = created.conversationId;
    conversationApiKeys.set(conversationId, apiKey);

    return res.status(201).json({
      conversation_id: String(conversationId),
      messages: [{ text: created.message }],
    });
  } catch (error) {
    console.error("Conversation creation failed:", safeError(error));
    const status = error.status === 404 ? 404 : error.status === 401 ? 401 : 502;
    return res.status(status).json({
      error: error.status === 404
        ? "Shipment not found in TMS."
        : "Failed to fetch shipment from TMS.",
    });
  }
});

router.post("/eval/conversations/:id/messages", requireEvalHooks, async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const conversationId = Number(req.params.id);

  if (!text) {
    return res.status(400).json({ error: "A valid message text is required." });
  }
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return res.status(400).json({ error: "Invalid conversation ID." });
  }

  const messageRequestKey = crypto
    .createHash("sha256")
    .update(`${conversationId}:${text}`)
    .digest("hex");
  if (pendingMessageRequests.has(messageRequestKey)) {
    return res.status(409).json({
      error: "This message is already being processed.",
    });
  }
  pendingMessageRequests.add(messageRequestKey);

  let conversation = null;
  let state = null;
  let customerTurns = null;

  try {
    conversation = await dbGet(
      `SELECT c.*, s.awb, s.reason_code, s.brand, s.customer_phone,
              s.address_line1, s.city, s.pincode, s.payment_mode
       FROM conversations c
       JOIN shipments s ON s.id = c.shipment_id
       WHERE c.id = ?`,
      [conversationId],
    );

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }
    if (await isCustomerOptedOut(conversation.customer_phone)) {
      await cancelPendingReminders(conversationId);
      await dbRun(
        "UPDATE conversations SET outcome = 'opted_out', status = 'opted_out', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [conversationId],
      );
      await transitionConversationStatus(
        conversationId,
        conversation.status,
        "opted_out",
        "customer_opt_out_record",
      );
      return res.status(409).json({ error: "This customer has opted out." });
    }
    if (!["active", "awaiting_customer"].includes(conversation.status)) {
      let reason = "This conversation is no longer active.";
      if (conversation.status === "human_takeover") {
        reason = "This conversation is with a human operator.";
      } else if (conversation.status === "opted_out") {
        reason = "This customer has opted out.";
      } else if (conversation.status === "resolved") {
        reason = "This conversation was resolved.";
      } else if (conversation.status === "expired") {
        reason = "This conversation has expired.";
      } else if (conversation.status === "closed") {
        reason = "This conversation is closed.";
      }
      return res.status(409).json({ error: reason });
    }

    const expiryHours = Math.max(
      1,
      Number(process.env.CONVERSATION_EXPIRY_HOURS || 24),
    );
    const updatedAt = new Date(
      String(conversation.updated_at).replace(" ", "T") + "Z",
    ).getTime();
    if (
      Number.isFinite(updatedAt) &&
      Date.now() - updatedAt > expiryHours * 60 * 60 * 1000
    ) {
      await transitionConversationStatus(
        conversationId,
        conversation.status,
        "expired",
        "conversation_expired",
      );
      await cancelPendingReminders(conversationId);
      pendingMessageRequests.delete(messageRequestKey);
      return res.status(409).json({
        error: "This conversation has expired.",
      });
    }

    state = {};
    try {
      state = JSON.parse(conversation.session_state || "{}");
    } catch {
      state = {};
    }
    state.awb = conversation.awb;
    state.reason_code = conversation.reason_code;

    customerTurns = [];
    try {
      customerTurns = JSON.parse(conversation.customer_turns || "[]");
    } catch {
      customerTurns = [];
    }
    if (
      customerTurns.length &&
      customerTurns[customerTurns.length - 1].text === text
    ) {
      const lastAgent = await dbGet(
        `SELECT content
         FROM messages
         WHERE conversation_id = ? AND sender = 'agent'
         ORDER BY id DESC
         LIMIT 1`,
        [conversationId],
      );
      pendingMessageRequests.delete(messageRequestKey);
      return res.json({
        messages: [{ text: lastAgent?.content || "Your previous message is already being processed." }],
      });
    }
    customerTurns.push({ text });

    const language = resolveConversationLanguage(
      state.last_language ||
        (conversation.language !== "English" ? conversation.language : "English"),
      text,
    );
    const intent = determineIntent(text);
    const explicitConfirmation = isExplicitConfirmation(text);
    if (
      intent === "reattempt" &&
      state.pending_action &&
      state.pending_action !== "reattempt"
    ) {
      state.pending_action = "reattempt";
      state.pending_details = null;
    }
    await cancelPendingReminders(conversationId);
    const apiKey = conversationApiKeys.get(conversationId) || process.env.TMS_API_KEY;
    let responseText = "";
    let tmsWritebackStatus = "not_attempted";
    const actionForIntent =
      intent === "reattempt" ? "reattempt"
        : intent === "address_issue" ? "address_update"
          : intent === "prepaid" ? "prepaid"
            : null;
    const brandPolicyRestricted =
      actionForIntent &&
      !isActionAllowed(conversation.brand, actionForIntent);

    if (brandPolicyRestricted) {
      responseText = language === "Hindi"
        ? "यह कार्रवाई इस ब्रांड के लिए उपलब्ध नहीं है। मैं आपको संचालन टीम से जोड़ सकता हूँ।"
        : language === "Hinglish"
          ? "Ye action is brand ke liye available nahi hai. Main operations team se connect kar sakta hoon."
          : language === "Tamil"
            ? "இந்த செயல்பாடு இந்த பிராண்டுக்கு கிடைக்காது. ஆபரேஷன்ஸ் குழுவுடன் இணைக்கிறேன்."
            : "This action is not available for this brand. I can escalate the request to operations.";
      state.step = "escalation_required";
      await dbRun(
        "INSERT OR IGNORE INTO human_takeover (conversation_id, status) VALUES (?, 'requested')",
        [conversationId],
      );
      await dbRun(
        "UPDATE conversations SET outcome = 'human_takeover', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [JSON.stringify(state), language, conversationId],
      );
    } else if (
      intent === "negative" &&
      state.pending_action &&
      state.pending_action !== "rto"
    ) {
      state.pending_action = null;
      state.pending_details = null;
      responseText = getLocalizedResponse(language, "invalid");
    } else if (intent === "opt_out") {
      const hash = phoneHash(conversation.customer_phone);
      if (hash) {
        await dbRun(
          "INSERT OR IGNORE INTO opt_outs (phone_hash) VALUES (?)",
          [hash],
        );
      }
      state.step = "closed";
      state.outcome = "opted_out";
      await dbRun(
        "UPDATE conversations SET outcome = 'opted_out', status = 'opted_out', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [JSON.stringify(state), language, conversationId],
      );
      await executeIdempotentWrite({
        conversationId,
        operation: "opt_out",
        awb: conversation.awb,
        body: {},
        apiKey,
        write: (options) => tms.optOut(conversation.awb, options),
      });
      responseText = generateResponse(language, "opt_out");
    } else if (
      intent === "angry" ||
      (state.pending_action === "rto" &&
        !explicitConfirmation &&
        intent !== "reattempt")
    ) {
      state.step = "closed";
      state.pending_action = null;
      state.pending_details = null;
      state.outcome = "close_politely";
      await dbRun(
        "UPDATE conversations SET outcome = 'close_politely', status = 'resolved', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [JSON.stringify(state), language, conversationId],
      );
      responseText = getLocalizedResponse(language, "refusal");
    } else if (state.pending_action === "rto" && explicitConfirmation) {
      if (!isActionAllowed(conversation.brand, "rto")) {
        responseText = "RTO actions are not available for this brand.";
        state.step = "closed";
      } else {
        await executeIdempotentWrite({
          conversationId,
          operation: "rto",
          awb: conversation.awb,
          body: { reason: "Customer confirmed never ordered / refused delivery" },
          apiKey,
          write: (options) =>
            tms.markRto(
              conversation.awb,
              "Customer confirmed never ordered / refused delivery",
              options,
            ),
        });
        state.step = "closed";
        state.outcome = "rto";
        await dbRun(
          "UPDATE conversations SET outcome = 'rto', status = 'resolved', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          [JSON.stringify(state), language, conversationId],
        );
        responseText = getLocalizedResponse(language, "rto_success");
      }
    } else if (
      intent === "never_ordered" ||
      intent === "refuse_delivery" ||
      intent === "rto"
    ) {
      state.pending_action = "rto";
      responseText = getLocalizedResponse(language, "rto_prompt");
    } else if (intent === "prepaid" || state.pending_action === "prepaid") {
      if (state.pending_action === "prepaid" && explicitConfirmation) {
        const paymentResult = await executeIdempotentWrite({
          conversationId,
          operation: "prepaid",
          awb: conversation.awb,
          body: { mode: "prepaid" },
          apiKey,
          write: (options) => tms.switchToPrepaid(conversation.awb, options),
        });
        const paymentLink =
          paymentResult.payment_link ||
          paymentResult.paymentLink ||
          paymentResult.url ||
          paymentResult.link ||
          null;
        state.step = "closed";
        state.outcome = "prepaid";
        await dbRun(
          "UPDATE conversations SET outcome = 'prepaid', status = 'resolved', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          [JSON.stringify(state), language, conversationId],
        );
        responseText = paymentLink
          ? `${getLocalizedResponse(language, "prepaid_success")} Official payment link: ${paymentLink}`
          : getLocalizedResponse(language, "prepaid_success");
      } else {
        state.pending_action = "prepaid";
        responseText = getLocalizedResponse(language, "prepaid_prompt");
      }
    } else if (
      intent === "address_issue" ||
      state.pending_action === "address_update"
    ) {
      if (state.pending_action === "address_update" && explicitConfirmation) {
        const details = state.pending_details;
        let pincodeCheck = null;
        try {
          pincodeCheck = await tms.checkPincode(details.pincode, apiKey);
        } catch {
          pincodeCheck = null;
        }
        const pincodeResult = evaluatePincodeResponse(details.pincode, pincodeCheck);

        if (!pincodeResult.canUpdateAddress) {
          if (pincodeResult.status === "invalid_format") {
            responseText = getLocalizedResponse(
              language,
              "pincode_invalid_format",
            );
          } else if (pincodeResult.status === "invalid") {
            responseText = getLocalizedResponse(language, "pincode_invalid");
          } else if (pincodeResult.status === "unserviceable") {
            responseText = getLocalizedResponse(language, "pincode_unserviceable");
          } else {
            responseText = getLocalizedResponse(language, "pincode_unknown");
          }
        } else {
          await executeIdempotentWrite({
            conversationId,
            operation: "address_update",
            awb: conversation.awb,
            body: {
              line1: details.line1,
              landmark: details.landmark,
              city: conversation.city,
              pincode: details.pincode,
            },
            apiKey,
            write: (options) =>
              tms.updateAddress(conversation.awb, {
                line1: details.line1,
                landmark: details.landmark,
                city: conversation.city,
                pincode: details.pincode,
              }, options),
          });
          state.step = "closed";
          state.outcome = "address_updated";
          await dbRun(
            "UPDATE conversations SET outcome = 'address_updated', status = 'resolved', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            [JSON.stringify(state), language, conversationId],
          );
          responseText = getLocalizedResponse(language, "address_success");
        }
      } else {
        const parsed = parseAddress(text);
        state.pending_action = "address_update";
        state.pending_details = parsed;
        const missing = [];
        if (!parsed.line1) missing.push("house number/address line");
        if (!parsed.landmark) missing.push("landmark");
        if (!parsed.pincode) missing.push("6-digit pincode");

        if (missing.length) {
          responseText = `${getLocalizedResponse(language, "missing_details")} ${missing.join(", ")}.`;
        } else {
          responseText = `${getLocalizedResponse(language, "address_confirm")} ${parsed.line1}, landmark ${parsed.landmark}, pincode ${parsed.pincode}.`;
        }
      }
    } else if (
      intent === "reattempt" ||
      state.pending_action === "reattempt"
    ) {
      if (state.pending_action === "reattempt" && explicitConfirmation) {
        const details = state.pending_details;
        if (
          !details ||
          !details.date ||
          !["morning", "afternoon", "evening"].includes(details.slot)
        ) {
          responseText = getLocalizedResponse(language, "reattempt_confirm");
        } else {
        await executeIdempotentWrite({
          conversationId,
          operation: "reattempt",
          awb: conversation.awb,
          body: {
            date: details.date,
            slot: details.slot,
            note: "Customer requested through NDR rescue agent",
          },
          apiKey,
          write: (options) =>
            tms.reattempt(conversation.awb, {
              date: details.date,
              slot: details.slot,
              note: "Customer requested through NDR rescue agent",
            }, options),
        });
        state.step = "closed";
        state.outcome = "reattempted";
        await dbRun(
          "UPDATE conversations SET outcome = 'reattempted', status = 'resolved', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          [JSON.stringify(state), language, conversationId],
        );
        responseText = `${getLocalizedResponse(language, "reattempt_success")} ${details.date}, ${details.slot}.`;
        }
      } else {
        const date = parseRequestedDate(text);
        const slot = parseSlot(text);
        if (!date.valid) {
          const choices = getDeliveryChoices().map((choice) => choice.date).join(", ");
          responseText = date.reason === "sunday"
            ? getLocalizedResponse(language, "sunday")
            : `${getLocalizedResponse(language, "date_range_prompt")} ${choices}.`;
        } else if (!slot) {
          responseText = getLocalizedResponse(language, "slot_prompt");
        } else {
          state.pending_action = "reattempt";
          state.pending_details = { date: date.date, slot };
          responseText = `${getLocalizedResponse(language, "reattempt_confirm")} ${date.date}, ${slot}.`;
        }
      }
    } else if (
      /\b(no response|no reply|did not respond|didn't respond|unreachable)\b/i.test(text)
    ) {
      if (state.reminder_sent === 1) {
        await dbRun(
          "INSERT INTO human_takeover (conversation_id, status) VALUES (?, 'requested')",
          [conversationId],
        );
        state.step = "closed";
        await dbRun(
          "UPDATE conversations SET outcome = 'escalated_operations', status = 'human_takeover', session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          [JSON.stringify(state), language, conversationId],
        );
        responseText = getLocalizedResponse(language, "escalation");
      } else {
        state.reminder_sent = 1;
        responseText = getLocalizedResponse(language, "reminder");
      }
    } else {
      responseText = getLocalizedResponse(language, "invalid");
    }

    state.last_intent = intent;
    state.last_language = language;
    if (
      ["reattempted", "address_updated", "prepaid", "rto", "opted_out"].includes(
        state.outcome,
      )
    ) {
      tmsWritebackStatus = "completed";
    }
    state.structured_outcome = createStructuredOutcome({
      outcomeType: state.pending_action || state.outcome || "ongoing",
      intent,
      language,
      requiredFields: state.pending_details
        ? Object.entries(state.pending_details)
            .filter(([, value]) => !value)
            .map(([field]) => field)
        : [],
      collectedDetails: state.pending_details || {},
      confirmationStatus: state.pending_action
        ? (explicitConfirmation ? "confirmed" : "pending")
        : "not_required",
      tmsWritebackStatus,
      nextAction: state.step === "closed"
        ? "close_conversation"
        : state.pending_action
          ? "collect_missing_details"
          : "await_customer",
    });

    await dbRun(
      "INSERT INTO messages (conversation_id, sender, content) VALUES (?, 'customer', ?)",
      [conversationId, text],
    );
    await dbRun(
      "INSERT INTO messages (conversation_id, sender, content) VALUES (?, 'agent', ?)",
      [conversationId, responseText],
    );

    await addShipmentTimelineEvent({
      shipmentId: conversation.shipment_id,
      awb: conversation.awb,
      eventType: "CUSTOMER_MESSAGE",
      eventSource: "customer",
      eventDetails: { text: redactSensitiveText(text) },
    });
    await addShipmentTimelineEvent({
      shipmentId: conversation.shipment_id,
      awb: conversation.awb,
      eventType: "AI_RESPONSE",
      eventSource: "agent",
      eventDetails: { text: responseText, intent, language },
    });

    await dbRun(
      `UPDATE conversations
       SET customer_turns = ?, session_state = ?, language = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [JSON.stringify(customerTurns), JSON.stringify(state), language, conversationId],
    );

    const finalStatus = statusFromConversationState(state);
    await transitionConversationStatus(
      conversationId,
      conversation.status,
      finalStatus,
      state.pending_action
        ? `awaiting_customer:${state.pending_action}`
        : state.outcome || "message_processed",
    );

    await dbRun(
      `INSERT INTO conversation_events
       (conversation_id, event_type, event_details)
       VALUES (?, 'message_processed', ?)`,
      [
        conversationId,
        JSON.stringify({ intent, language }),
      ],
    );

    pendingMessageRequests.delete(messageRequestKey);
    return res.json({ messages: [{ text: responseText }] });
  } catch (error) {
    pendingMessageRequests.delete(messageRequestKey);
    if (typeof state !== "undefined" && typeof customerTurns !== "undefined") {
      try {
        await dbRun(
          `UPDATE conversations
           SET customer_turns = ?, session_state = ?, status = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [
            JSON.stringify(customerTurns),
            JSON.stringify(state),
            state.outcome === "opted_out"
              ? "opted_out"
              : state.pending_action
                ? "awaiting_customer"
                : conversation?.status || "active",
            conversationId,
          ],
        );
        await transitionConversationStatus(
          conversationId,
          conversation?.status || "active",
          state.outcome === "opted_out" ? "opted_out" : "awaiting_customer",
          state.outcome === "opted_out" ? "customer_opt_out" : "tms_failure",
        );
      } catch {
        // Preserve the original API error; lifecycle persistence failure is logged below.
      }
    }
    console.error("Message processing failed:", safeError(error));
    if (error.status === 409) {
      return res.status(409).json({ error: safeError(error) });
    }
    if (error.status === 404) {
      return res.status(404).json({ error: "Shipment or resource not found in TMS." });
    }
    if (error.status === 401) {
      return res.status(502).json({ error: "TMS authentication failed." });
    }
    return res.status(502).json({ error: "TMS write failed or timed out." });
  }
});

function dbAll(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.db.all(sql, params, (error, rows) => {
      if (error) reject(error);
      else resolve(rows);
    });
  });
}

router.get("/dashboard/overview", async (req, res) => {
  try {
    const [
      shipmentCounts,
      conversationCounts,
      humanCounts,
      contactedCounts,
      failedWriteCounts,
      resolvedDurations,
    ] = await Promise.all([
      dbGet(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS open_cases,
          SUM(CASE WHEN outcome = 'rto' THEN 1 ELSE 0 END) AS rto_cases
        FROM shipments
      `),
      dbGet(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status IN ('active', 'awaiting_customer') THEN 1 ELSE 0 END) AS active,
          SUM(CASE WHEN status IN ('resolved', 'closed') THEN 1 ELSE 0 END) AS closed,
          SUM(CASE WHEN outcome = 'rto' THEN 1 ELSE 0 END) AS rto,
          SUM(CASE WHEN outcome IN ('reattempted', 'address_updated', 'prepaid') THEN 1 ELSE 0 END) AS rescued
        FROM conversations
      `),
      dbGet(`
        SELECT COUNT(*) AS pending
        FROM human_takeover
        WHERE status = 'requested'
      `),
      dbGet(`
        SELECT COUNT(DISTINCT c.shipment_id) AS contacted
        FROM conversations c
        JOIN messages m ON m.conversation_id = c.id
        WHERE m.sender = 'customer'
      `),
      dbGet(`
        SELECT COUNT(*) AS failed
        FROM idempotency_records
        WHERE status = 'failed'
      `),
      dbAll(`
        SELECT created_at, updated_at
        FROM conversations
        WHERE status IN ('resolved', 'closed', 'opted_out')
      `),
    ]);

    const durations = resolvedDurations
      .map((row) => {
        const start = new Date(row.created_at).getTime();
        const end = new Date(row.updated_at).getTime();
        return Number.isFinite(start) && Number.isFinite(end) && end >= start
          ? (end - start) / 60000
          : null;
      })
      .filter((value) => value !== null)
      .sort((a, b) => a - b);
    const middle = Math.floor(durations.length / 2);
    const medianMinutes = durations.length === 0
      ? 0
      : durations.length % 2
        ? durations[middle]
        : (durations[middle - 1] + durations[middle]) / 2;

    const totalNdr = shipmentCounts?.total || 0;
    const contacted = contactedCounts?.contacted || 0;
    const resolved = conversationCounts?.closed || 0;
    const rescued = conversationCounts?.rescued || 0;
    const contactPercentage = totalNdr ? (contacted / totalNdr) * 100 : 0;
    const resolutionPercentage = contacted ? (resolved / contacted) * 100 : 0;
    const rescuePercentage = resolved ? (rescued / resolved) * 100 : 0;

    res.json({
      total_ndr: totalNdr,
      open_ndr: shipmentCounts?.open_cases || 0,
      contacted,
      resolved,
      rescued,
      rto: conversationCounts?.rto || shipmentCounts?.rto_cases || 0,
      pending_human_takeovers: humanCounts?.pending || 0,
      failed_tms_writebacks: failedWriteCounts?.failed || 0,
      contact_percentage: Number(contactPercentage.toFixed(2)),
      resolution_percentage: Number(resolutionPercentage.toFixed(2)),
      rescue_percentage: Number(rescuePercentage.toFixed(2)),
      median_time_to_resolve_minutes: Number(medianMinutes.toFixed(2)),
      conversations: conversationCounts?.total || 0,
      active_conversations: conversationCounts?.active || 0,
      closed_conversations: conversationCounts?.closed || 0,
    });
  } catch (error) {
    console.error("Dashboard overview failed:", safeError(error));
    res.status(500).json({ error: "Could not load dashboard overview." });
  }
});

router.get("/conversations", async (req, res) => {
  try {
    const search = typeof req.query.search === "string"
      ? req.query.search.trim()
      : "";
    const status = typeof req.query.status === "string"
      ? req.query.status.trim()
      : "";
    const clauses = [];
    const params = [];

    if (search) {
      clauses.push("(s.awb LIKE ? OR s.brand LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }
    if (status === "active" || status === "closed") {
      clauses.push("c.status = ?");
      params.push(status);
    }

    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = await dbAll(`
      SELECT
        c.id,
        c.external_id,
        c.language,
        c.outcome,
        c.status,
        c.updated_at,
        s.awb,
        s.brand,
        s.reason_code,
        s.status AS shipment_status,
        EXISTS(
          SELECT 1 FROM human_takeover h
          WHERE h.conversation_id = c.id AND h.status = 'requested'
        ) AS human_takeover
      FROM conversations c
      JOIN shipments s ON s.id = c.shipment_id
      ${where}
      ORDER BY c.updated_at DESC
      LIMIT 200
    `, params);

    res.json({ conversations: rows });
  } catch (error) {
    console.error("Conversation listing failed:", safeError(error));
    res.status(500).json({ error: "Could not load conversations." });
  }
});

router.get("/conversations/:id", async (req, res) => {
  const conversationId = Number(req.params.id);
  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return res.status(400).json({ error: "Invalid conversation ID." });
  }

  try {
    const conversation = await dbGet(`
      SELECT
        c.id,
        c.external_id,
        c.language,
        c.outcome,
        c.status,
        c.session_state,
        c.created_at,
        c.updated_at,
        s.awb,
        s.brand,
        s.reason_code,
        s.status AS shipment_status
      FROM conversations c
      JOIN shipments s ON s.id = c.shipment_id
      WHERE c.id = ?
    `, [conversationId]);

    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    const [messages, events, takeover, takeoverAudit] = await Promise.all([
      dbAll(`
        SELECT sender, content, timestamp
        FROM messages
        WHERE conversation_id = ?
        ORDER BY id ASC
      `, [conversationId]),
      dbAll(`
        SELECT event_type, event_details, created_at
        FROM conversation_events
        WHERE conversation_id = ?
        ORDER BY id ASC
      `, [conversationId]),
      dbGet(`
        SELECT status, assigned_to, created_at, resolved_at
        FROM human_takeover
        WHERE conversation_id = ?
        ORDER BY id DESC
        LIMIT 1
      `, [conversationId]),
      dbAll(`
        SELECT action, operator_name, notes, created_at
        FROM human_takeover_audit
        WHERE conversation_id = ?
        ORDER BY id ASC
      `, [conversationId]),
    ]);

    let sessionState = {};
    try {
      sessionState = JSON.parse(conversation.session_state || "{}");
    } catch {
      sessionState = {};
    }

    res.json({
      conversation: {
        ...conversation,
        session_state: sessionState,
        detected_intent: sessionState.last_intent || null,
      },
      messages,
      events,
      human_takeover: takeover || null,
      human_takeover_audit: takeoverAudit,
    });
  } catch (error) {
    console.error("Conversation detail failed:", safeError(error));
    res.status(500).json({ error: "Could not load conversation." });
  }
});

router.get("/shipments/:awb/timeline", async (req, res) => {
  const awb = String(req.params.awb || "").trim();
  if (!awb) {
    return res.status(400).json({ error: "AWB is required." });
  }

  try {
    const shipment = await dbGet(
      "SELECT id FROM shipments WHERE awb = ?",
      [awb],
    );
    if (!shipment) {
      return res.status(404).json({ error: "Shipment not found." });
    }

    const events = await dbAll(
      `SELECT event_type, event_source, event_details, created_at
       FROM shipment_timeline
       WHERE shipment_id = ?
       ORDER BY datetime(created_at) ASC, id ASC`,
      [shipment.id],
    );

    res.json({
      awb,
      events: events.map((event) => ({
        type: event.event_type,
        source: event.event_source,
        details: (() => {
          try {
            return JSON.parse(event.event_details || "{}");
          } catch {
            return {};
          }
        })(),
        created_at: event.created_at,
      })),
    });
  } catch (error) {
    console.error("Shipment timeline failed:", safeError(error));
    res.status(500).json({ error: "Could not load shipment timeline." });
  }
});

router.get("/human-takeovers", async (req, res) => {
  try {
    const rows = await dbAll(`
      SELECT h.id, h.conversation_id, h.status, h.assigned_to,
             h.created_at, h.resolved_at,
             c.outcome, c.language, s.awb, s.brand, s.reason_code
      FROM human_takeover h
      JOIN conversations c ON c.id = h.conversation_id
      JOIN shipments s ON s.id = c.shipment_id
      WHERE h.status IN ('requested', 'active')
      ORDER BY h.created_at DESC
      LIMIT 200
    `);
    res.json({ takeovers: rows });
  } catch (error) {
    console.error("Human takeover list failed:", safeError(error));
    res.status(500).json({ error: "Could not load escalation queue." });
  }
});

router.post("/conversations/:id/human-takeover", async (req, res) => {
  const conversationId = Number(req.params.id);
  const action = String(req.body?.action || "").trim();
  const operatorName = String(req.body?.operator_name || "").trim();
  const notes = redactSensitiveText(String(req.body?.notes || "").trim());

  if (!Number.isInteger(conversationId) || conversationId <= 0) {
    return res.status(400).json({ error: "Invalid conversation ID." });
  }
  if (!["assign", "resolve", "reopen"].includes(action)) {
    return res.status(400).json({ error: "Action must be assign, resolve, or reopen." });
  }

  try {
    if (action === "assign") {
      await dbRun(
        "UPDATE human_takeover SET status = 'active', assigned_to = ?, resolved_at = NULL WHERE conversation_id = ?",
        [operatorName || "unassigned", conversationId],
      );
      await transitionConversationStatus(conversationId, "active", "human_takeover", "operator_assigned");
    } else if (action === "resolve") {
      await dbRun(
        "UPDATE human_takeover SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP WHERE conversation_id = ?",
        [conversationId],
      );
      await cancelPendingReminders(conversationId);
      await dbRun(
        "UPDATE conversations SET outcome = 'resolved_by_operator', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [conversationId],
      );
      await transitionConversationStatus(conversationId, "human_takeover", "resolved", "operator_resolved");
    } else {
      await dbRun(
        "UPDATE human_takeover SET status = 'requested', assigned_to = NULL, resolved_at = NULL WHERE conversation_id = ?",
        [conversationId],
      );
      await dbRun(
        "UPDATE conversations SET outcome = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        [conversationId],
      );
      await transitionConversationStatus(conversationId, "resolved", "active", "operator_reopened");
    }

    await dbRun(
      `INSERT INTO human_takeover_audit
       (conversation_id, action, operator_name, notes)
       VALUES (?, ?, ?, ?)`,
      [conversationId, action, operatorName || null, notes || null],
    );

    return res.json({
      conversation_id: String(conversationId),
      action,
      status: action === "resolve"
        ? "resolved"
        : action === "assign"
          ? "human_takeover"
          : "active",
    });
  } catch (error) {
    console.error("Human takeover action failed:", safeError(error));
    res.status(500).json({ error: "Could not update human takeover." });
  }
});

router.get("/brand-policies", async (_req, res) => {
  res.json(getBrandPolicy ? require("./brandPolicy").loadPolicies() : {});
});

router.get("/brand-policies/:brand", async (req, res) => {
  res.json({
    brand: req.params.brand,
    policy: getBrandPolicy(req.params.brand),
  });
});

router.post("/voice/calls", async (req, res) => {
  const awb = String(req.body?.awb || "").trim();
  if (!awb) {
    return res.status(400).json({ error: "AWB is required." });
  }

  const shipment = await dbGet(
    "SELECT customer_phone FROM shipments WHERE awb = ?",
    [awb],
  );
  const optOutHash = phoneHash(shipment?.customer_phone);
  if (optOutHash) {
    const optedOut = await dbGet(
      "SELECT id FROM opt_outs WHERE phone_hash = ?",
      [optOutHash],
    );
    if (optedOut) {
      return res.status(200).json({
        status: "blocked_by_opt_out",
        simulated: true,
        awb,
      });
    }
  }

  const existingCall = await dbGet(
    "SELECT id FROM voice_calls WHERE awb = ? LIMIT 1",
    [awb],
  );
  if (existingCall) {
    return res.status(409).json({
      error: "A voice call attempt already exists for this shipment.",
    });
  }

  if (String(process.env.VOICE_CALLS_ENABLED || "false").toLowerCase() !== "true") {
    await dbRun(
      `INSERT INTO voice_calls
       (awb, provider, call_status, call_outcome)
       VALUES (?, 'simulated', 'pending_provider_configuration', 'not_started')`,
      [awb],
    );
    return res.status(200).json({
      status: "pending_provider_configuration",
      simulated: true,
      awb,
    });
  }

  try {
    const provider = getVoiceProvider();
    const result = await provider.initiateCall({
      awb,
      customerMasked: "[MASKED]",
    });
    await dbRun(
      `INSERT INTO voice_calls
       (awb, provider, call_status, call_outcome, call_id)
       VALUES (?, ?, ?, ?, ?)`,
      [
        awb,
        result.provider || "unknown",
        result.status || "unknown",
        result.outcome || "not_started",
        result.call_id || null,
      ],
    );
    res.status(202).json(result);
  } catch (error) {
    res.status(503).json({
      error: "Voice calling is not configured.",
    });
  }
});

router.get("/voice/calls/:awb", async (req, res) => {
  const awb = String(req.params.awb || "").trim();
  if (!awb) {
    return res.status(400).json({ error: "AWB is required." });
  }
  const calls = await dbAll(
    `SELECT awb, provider, call_status, call_outcome, call_id,
            attempted_at, completed_at
     FROM voice_calls
     WHERE awb = ?
     ORDER BY attempted_at ASC, id ASC`,
    [awb],
  );
  res.json({ awb, calls });
});

router.syncShipment = syncShipment;
router.createConversation = createConversation;
router.isCustomerOptedOut = isCustomerOptedOut;
module.exports = router;
