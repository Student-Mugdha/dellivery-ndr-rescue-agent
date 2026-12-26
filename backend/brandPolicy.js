const fs = require("fs");
const path = require("path");

const policyPath = path.join(__dirname, "config", "brands.json");

function loadPolicies() {
  try {
    const policies = JSON.parse(fs.readFileSync(policyPath, "utf8"));
    return policies;
  } catch {
    return {
      default: {
        tone: "polite",
        supported_languages: ["English", "Hindi", "Hinglish", "Tamil"],
        allowed_actions: ["reattempt", "address_update", "prepaid", "rto", "opt_out"],
        restricted_actions: [],
        escalation_rules: ["abuse", "complex_address", "unresolved_no_response"],
        reminder: { enabled: true, delay_minutes: 120, max_reminders: 1 },
        messaging_preferences: {
          require_confirmation: true,
          offer_discount: false,
          promise_refund: false,
        },
      },
      brands: {},
    };
  }
}

function getBrandPolicy(brandName) {
  const policies = loadPolicies();
  const normalized = String(brandName || "").trim().toLowerCase().replace(/\s+/g, "_");
  return policies.brands?.[normalized] || policies.brands?.[brandName] || policies.default;
}

function isActionAllowed(brandName, action) {
  const policy = getBrandPolicy(brandName);
  if (policy.restricted_actions?.includes(action)) return false;
  return policy.allowed_actions?.includes(action) !== false;
}

module.exports = {
  loadPolicies,
  getBrandPolicy,
  isActionAllowed,
};
