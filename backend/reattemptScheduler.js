const { getDeliveryChoices } = require("./conversationAgent");

function scheduleReattempt() {
    return getDeliveryChoices();
}

module.exports = { scheduleReattempt };
