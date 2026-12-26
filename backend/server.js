
const express = require('express');
const cors = require('cors');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 5000;

const db = require('./database');
const routes = require('./routes');
const { startReminderWorker } = require('./reminderScheduler');
const { safeError } = require('./piiRedaction');

app.use(cors());
app.use(express.json());

app.use('/api', routes);

app.get('/health', (req, res) => {
    res.json({ status: 'OK' });
});

async function startServer() {
    try {
        await db.initializeDatabase();
        startReminderWorker(Number(process.env.REMINDER_WORKER_INTERVAL_MS || 60000));

        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
        });

    } catch (error) {
        console.error('Server startup failed:', safeError(error));
        process.exit(1);
    }
}

startServer();
