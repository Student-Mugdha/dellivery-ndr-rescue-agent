function correctAddress(addressDetails = {}) {
    const line1 = String(addressDetails.houseNumber || addressDetails.line1 || "").trim();
    const landmark = String(addressDetails.landmark || "").trim();
    const pincode = String(addressDetails.pincode || "").trim();
    return { line1, landmark, pincode };
}

module.exports = { correctAddress };
