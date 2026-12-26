function maskPhone(value) {
  const phone = String(value || "").replace(/\D/g, "");
  if (phone.length < 4) return "[PHONE]";
  return `${phone.slice(0, 2)}****${phone.slice(-2)}`;
}

function maskEmail(value) {
  const email = String(value || "").trim();
  const parts = email.split("@");
  if (parts.length !== 2) return "[EMAIL]";
  const name = parts[0];
  return `${name.slice(0, 1)}***@${parts[1]}`;
}

function maskAddress(value) {
  const address = String(value || "").trim();
  if (!address) return "[ADDRESS]";
  return address.length <= 8
    ? "[ADDRESS]"
    : `${address.slice(0, 8)}... [ADDRESS]`;
}

function redactSensitiveText(value) {
  let text = String(value || "");
  text = text.replace(/(Bearer\s+)[A-Za-z0-9._~-]+/gi, "$1[REDACTED]");
  text = text.replace(/(Authorization["']?\s*[:=]\s*["']?)[^,\s}]+/gi, "$1[REDACTED]");
  text = text.replace(/(\bTMS_API_KEY\b\s*[=:]\s*)[^\s,;]+/gi, "$1[REDACTED]");
  text = text.replace(/([6-9]\d{9})/g, (match) => maskPhone(match));
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, (match) => maskEmail(match));
  return text;
}

function safeError(error) {
  if (!error) return "Unknown error";
  return redactSensitiveText(error.message || String(error));
}

module.exports = {
  maskPhone,
  maskEmail,
  maskAddress,
  redactSensitiveText,
  safeError,
};
