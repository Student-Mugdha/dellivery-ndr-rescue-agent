const tms = require("./tmsClient");

async function convertToPrepaid(awb, options = {}) {
    return tms.switchToPrepaid(awb, options);
}

module.exports = { convertToPrepaid };
