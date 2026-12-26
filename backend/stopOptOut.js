const tms = require("./tmsClient");

async function handleStopOptOut(awb, options = {}) {
    await tms.optOut(awb, options);
    return 'Customer has been opted out successfully.';
}

module.exports = { handleStopOptOut };
