function handleRto(customerResponse) {
    const value = String(customerResponse || "").toLowerCase();
    if (
        /\b(never ordered|did not order|didn't order|nahi mangaya|nahi manga|नहीं मंगाया)\b/i.test(value) ||
        /\b(return|cancel|rto|don't want|do not want|nahi chahiye)\b/i.test(value)
    ) {
        return { action: "confirm", message: "Please confirm before marking RTO." };
    }
    return { action: "none", message: "No RTO action taken." };
}

module.exports = { handleRto };
