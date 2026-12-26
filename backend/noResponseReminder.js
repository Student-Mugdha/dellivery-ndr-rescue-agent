function sendNoResponseReminder(state = {}) {
    if (state.reminder_sent) {
        return {
            action: "escalate",
            message: "No customer response received. The case has been escalated to operations.",
        };
    }
    return {
        action: "reminder",
        message: "Reminder: please tell us how you would like to reschedule this delivery.",
    };
}

module.exports = { sendNoResponseReminder };
