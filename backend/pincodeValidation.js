const tms = require("./tmsClient");

async function validatePincode(pincode) {
    return tms.checkPincode(pincode);
}

function evaluatePincodeResponse(pincode, response) {
    const postalCode = String(pincode || "").trim();
    if (!/^[1-9]\d{5}$/.test(postalCode)) {
        return {
            status: "invalid_format",
            serviceable: false,
            canUpdateAddress: false,
        };
    }

    if (!response || typeof response !== "object") {
        return {
            status: "unknown",
            serviceable: false,
            canUpdateAddress: false,
        };
    }

    if (response.valid === false) {
        return {
            status: "invalid",
            serviceable: false,
            canUpdateAddress: false,
        };
    }

    if (response.serviceable === true) {
        return {
            status: "serviceable",
            serviceable: true,
            canUpdateAddress: true,
        };
    }

    if (
        response.serviceability === true ||
        response.available === true ||
        response.status === "serviceable"
    ) {
        return {
            status: "serviceable",
            serviceable: true,
            canUpdateAddress: true,
        };
    }

    if (
        response.serviceable === false ||
        response.serviceability === false ||
        response.available === false ||
        response.status === "unserviceable"
    ) {
        return {
            status: "unserviceable",
            serviceable: false,
            canUpdateAddress: false,
        };
    }

    if (
        response.valid === true &&
        (response.serviceable === undefined ||
            response.serviceability === undefined)
    ) {
        return {
            status: "unknown",
            serviceable: false,
            canUpdateAddress: false,
        };
    }

    return {
        status: "unknown",
        serviceable: false,
        canUpdateAddress: false,
    };
}

module.exports = { validatePincode, evaluatePincodeResponse };
