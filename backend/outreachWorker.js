const db = require("./database");
const tms = require("./tmsClient");
const { safeError } = require("./piiRedaction");

const DEFAULT_INTERVAL_MS = 5 * 60 * 1000;

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.db.get(sql, params, (error, row) => {
      if (error) reject(error);
      else resolve(row);
    });
  });
}

function createOutreachWorker({
  listNdrs = () => tms.listAllNdr(),
  hasConversation = async (awb) =>
    dbGet(
      `SELECT c.id
     FROM conversations c
     JOIN shipments s ON s.id = c.shipment_id
     WHERE s.awb = ?
     LIMIT 1`,
      [awb],
    ).then(Boolean),
  syncShipment,
  isOptedOut,
  createConversation,
  logError = (error) =>
    console.error("Automatic outreach failed:", safeError(error)),
} = {}) {
  let timer = null;
  let polling = false;

  async function poll() {
    if (polling) return 0;
    polling = true;
    let created = 0;

    try {
      const response = await listNdrs();
      const rows = response.data || response.events || response.results || [];
      const seenAwbs = new Set();

      for (const ndr of rows) {
        if (created >= 5) break;
        const awb = String(ndr.awb || "").trim();
        if (!awb || seenAwbs.has(awb)) continue;
        seenAwbs.add(awb);

        try {
          if (ndr.opted_out === true || ndr.customer?.opted_out === true)
            continue;
          if (await hasConversation(awb)) continue;
          const shipment = await syncShipment(awb);
          if (
            !shipment ||
            shipment.opted_out ||
            (await isOptedOut(shipment.customer_phone))
          )
            continue;
          if (await hasConversation(awb)) continue;
          await createConversation(shipment);
          created += 1;
        } catch (error) {
          logError(error);
        }
      }
    } catch (error) {
      logError(error);
    } finally {
      polling = false;
    }

    return created;
  }

  function start() {
    if (timer) return timer;
    void poll();
    timer = setInterval(() => void poll(), DEFAULT_INTERVAL_MS);
    return timer;
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { poll, start, stop };
}

module.exports = { createOutreachWorker, DEFAULT_INTERVAL_MS };
