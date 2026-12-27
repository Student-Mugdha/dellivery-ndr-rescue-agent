
const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

const db = require('./database');
const routes = require('./routes');
const { startReminderWorker } = require('./reminderScheduler');
const { createOutreachWorker } = require('./outreachWorker');
const { safeError } = require('./piiRedaction');

app.use(cors({ origin: process.env.FRONTEND_URL || false }));
app.use(express.json());

app.use('/api', routes);

app.get('/health', (req, res) => {
    res.json({ status: 'OK' });
});

async function startServer() {
    try {
        await db.initializeDatabase();
        startReminderWorker(Number(process.env.REMINDER_WORKER_INTERVAL_MS || 60000));
        createOutreachWorker({
            syncShipment: routes.syncShipment,
            isOptedOut: routes.isCustomerOptedOut,
            createConversation: routes.createConversation,
        }).start();

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });

    } catch (error) {
        console.error('Server startup failed:', safeError(error));
        process.exit(1);
    }
}

startServer();
