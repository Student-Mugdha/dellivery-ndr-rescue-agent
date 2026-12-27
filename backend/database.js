
const sqlite3 = require("sqlite3").verbose();
const path = require("path");
const { safeError } = require("./piiRedaction");

// Create database inside backend folder
const dbPath = process.env.DELLIVERY_DB_PATH || path.join(__dirname, "dellivery.db");

const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error("Database connection failed:", safeError(err));
    } else {
        console.log("Connected to Dellivery SQLite database.");
    }
});

// Helper: execute SQL and return a Promise
function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) {
                reject(err);
            } else {
                resolve(this);
            }
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) {
                reject(err);
            } else {
                resolve(rows);
            }
        });
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) {
                reject(err);
            } else {
                resolve(row);
            }
        });
    });
}

async function ensureIdempotencySchema() {
    await run(`
        CREATE TABLE IF NOT EXISTS idempotency_records (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            idempotency_key TEXT NOT NULL UNIQUE,
            operation TEXT NOT NULL,
            request_hash TEXT,
            response_data TEXT,
            status TEXT NOT NULL DEFAULT 'pending',
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    `);

    const columns = await all("PRAGMA table_info(idempotency_records)");
    const columnNames = new Set(columns.map((column) => column.name));
    const requiredColumns = [
        "idempotency_key",
        "operation",
        "request_hash",
        "response_data",
        "status",
        "created_at",
        "updated_at",
    ];

    const missingColumns = requiredColumns.filter(
        (columnName) => !columnNames.has(columnName),
    );

    if (missingColumns.length > 0) {
        throw new Error(
            `Idempotency schema is missing required columns: ${missingColumns.join(", ")}`,
        );
    }

    const indexes = await all("PRAGMA index_list(idempotency_records)");
    const hasUniqueKeyIndex = indexes.some((index) => index.unique);

    if (!hasUniqueKeyIndex) {
        await run(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_idempotency_records_key
            ON idempotency_records(idempotency_key)
        `);
    }

    await run(`
        CREATE INDEX IF NOT EXISTS idx_idempotency_records_status
        ON idempotency_records(status)
    `);
}

async function ensureOperationalSchema() {
    await run(`
        CREATE TABLE IF NOT EXISTS shipment_timeline (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            shipment_id INTEGER NOT NULL,
            awb TEXT NOT NULL,
            event_type TEXT NOT NULL,
            event_source TEXT NOT NULL DEFAULT 'system',
            event_details TEXT,
            dedupe_key TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (shipment_id)
            REFERENCES shipments(id)
            ON DELETE CASCADE,
            UNIQUE(dedupe_key)
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS reminder_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            shipment_id INTEGER NOT NULL,
            awb TEXT NOT NULL,
            reminder_status TEXT NOT NULL DEFAULT 'pending',
            scheduled_at TEXT NOT NULL,
            sent_at TEXT,
            escalated_at TEXT,
            canceled_at TEXT,
            retry_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (conversation_id)
            REFERENCES conversations(id)
            ON DELETE CASCADE,
            FOREIGN KEY (shipment_id)
            REFERENCES shipments(id)
            ON DELETE CASCADE
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS human_takeover_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            action TEXT NOT NULL,
            operator_name TEXT,
            notes TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (conversation_id)
            REFERENCES conversations(id)
            ON DELETE CASCADE
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS voice_calls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            awb TEXT NOT NULL,
            conversation_id INTEGER,
            provider TEXT NOT NULL,
            call_status TEXT NOT NULL,
            call_outcome TEXT,
            call_id TEXT,
            attempted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            completed_at TEXT,
            FOREIGN KEY (conversation_id)
            REFERENCES conversations(id)
            ON DELETE SET NULL
        )
    `);

    await run(`
        CREATE TABLE IF NOT EXISTS conversation_lifecycle_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            from_status TEXT,
            to_status TEXT NOT NULL,
            reason TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (conversation_id)
            REFERENCES conversations(id)
            ON DELETE CASCADE
        )
    `);

    await run(`
        CREATE INDEX IF NOT EXISTS idx_shipment_timeline_awb
        ON shipment_timeline(awb)
    `);
    await run(`
        CREATE INDEX IF NOT EXISTS idx_shipment_timeline_created
        ON shipment_timeline(created_at)
    `);
    await run(`
        CREATE INDEX IF NOT EXISTS idx_reminder_jobs_status_time
        ON reminder_jobs(reminder_status, scheduled_at)
    `);
}

// Initialize all database tables
async function initializeDatabase() {
    try {
        // Enable foreign keys
        await run("PRAGMA foreign_keys = ON");

        // 1. Shipments
        await run(`
            CREATE TABLE IF NOT EXISTS shipments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ndr_id TEXT NOT NULL UNIQUE,
                awb TEXT NOT NULL,
                brand TEXT,
                reason_code TEXT NOT NULL,
                attempted_at TEXT,
                payment_mode TEXT DEFAULT 'COD',
                customer_name TEXT,
                customer_phone TEXT,
                address_line1 TEXT,
                city TEXT,
                pincode TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                outcome TEXT,
                rescued_at TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // 2. Conversations
        await run(`
            CREATE TABLE IF NOT EXISTS conversations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                external_id TEXT UNIQUE,
                shipment_id INTEGER NOT NULL,
                language TEXT DEFAULT 'English',
                customer_turns TEXT DEFAULT '[]',
                outcome TEXT,
                status TEXT NOT NULL DEFAULT 'active',
                session_state TEXT DEFAULT '{}',
                reminder_sent INTEGER NOT NULL DEFAULT 0,
                human_takeover INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

                FOREIGN KEY (shipment_id)
                REFERENCES shipments(id)
                ON DELETE CASCADE
            )
        `);

        // 3. Messages
        await run(`
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id INTEGER NOT NULL,
                sender TEXT NOT NULL,
                content TEXT NOT NULL,
                timestamp TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

                FOREIGN KEY (conversation_id)
                REFERENCES conversations(id)
                ON DELETE CASCADE
            )
        `);

        // 4. Conversation event timeline
        await run(`
            CREATE TABLE IF NOT EXISTS conversation_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id INTEGER NOT NULL,
                event_type TEXT NOT NULL,
                event_details TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

                FOREIGN KEY (conversation_id)
                REFERENCES conversations(id)
                ON DELETE CASCADE
            )
        `);

        // 5. Opt-out records
        // Store a hash of the customer's phone number instead of the raw number.
        await run(`
            CREATE TABLE IF NOT EXISTS opt_outs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                phone_hash TEXT NOT NULL UNIQUE,
                opted_out_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // 6. Human takeover records
        await run(`
            CREATE TABLE IF NOT EXISTS human_takeover (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'requested',
                assigned_to TEXT,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved_at TEXT,

                FOREIGN KEY (conversation_id)
                REFERENCES conversations(id)
                ON DELETE CASCADE
            )
        `);

        // 7. Idempotency records
        await run(`
            CREATE TABLE IF NOT EXISTS idempotency_records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                idempotency_key TEXT NOT NULL UNIQUE,
                operation TEXT NOT NULL,
                request_hash TEXT,
                response_data TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);

        await ensureIdempotencySchema();
        await ensureOperationalSchema();

        // 8. Useful indexes
        await run(`
            CREATE INDEX IF NOT EXISTS idx_shipments_status
            ON shipments(status)
        `);

        await run(`
            CREATE INDEX IF NOT EXISTS idx_shipments_awb
            ON shipments(awb)
        `);

        await run(`
            CREATE INDEX IF NOT EXISTS idx_conversations_shipment
            ON conversations(shipment_id)
        `);

        await run(`
            CREATE INDEX IF NOT EXISTS idx_conversations_status
            ON conversations(status)
        `);

        await run(`
            CREATE INDEX IF NOT EXISTS idx_messages_conversation
            ON messages(conversation_id)
        `);

        await run(`
            CREATE INDEX IF NOT EXISTS idx_events_conversation
            ON conversation_events(conversation_id)
        `);

        console.log("All Dellivery database tables initialized successfully.");

        return true;

    } catch (error) {
        console.error("Database initialization failed:", safeError(error));
        throw error;
    }
}

// Function to create a conversation
async function createConversation(awb, tms_api_key) {
    void tms_api_key;
    const shipment = await get(
        "SELECT id FROM shipments WHERE awb = ?",
        [awb],
    );
    if (!shipment) {
        throw new Error("Shipment not found in local database");
    }

    const result = await run(
        `INSERT INTO conversations
         (external_id, shipment_id, language, customer_turns, status)
         VALUES (?, ?, ?, ?, ?)`,
        [
            require("crypto").randomUUID(),
            shipment.id,
            "English",
            "[]",
            "active",
        ],
    );

    return String(result.lastID);
}

// Function to process a message
async function processMessage(conversationId, text) {
    if (!Number.isInteger(Number(conversationId)) || !String(text || "").trim()) {
        throw new Error("A valid conversation ID and message are required");
    }
    const conversation = await get(
        "SELECT id, status FROM conversations WHERE id = ?",
        [Number(conversationId)],
    );
    if (!conversation) {
        throw new Error("Conversation not found");
    }
    if (conversation.status !== "active") {
        throw new Error("This conversation is no longer active");
    }
    await run(
        "INSERT INTO messages (conversation_id, sender, content) VALUES (?, 'customer', ?)",
        [Number(conversationId), String(text).trim()],
    );
    return [];
}

// Export functions
module.exports = {
    db,
    run,
    get,
    all,
    createConversation,
    processMessage,
    initializeDatabase,
};
