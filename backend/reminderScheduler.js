const db = require("./database");
const { safeError } = require("./piiRedaction");
const crypto = require("crypto");
const { getLocalizedResponse } = require("./conversationAgent");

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

async function isShipmentOptedOut(shipmentId) {
  return new Promise((resolve, reject) => {
    db.db.get(
      "SELECT customer_phone FROM shipments WHERE id = ?",
      [shipmentId],
      (error, shipment) => {
        if (error) return reject(error);
        if (!shipment?.customer_phone) return resolve(false);
        const phoneHash = crypto
          .createHash("sha256")
          .update(String(shipment.customer_phone).trim())
          .digest("hex");
        db.db.get(
          "SELECT id FROM opt_outs WHERE phone_hash = ?",
          [phoneHash],
          (optOutError, optOut) => {
            if (optOutError) reject(optOutError);
            else resolve(Boolean(optOut));
          },
        );
      },
    );
  });
}

async function scheduleReminder({ conversationId, shipmentId, awb, delayMinutes = 120 }) {
  const existing = await dbGet(
    `SELECT id FROM reminder_jobs
     WHERE conversation_id = ? AND reminder_status IN ('pending', 'sent')
     LIMIT 1`,
    [conversationId],
  );
  if (existing) return existing.id;

  const scheduledAt = new Date(
    Date.now() + Math.max(1, Number(delayMinutes)) * 60_000,
  ).toISOString().replace("T", " ").slice(0, 19);

  const result = await dbRun(
    `INSERT INTO reminder_jobs
     (conversation_id, shipment_id, awb, reminder_status, scheduled_at)
     VALUES (?, ?, ?, 'pending', ?)`,
    [conversationId, shipmentId, awb, scheduledAt],
  );
  return result.lastID;
}

async function cancelPendingReminders(conversationId) {
  await dbRun(
    `UPDATE reminder_jobs
     SET reminder_status = 'canceled',
         canceled_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP
     WHERE conversation_id = ? AND reminder_status IN ('pending', 'sent')`,
    [conversationId],
  );
}

async function recoverAndProcessDueReminders() {
  const dueReminders = await new Promise((resolve, reject) => {
    db.db.all(
      `SELECT r.*, c.status AS conversation_status, c.language
       FROM reminder_jobs r
       JOIN conversations c ON c.id = r.conversation_id
       WHERE r.reminder_status = 'pending'
         AND r.scheduled_at <= CURRENT_TIMESTAMP
         AND c.status IN ('active', 'awaiting_customer')`,
      (error, rows) => {
        if (error) reject(error);
        else resolve(rows);
      },
    );
  });

  for (const job of dueReminders) {
    const shipment = await new Promise((resolve, reject) => {
      db.db.get(
        "SELECT customer_phone FROM shipments WHERE id = ?",
        [job.shipment_id],
        (error, row) => {
          if (error) reject(error);
          else resolve(row);
        },
      );
    });
    if (shipment?.customer_phone) {
      const phoneHash = crypto
        .createHash("sha256")
        .update(String(shipment.customer_phone).trim())
        .digest("hex");
      const optedOut = await new Promise((resolve, reject) => {
        db.db.get(
          "SELECT id FROM opt_outs WHERE phone_hash = ?",
          [phoneHash],
          (error, row) => {
            if (error) reject(error);
            else resolve(row);
          },
        );
      });
      if (optedOut) {
        await dbRun(
          `UPDATE reminder_jobs
           SET reminder_status = 'canceled',
               canceled_at = CURRENT_TIMESTAMP,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [job.id],
        );
        continue;
      }
    }

    const escalationMinutes = Number(process.env.REMINDER_ESCALATION_DELAY_MINUTES || 120);
    const escalationAt = new Date(
      Date.now() + Math.max(1, escalationMinutes) * 60_000,
    ).toISOString().replace("T", " ").slice(0, 19);

    await dbRun(
      `UPDATE reminder_jobs
       SET reminder_status = 'sent',
           sent_at = CURRENT_TIMESTAMP,
           scheduled_at = ?,
           retry_count = retry_count + 1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [escalationAt, job.id],
    );

    await dbRun(
      `INSERT INTO messages (conversation_id, sender, content)
       VALUES (?, 'agent', ?)`,
      [
        job.conversation_id,
        getLocalizedResponse(job.language || "English", "reminder"),
      ],
    );
  }

  const dueEscalations = await new Promise((resolve, reject) => {
    db.db.all(
      `SELECT r.*, c.status AS conversation_status, c.language
       FROM reminder_jobs r
       JOIN conversations c ON c.id = r.conversation_id
       WHERE r.reminder_status = 'sent'
         AND r.scheduled_at <= CURRENT_TIMESTAMP
         AND c.status IN ('active', 'awaiting_customer')`,
      (error, rows) => {
        if (error) reject(error);
        else resolve(rows);
      },
    );
  });

  for (const job of dueEscalations) {
    if (await isShipmentOptedOut(job.shipment_id)) {
      await dbRun(
        `UPDATE reminder_jobs
         SET reminder_status = 'canceled',
             canceled_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`,
        [job.id],
      );
      continue;
    }
    await dbRun(
      `UPDATE reminder_jobs
       SET reminder_status = 'escalated',
           escalated_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [job.id],
    );

    await dbRun(
      "INSERT OR IGNORE INTO human_takeover (conversation_id, status) VALUES (?, 'requested')",
      [job.conversation_id],
    );
    await dbRun(
      `UPDATE conversations
       SET status = 'human_takeover',
           outcome = 'escalated_operations',
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [job.conversation_id],
    );
    await dbRun(
      `INSERT OR IGNORE INTO conversation_lifecycle_events
       (conversation_id, from_status, to_status, reason)
       VALUES (?, 'active', 'human_takeover', 'reminder_escalation')`,
      [job.conversation_id],
    );
  }
}

function startReminderWorker(intervalMs = 60_000) {
  const interval = setInterval(() => {
    recoverAndProcessDueReminders().catch((error) => {
      console.error("Reminder worker failed:", safeError(error));
    });
  }, Math.max(5_000, Number(intervalMs)));
  interval.unref?.();
  recoverAndProcessDueReminders().catch((error) => {
    console.error("Reminder recovery failed:", safeError(error));
  });
  return interval;
}

module.exports = {
  scheduleReminder,
  cancelPendingReminders,
  recoverAndProcessDueReminders,
  startReminderWorker,
};
