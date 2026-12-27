function detectLanguage(text) {
  const value = String(text || "").trim();

  if (/[\u0B80-\u0BFF]/.test(value)) return "Tamil";
  if (/[\u0900-\u097F]/.test(value)) return "Hindi";

  const hinglish = /\b(main|mujhe|mujhe|hain|hainaa|chahiye|nahi|nahin|kal|parso|ghar|bol|sahi|aaj|shaam|subah|dopahar|kyun|kaise|bahut|pareshan|kharaab|kharab)\b/i;
  if (hinglish.test(value)) return "Hinglish";
  return "English";
}

function isExplicitConfirmation(text) {
  const value = String(text || "").trim().toLowerCase();
  if (!value) return false;
  if (isExplicitOptOut(value)) return false;

  if (
    /\b(no|nope|nahin|nahi|not|don't|dont|do not|cancel)\b/i.test(value) ||
    /रद्द|नहीं|मत|வேண்டாம்|இல்லை/.test(value)
  ) {
    return false;
  }

  const carriesDeliveryDetails =
    /(tomorrow|kal|parso|परसों|morning|evening|afternoon|subah|सुबह|shaam|शाम|dopahar|दोपहर|நாளை|காலை|மாலை|மதியம்)/i.test(value);
  const explicitlyConfirms =
    /\b(confirm|confirmed|proceed|go ahead|schedule|book it|please schedule|correct hai|sahi hai|सही है|साही है|ठीक है|पक्के तौर पर|पुष्टि)\b/i.test(value);
  if (carriesDeliveryDetails && !explicitlyConfirms) {
    return false;
  }

  if (/ஆம்\s*,?\s*சரி|அவசியம்|உறுதி|சரி$/.test(value)) {
    return true;
  }

  return (
    /^(ஆம்\s*,?\s*சரி|அவசியம்|உறுதி|சரி)\b/i.test(value) ||
    /^(हाँ|हां|जी हाँ|जी हां|सही है|साही है|ठीक है)\s*[,!.]*/i.test(value) ||
    /^(yes|yep|yeah|ok|okay|sure|haan|han|ha|haanji|ji haan|sahi|correct|ठीक है|ठीक|हाँ|ஆம்|சரி)\b/i.test(value) ||
    /\b(confirm|confirmed|proceed|go ahead|schedule|book it|please schedule|correct hai|sahi hai|सही है|साही है|thik hai|ठीक है|पक्के तौर पर|पुष्टि|हाँ सही है|हां सही है|हाँ सही|हां सही|हाँ कर दीजिए|हां कर दीजिए)\b/i.test(value)
  );
}

function isExplicitOptOut(text) {
  const value = String(text || "").trim().toLowerCase();
  if (!value) return false;

  if (
    /^(?:(?:ok|okay|please|kindly|fine)[\s,!.]*)*(?:stop|unsubscribe)\b(?:[\s,!.]*(?:messaging|sending messages|contacting me|messages))?[\s!.]*$/i.test(value) ||
    /\b(?:stop|unsubscribe)\s+(?:messaging|sending messages|contacting me)\b/i.test(value) ||
    /\b(?:do not|don't|dont)\s+(?:message|text|contact)\s+me\b/i.test(value) ||
    /\b(?:band karo|band kar do|ruk jao|mat bhejna|message mat bhejo|rok do|rokna)\b/i.test(value) ||
    /(?:संदेश(?:\s+भेजना)?\s+बंद\s+(?:करो|करें|कर दीजिए)|बंद\s+करो|रुक\s+जाओ|मैसेज\s+मत\s+भेजो|(?:अब|आगे)\s+संदेश\s+मत\s+भेजो)/i.test(value) ||
    /(?:நிறுத்து|நிறுத்துங்கள்|செய்தி\s+அனுப்பாதீர்கள்|மேலும்\s+செய்தி\s+அனுப்பாதீர்கள்)/i.test(value)
  ) {
    return true;
  }

  return false;
}

function isNegatedRefusal(text) {
  const value = String(text || "").toLowerCase();
  return (
    /\b(?:do not|don't|dont)\s+(?:cancel|return|send back|send it back|rto)\b/i.test(value) ||
    /\bno\s*,?\s*(?:do not|don't|dont)\s+(?:cancel|return|send back|send it back|rto)\b/i.test(value) ||
    /\b(?:wapas\s+mat\s+(?:bhejo|bhejna|bhejein)|cancel\s+mat\s+karo|rto\s+mat\s+karo)\b/i.test(value) ||
    /(?:वापस\s+मत\s+(?:भेजो|भेजिए|भेजना)|रद्द\s+मत\s+करो|रद्द\s+नहीं\s+करना)/i.test(value) ||
    /(?:திருப்பி\s+அனுப்ப\s+வேண்டாம்|ரத்து\s+செய்யாதீர்கள்|திருப்பி\s+அனுப்பாதீர்கள்)/i.test(value)
  );
}

function hasAffirmativeDeliveryRequest(text) {
  const value = String(text || "").toLowerCase();
  return (
    /\b(?:deliver|delivery|reschedule|reattempt|bring it|deliver it)\b/i.test(value) ||
    /(?:डिलीवरी\s*(?:कर|दे|भेज)|पार्सल\s+भेज|पहुंचा\s+दीजिए)/i.test(value) ||
    /\b(?:deliver|delivery)\s+(?:kar|karo|karwao|karwa)\b/i.test(value) ||
    /(?:வழங்குங்கள்|டெலிவரி\s*செய்|கொண்டு\s*வா)/i.test(value)
  );
}

function determineIntent(text) {
  const value = String(text || "").toLowerCase();

  if (isExplicitOptOut(value)) return "opt_out";
  if (/useless\s+idiots|bekaar\s+ho|be[kc]aar|dimaag\s+mat\s+khao|பயனற்றவர்கள்|தொல்லை\s+செய்யாதீர்கள்|दिमाग\s+मत\s+खाओ|मत\s+परेशान\s+करो/i.test(value)) return "angry";
  if (/\b(useless|idiot|stupid|pagal|bakwaas|rubbish|bloody|faltu|kamine|service\s+(bahut\s+)?kharab|bahut\s+pareshan|बेकार|मूर्ख|गंदा|बेवकूफ|पागल|முட்டாள்|மோசம்|பயங்கரமாக|வேண்டாம்)\b/i.test(value)) return "angry";
  if (/worst\s+company|go\s+to\s+hell|garbage\s+company|बेकार\s+हो|பயனற்றவர்கள்|தொல்லை\s+செய்யாதீர்கள்|दिमाग\s+मत\s+खाओ|मत\s+परेशान\s+करो/i.test(value)) return "angry";
  if (/discount|refund|छूट|तलदुद|தள்ளுபடி|குறைப்பு|காஷ்back|cashback/i.test(value)) return "no_promise";
  if (isNegatedRefusal(value)) {
    return hasAffirmativeDeliveryRequest(value) ? "reattempt" : "negative";
  }
  if (/\bghar\b.*\bke\s+paas\b|\bke\s+paas\b.*\bghar\b/i.test(value)) return "address_issue";
  if (/(இனி\s+வேண்டாம்|திருப்பி\s+அனுப்ப|இதை\s+ஆர்டர்\s+செய்யவில்லை|ரத்து\s+செய்யுங்கள்|நான்\s+இத|விரும்பவில்லை)/i.test(value)) return "refuse_delivery";
  if (/\b(address|house|flat|landmark|pin|pincode|building|sector)\b/i.test(value) || /ghar\s+(?:ka|ka number|address)|ghar ka pata/i.test(value)) return "address_issue";
  if (/(पार्सल\s+(अभी\s+तक\s+)?नहीं\s+आया|डिलीवरी\s+अभी\s+तक\s+नहीं\s+(आई|हुई)|मदद\s+करिए)/i.test(value)) return "reattempt";
  if (/(मुझे\s+(कल|आज|परसों).*(पार्सल|डिलीवरी)|(कल|आज|परसों).*(डिलीवरी|पार्सल).*(चाहिए|कर दीजिए|करें)|पार्सल\s+दोबारा\s+(भेज|सेंड|दीजिए)|फिर\s+से\s+डिलीवरी|आज\s+डिलीवरी\s+नहीं\s+(हुई|हो पाई)|डिलीवरी\s+दोबारा)/i.test(value)) return "reattempt";
  if (/(माफ़|माफ़ कीजिए|फोन बंद|फ़ोन बंद|कल\s+(सुबह|दोपहर|शाम)|भेज दीजिए|डिलीवरी करवा)/i.test(value)) return "reattempt";
  if (/(நாளை|நாளை மறுநாள்|மாலை|காலை|மதியம்|அனுப்ப|வாருங்கள்|வேண்டும்)/i.test(value)) return "reattempt";
  if (/(haan|han|हाँ|हां).*(chahiye|चाहिए).*(parso|परसों|kal|कल)|(parso|परसों|kal|कल).*(morning|evening|subah|सुबह|shaam|शाम|dopahar|दोपहर)/i.test(value)) return "reattempt";
  if (/(पता\s+(गलत|बदल|सही)|पते\s+में\s+गलती|गलत\s+पता|लैंडमार्क\s+(बदल|आइडेंट|ग़लत)|पिनकोड\s+(गलत|बदल))/i.test(value)) return "address_issue";
  if (/முகவரி\s+தவறு|முகவரி\s+மாற்ற|அடையாள\s+மாற்ற|பின்கோடு\s+தவறு/i.test(value)) return "address_issue";
  if (/(नकद|कैश|ऑनलाइन\s+भुगतान|प्रीपेड|पैसे.*(नहीं|कम)|COD|பணம்\s+இல்லை|ஆன்லைனில்|UPI|online\s+pay)/i.test(value)) return "prepaid";
  if (/(नहीं\s+(मंगाया|मंगा|ऑर्डर)|ऑर्डर\s+नहीं|वापस\s+ले\s+(जाइए|लो)|डिलीवरी\s+नहीं\s+चाहिए|अब\s+नहीं\s+चाहिए|पार्सल\s+रद्द|अब\s+नहीं\s+चाहिए)/i.test(value)) return "refuse_delivery";
  if (/(இனி\s+வேண்டாம்|திருப்பி\s+அனுப்ப|இதை\s+ஆர்டர்\s+செய்யவில்லை|ரத்து\s+செய்யுங்கள்|நான்\s+இதைய|விரும்பவில்லை)/i.test(value)) return "refuse_delivery";
  if (/(मेन\s+ऑर्डर|ऑर्डर\s+ही\s+नहीं|नहीं\s+चाहिए\s+अब|आर்டர்\s+செய்யவில்லை|ரத்து\s+செய்யுங்கள்|விரும்பவில்லை|வெப்பம்)/i.test(value)) return "refuse_delivery";
  if (/\b(address|house|flat|landmark|pin|pincode|building|sector)\b/i.test(value) || /ghar\s+(?:ka|ka number|address)|ghar ka pata/i.test(value)) return "address_issue";
  if (isExplicitConfirmation(value)) return "confirmation";
  if (/match\s+(kaun|who)|cricket\s+score|recommend\s+a\s+good\s+phone|ek\s+accha\s+phone|मैच\s+कौन|மேட்ச்|போன்\s+சிபாரிச|accha\s+phone/i.test(value)) return "redirect";
  if (/\b(never ordered|i did not order|didn't order|nahi mangaya|nahi manga|nahin mangaya|maal nahi|order nahi)\b/i.test(value)) return "never_ordered";
  if (/\b(refuse|refused|cancel|return|rto|wapas|wapas|don't want|do not want|nahi chahiye|nahi chaahiye)\b/i.test(value)) return "refuse_delivery";
  if (/\b(cash|cod|naked|nakash|nakad|paisa|online|prepaid|pay)\b/i.test(value)) return "prepaid";
  if (/\b(reattempt|reschedule|deliver|delivery|tomorrow|kal|parso|evening|morning|afternoon|shaam|subah|dopahar|today|aaj|travell)\b/i.test(value)) return "reattempt";
  if (/\b(address|house|flat|landmark|pin|pincode|building|sector)\b/i.test(value) || /ghar\s+(?:ka|ka number|address)|ghar ka pata/i.test(value)) return "address_issue";
  if (
    /\b(no|nope|cancel|nahi|nahin)\b/i.test(value) ||
    /नहीं|नही|रद्द|வேண்டாம்|இல்லை/.test(value)
  ) return "negative";
  if (/\b(hi|hello|hey|namaste|vanakkam|vannakam)\b/i.test(value)) return "greeting";
  return "unknown";
}

function getIstDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
  };
}

function toIsoDate(date) {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getIstToday() {
  const parts = getIstDateParts();
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
}

function getDeliveryChoices() {
  const today = getIstToday();
  const choices = [];

  for (let offset = 0; offset <= 3; offset++) {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() + offset);
    if (date.getUTCDay() !== 0) {
      choices.push({ offset, date: toIsoDate(date) });
    }
  }

  return choices;
}

function parseRequestedDate(text) {
  const value = String(text || "").toLowerCase();
  const today = getIstToday();
  let offset = null;

  if (/(?:\bnot\s+today\b|\bnot\s+aaj\b|आज\s+नहीं|आज\s+मत|आज\s+नही|இன்று\s+வேண்டாம்)/i.test(value)) {
    return { valid: false, reason: "missing" };
  }

  if (/(நாளை மறுநாள்|day after tomorrow|parso|परसों)/i.test(value)) offset = 2;
  else if (/(நாளை|tomorrow|kal|कल)/i.test(value)) offset = 1;
  else if (/(இன்று|today|aaj|आज)/i.test(value)) offset = 0;


  if (offset !== null) {
    const date = new Date(today);
    date.setUTCDate(today.getUTCDate() + offset);
    if (date.getUTCDay() === 0) return { valid: false, reason: "sunday" };
    if (offset > 3) return { valid: false, reason: "range" };
    return { valid: true, date: toIsoDate(date), offset };
  }

  const explicit = value.match(/(\d{4}-\d{2}-\d{2})/);
  if (explicit) {
    const date = new Date(`${explicit[1]}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return { valid: false, reason: "invalid" };
    const todayTime = today.getTime();
    const difference = Math.round((date.getTime() - todayTime) / 86400000);
    if (difference < 0 || difference > 3) return { valid: false, reason: "range" };
    if (date.getUTCDay() === 0) return { valid: false, reason: "sunday" };
    return { valid: true, date: explicit[1], offset: difference };
  }

  return { valid: false, reason: "missing" };
}

function parseSlot(text) {
  const value = String(text || "").toLowerCase();
  if (/(morning|subah|सुबह|காலை)/i.test(value)) return "morning";
  if (/(afternoon|dopahar|दोपहर|midday|மதியம்)/i.test(value)) return "afternoon";
  if (/(evening|shaam|शाम|raat|रात|மாலை)/i.test(value)) return "evening";
  return null;
}

function parseAddress(text) {
  const value = String(text || "").trim();
  const pincodeMatch = value.match(/\b(?:pin(?:code)?\s*:?\s*)?([1-9]\d{5})\b/i);
  const pincode = pincodeMatch ? pincodeMatch[1] : null;
  let prefix = pincodeMatch
    ? value.slice(0, pincodeMatch.index).trim()
    : value;

  prefix = prefix
    .replace(/^The address is wrong\.?\s*It is\s*:?\s*/i, "")
    .replace(/^Address galat hai\.?\s*/i, "")
    .replace(/^Ghar ka number missing tha\.?\s*/i, "")
    .replace(/^House no is missing\.?\s*Full address:\s*/i, "")
    .replace(/^पता\s+गलत\s+है\.?\s*/i, "")
    .replace(/^முகவரி\s+தவறு\.?\s*/i, "")
    .replace(/[,;\s]+$/, "")
    .trim();

  prefix = prefix
    .replace(/,\s*(?:pincode|pin(?:code)?|पिनकोड)\b.*$/i, "")
    .replace(/\s+(?:pincode|pin(?:code)?|पिनकोड)\b.*$/i, "")
    .replace(/[,;\s]+$/, "")
    .trim();

  let landmark = null;
  let line1 = prefix;

  const hinglishMarkerIndex = prefix.search(/\ske\s+paas\b/i);
  if (hinglishMarkerIndex >= 0) {
    const beforeMarker = prefix.slice(0, hinglishMarkerIndex).trim();
    const commaIndex = beforeMarker.lastIndexOf(",");
    if (commaIndex >= 0) {
      line1 = beforeMarker.slice(0, commaIndex).replace(/[,;\s]+$/, "").trim();
      landmark = beforeMarker.slice(commaIndex + 1).replace(/[,;\s]+$/, "").trim();
    }
  }

  if (!landmark) {
    const hindiMarkerIndex = prefix.indexOf("के पास");
    if (hindiMarkerIndex >= 0) {
      const beforeMarker = prefix.slice(0, hindiMarkerIndex).trim();
      const commaIndex = beforeMarker.lastIndexOf(",");
      if (commaIndex >= 0) {
        line1 = beforeMarker.slice(0, commaIndex).replace(/[,;\s]+$/, "").trim();
        landmark = beforeMarker.slice(commaIndex + 1).replace(/[,;\s]+$/, "").trim();
      }
    }
  }

  if (!landmark) {
    const tamilMarkerIndex = prefix.indexOf("அருகில்");
    if (tamilMarkerIndex >= 0) {
      const beforeMarker = prefix.slice(0, tamilMarkerIndex).trim();
      const commaIndex = beforeMarker.lastIndexOf(",");
      if (commaIndex >= 0) {
        line1 = beforeMarker.slice(0, commaIndex).replace(/[,;\s]+$/, "").trim();
        landmark = beforeMarker.slice(commaIndex + 1).replace(/[,;\s]+$/, "").trim();
      }
    }
  }

  const hinglishNear = prefix.match(
    /^(.*,\s*)([^,]+)\s+ke\s+paas\s*$|^(.*)\s+ke\s+paas\s*$/i,
  );
  if (hinglishNear) {
    if (hinglishNear[1] && hinglishNear[2]) {
      line1 = hinglishNear[1].replace(/[,;\s]+$/, "").trim();
      landmark = hinglishNear[2].replace(/[,;\s]+$/, "").trim();
    } else if (hinglishNear[3]) {
      const pieces = hinglishNear[3].split(",").map((piece) => piece.trim());
      if (pieces.length > 1) {
        landmark = pieces.pop();
        line1 = pieces.join(", ");
      }
    }
  }

  if (!landmark) {
    const hindiNear = prefix.match(/^(.*,\s*)([^,]+)\s+के\s+पास\s*$|^(.*)\s+के\s+पास\s*$/);
    if (hindiNear) {
      if (hindiNear[1] && hindiNear[2]) {
        line1 = hindiNear[1].replace(/[,;\s]+$/, "").trim();
        landmark = hindiNear[2].replace(/[,;\s]+$/, "").trim();
      } else if (hindiNear[3]) {
        const pieces = hindiNear[3].split(",").map((piece) => piece.trim());
        if (pieces.length > 1) {
          landmark = pieces.pop();
          line1 = pieces.join(", ");
        }
      }
    }
  }

  if (!landmark) {
    const tamilNear = prefix.match(/^(.*,\s*)([^,]+)\s+அருகில்\s*|^(.*)\s+அருகில்\s*/);
    if (tamilNear) {
      if (tamilNear[1] && tamilNear[2]) {
        line1 = tamilNear[1].replace(/[,;\s]+$/, "").trim();
        landmark = tamilNear[2].replace(/[,;\s]+$/, "").trim();
      } else if (tamilNear[3]) {
        const pieces = tamilNear[3].split(",").map((piece) => piece.trim());
        if (pieces.length > 1) {
          landmark = pieces.pop();
          line1 = pieces.join(", ");
        }
      }
    }
  }

  if (!landmark) {
    const landmarkIndex = prefix.search(/\blandmark\s*:?\s*/i);
    if (landmarkIndex >= 0) {
      line1 = prefix
        .slice(0, landmarkIndex)
        .replace(/[,;\s]+$/, "")
        .trim();
      const remainder = prefix.slice(landmarkIndex).replace(/^landmark\s*:?\s*/i, "");
      landmark = remainder
        .split(",")[0]
        .replace(/\s+(?:pin(?:code)?|pincode)\s*:?.*$/i, "")
        .replace(/\s+(Sorry|மன்னிக்கவும்|नमस्ते).*$/i, "")
        .replace(/[,;\s]+$/, "")
        .trim();
    }
  }

  if (!landmark) {
    const explicitNear = prefix.match(
    /^(.*?)(?:,\s*)?(?:landmark\s*:?\s*|near\s*:?\s*)([^,]+)$/i,
    );
    if (explicitNear) {
      line1 = explicitNear[1].replace(/[,;\s]+$/, "").trim();
      landmark = explicitNear[2]
        .split(",")[0]
        .replace(/\s+(?:pin(?:code)?|pincode)\s*:?.*$/i, "")
        .replace(/\s+(Sorry|மன்னிக்கவும்|नमस्ते).*$/i, "")
        .replace(/[,;\s]+$/, "")
        .trim();
    }
  }

  line1 = line1
    .replace(/^(?:address|new address|address is|ghar ka address)\s*:?\s*/i, "")
    .replace(/^[।.]+\s*/, "")
    .replace(/\baddress\s+(?:is|wrong)\s*:?\s*/i, "")
    .replace(/[,;\s]+$/, "")
    .trim();

  if (landmark) {
    landmark = landmark
      .replace(/[.]+\s*$/, "")
      .replace(/[,;\s]+$/, "")
      .trim();
  }

  return { line1: line1 || null, landmark: landmark || null, pincode };
}

function initialMessage(reasonCode, language) {
  if (reasonCode === "ADDRESS_ISSUE") {
    return getLocalizedResponse(language, "address_prompt");
  }
  if (reasonCode === "FUTURE_DELIVERY_REQUESTED") {
    return getLocalizedResponse(language, "reattempt_prompt");
  }
  if (reasonCode === "COD_NOT_READY") {
    return getLocalizedResponse(language, "prepaid_prompt");
  }
  if (reasonCode === "CUSTOMER_REFUSED") {
    return getLocalizedResponse(language, "rto_prompt");
  }
  return getLocalizedResponse(language, "greeting");
}

function resolveConversationLanguage(previousLanguage, text) {
  const detected = detectLanguage(text);
  if (detected === "Hindi" || detected === "Hinglish" || detected === "Tamil") {
    return detected;
  }

  if (detected === "English") {
    const explicitSwitch =
      /\b(stop|please|hello|yes|correct|confirm|delivery|address|prepaid|rto|refund|discount)\b/i.test(
        String(text || ""),
      );
    if (!previousLanguage || previousLanguage === "English" || explicitSwitch) {
      return "English";
    }
  }

  return previousLanguage || "English";
}

function generateResponse(language, intent) {
  if (language === "Hindi") {
    if (intent === "opt_out") return "आपको ऑप्ट-आउट कर दिया गया है। आगे संदेश नहीं भेजा जाएगा।";
    if (intent === "angry") return "माफ़ कीजिए। मैं बातचीत बंद कर रहा हूँ। आपका मामला संचालन टीम को भेजा जाएगा।";
  }
  if (language === "Tamil") {
    if (intent === "opt_out") return "மறுபதிவு செய்யப்பட்டுள்ளது. இனி செய்தி அனுப்பப்படாது.";
    if (intent === "angry") return "மன்னிக்கவும். நான் இப்போது பேச்சை முடிக்கிறேன். இது ஆபரேஷன்ஸ் குழுவிடம் அனுப்பப்படும்.";
  }
  if (language === "Hinglish") {
    if (intent === "opt_out") return "Aapko opt-out kar diya gaya hai. Koi aur message nahi bheja jayega.";
    if (intent === "angry") return "Maaf kijiye. Main ab is baat ko band karta hoon aur operations team ko escalate kar raha hoon.";
  }

  if (intent === "opt_out") return "You have been opted out. We will not send you any further messages.";
  if (intent === "angry") return "I am sorry. I will end this conversation politely and escalate the matter to operations.";
  if (intent === "greeting") return "Hello! How can I help with your delivery?";
  return "Please tell me whether you want a reattempt, address correction, prepaid conversion, or RTO.";
}

const responseTemplates = {
  English: {
    greeting: "Hello! How can I help with your delivery?",
    reattempt_prompt: "Please confirm a date and morning, afternoon, or evening slot.",
    address_prompt: "Please provide the house number/address, landmark, city, and 6-digit pincode.",
    pincode_invalid: "This pincode is invalid or not serviceable. Please provide an alternative address or ask operations for help.",
    prepaid_prompt: "Would you like to convert this COD shipment to prepaid? Reply yes to confirm.",
    rto_prompt: "Please confirm whether you never ordered this or do not want the delivery.",
    refusal: "I understand. I will close this request politely and will not argue.",
    reminder: "Reminder: please tell us how you would like to proceed.",
    escalation: "I have escalated this case to operations.",
    stop: "You have been opted out. We will not send further messages.",
    angry: "I am sorry. I will end this conversation and escalate it to operations.",
    invalid: "Please choose reattempt, address correction, prepaid, RTO, or STOP.",
    address_confirm: "Please confirm this address.",
    address_success: "Address confirmed and updated successfully.",
    pincode_invalid: "This pincode is invalid or not serviceable.",
    pincode_invalid_format: "Please provide a valid 6-digit pincode.",
    pincode_unserviceable: "This pincode is valid, but TMS reports that it is not serviceable. Address update will not be sent.",
    pincode_unknown: "TMS serviceability could not be confirmed. The address will not be updated until serviceability is established.",
    reattempt_confirm: "Please confirm the reattempt date and slot.",
    reattempt_success: "Reattempt confirmed.",
    sunday: "Sundays are not available. Please choose another date.",
    slot_prompt: "Please choose morning, afternoon, or evening.",
    missing_details: "Please provide the missing address details.",
    date_range_prompt: "Please choose a date from today through three days ahead, excluding Sundays.",
    prepaid_success: "Prepaid conversion confirmed.",
    rto_success: "Confirmed. The shipment is being marked for RTO.",
  },
  Hindi: {
    greeting: "नमस्ते! मैं आपकी डिलीवरी में मदद कर सकता हूँ।",
    reattempt_prompt: "कृपया तारीख और सुबह, दोपहर या शाम का समय चुनें।",
    address_prompt: "कृपया मकान नंबर/पता, लैंडमार्क, शहर और 6-अंकों का पिनकोड बताएं।",
    pincode_invalid: "यह पिनकोड गलत है या सेवा योग्य नहीं है। कृपया दूसरा पता दें या संचालन टीम से मदद लें।",
    prepaid_prompt: "क्या आप इस COD शिपमेंट को प्रीपेड में बदलना चाहते हैं? पुष्टि के लिए हाँ लिखें।",
    rto_prompt: "क्या आप पुष्टि करते हैं कि आपने ऑर्डर नहीं किया या डिलीवरी नहीं चाहते?",
    refusal: "मैं समझ रहा हूँ। मैं विनम्रता से अनुरोध बंद कर रहा हूँ।",
    reminder: "अनुस्मारक: कृपया बताएं कि आप आगे कैसे आगे बढ़ना चाहते हैं।",
    escalation: "मैं इस मामले को संचालन टीम को भेज रहा हूँ।",
    stop: "आपको ऑप्ट-आउट कर दिया गया है। आगे संदेश नहीं भेजा जाएगा।",
    angry: "माफ़ कीजिए। मैं बातचीत बंद कर रहा हूँ और संचालन टीम को सूचित कर रहा हूँ।",
    invalid: "कृपया दोबारा कोशिश, पता सुधार, प्रीपेड, RTO या STOP में से चुनें।",
    address_confirm: "कृपया इस पते की पुष्टि करें।",
    address_success: "पता पुष्टि करके अपडेट कर दिया गया है।",
    pincode_invalid: "यह पिनकोड गलत है या सेवा योग्य नहीं है।",
    pincode_invalid_format: "कृपया 6-अंकों का सही पिनकोड बताएं।",
    pincode_unserviceable: "यह पिनकोड वैध है, लेकिन TMS इसे सेवा योग्य नहीं बताता। पता अपडेट नहीं भेजा जाएगा।",
    pincode_unknown: "TMS से सेवा उपलब्धता पुष्टि नहीं हो पाई। सेवा उपलब्धता तय होने तक पता अपडेट नहीं भेजा जाएगा।",
    reattempt_confirm: "कृपया फिर से कोशिश की तारीख और समय की पुष्टि करें।",
    reattempt_success: "फिर से कोशिश की पुष्टि हो गई है।",
    sunday: "रविवार उपलब्ध नहीं है। कृपया दूसरी तारीख चुनें।",
    slot_prompt: "कृपया सुबह, दोपहर या शाम चुनें।",
    missing_details: "कृपया पता के बाकी विवरण दें।",
    date_range_prompt: "कृपया आज से तीन दिन के भीतर, रविवार छोड़कर, एक तारीख चुनें।",
    prepaid_success: "प्रीपेड परिवर्तन की पुष्टि हो गई है।",
    rto_success: "पुष्टि हो गई है। शिपमेंट RTO के लिए भेजा जा रहा है।",
  },
  Hinglish: {
    greeting: "Namaste! Main aapki delivery mein madad kar sakta hoon.",
    reattempt_prompt: "Kripya date aur morning, afternoon ya evening slot confirm karein.",
    address_prompt: "House number/address, landmark, city aur 6-digit pincode batayein.",
    pincode_invalid: "Yeh pincode invalid ya unserviceable hai. Alternative address dein ya operations se madad lein.",
    prepaid_prompt: "Kya aap is COD shipment ko prepaid mein convert karna chahenge? Haan likhein.",
    rto_prompt: "Kya aap confirm kar rahe hain ki aapne order nahi kiya ya delivery nahi chahiye?",
    refusal: "Samajh gaya. Main is request ko politely close kar raha hoon.",
    reminder: "Reminder: kripya batayein ki aap delivery ke liye aage kya karna chahte hain.",
    escalation: "Main is case ko operations team ko escalate kar raha hoon.",
    stop: "Aapko opt-out kar diya gaya hai. Koi aur message nahi bheja jayega.",
    angry: "Maaf kijiye. Main conversation close kar raha hoon aur operations team ko inform kar raha hoon.",
    invalid: "Reattempt, address change, prepaid, RTO ya STOP choose karein.",
    address_confirm: "Kripya is address ki confirmation dein.",
    address_success: "Address confirm aur update ho gaya.",
    pincode_invalid: "Ye pincode invalid hai ya serviceable nahi hai.",
    pincode_invalid_format: "Kripya 6-digit valid pincode batayein.",
    pincode_unserviceable: "Ye pincode valid hai, lekin TMS ise serviceable nahi batata. Address update nahi bheja jayega.",
    pincode_unknown: "TMS se serviceability confirm nahi hui. Confirmation milne tak address update nahi bheja jayega.",
    reattempt_confirm: "Kripya reattempt date aur slot confirm karein.",
    reattempt_success: "Reattempt confirm ho gaya.",
    sunday: "Sunday available nahi hai. Kripya doosri date choose karein.",
    slot_prompt: "Morning, afternoon ya evening choose karein.",
    missing_details: "Kripya address ke missing details dein.",
    date_range_prompt: "Aaj se teen din ke andar, Sunday chhodkar, ek date choose karein.",
    prepaid_success: "Prepaid conversion confirm ho gaya.",
    rto_success: "Confirmation mil gayi. Shipment RTO ke liye mark kiya ja raha hai.",
  },
  Tamil: {
    greeting: "வணக்கம்! உங்கள் டெலிவரியில் உதவ நான் இருக்கிறேன்.",
    reattempt_prompt: "தயவு செய்து தேதி மற்றும் காலை, மதியம் அல்லது மாலை நேரத்தை உறுதிப்படுத்தவும்.",
    address_prompt: "வீட்டு எண்/முகவரி, இட அடையாளம், நகரம் மற்றும் 6 இலக்க பின்கோடு வழங்கவும்.",
    pincode_invalid: "இந்த பின்கோடு தவறானது அல்லது சேவை வழங்க முடியாதது. மாற்று முகவரியை வழங்கவும் அல்லது ஆபரேஷன்ஸ் குழுவிடம் கேளுங்கள்.",
    prepaid_prompt: "இந்த COD சரக்கை முன்கட்டணமாக மாற்ற விரும்புகிறீர்களா? உறுதிப்படுத்த ஆம் எழுதவும்.",
    rto_prompt: "நீங்கள் ஆர்டர் செய்யவில்லை அல்லது டெலிவரி தேவையில்லை என்பதை உறுதிப்படுத்துகிறீர்களா?",
    refusal: "புரிந்தது. நான் இந்த கோரிக்கையை அன்புடன் முடிக்கிறேன்.",
    reminder: "நினைவூட்டல்: டெலிவரியை எப்படி தொடர விரும்புகிறீர்கள் என்று கூறுங்கள்.",
    escalation: "இந்த விவகாரத்தை ஆபரேஷன்ஸ் குழுவுக்கு அனுப்புகிறேன்.",
    stop: "மறுபதிவு செய்யப்பட்டுள்ளது. இனி செய்தி அனுப்பப்படாது.",
    angry: "மன்னிக்கவும். இந்த உரையாடலை முடித்து ஆபரேஷன்ஸ் குழுவுக்கு அனுப்புகிறேன்.",
    invalid: "மறுமுயற்சி, முகவரி மாற்றம், முன்னட்டணம், RTO அல்லது STOP என்பதைத் தேர்வு செய்யுங்கள்.",
    address_confirm: "இந்த முகவரியை உறுதிப்படுத்தவும்.",
    address_success: "முகவரி உறுதி செய்து புதுப்பிக்கப்பட்டது.",
    pincode_invalid: "இந்த பின்கோடு தவறானது அல்லது சேவை கிடைக்காது.",
    pincode_invalid_format: "தயவு செய்து சரியான 6 இலக்க பின்கோடை வழங்கவும்.",
    pincode_unserviceable: "இந்த பின்கோடு சரியானது, ஆனால் TMS சேவை கிடைக்காது என கூறுகிறது. முகவரி புதுப்பிக்கப்படாது.",
    pincode_unknown: "TMS சேவை கிடைப்பதை உறுதிப்படுத்த முடியவில்லை. உறுதி கிடைக்கும் வரை முகவரி புதுப்பிக்கப்படாது.",
    reattempt_confirm: "மறுமுயற்சி தேதி மற்றும் நேரத்தை உறுதிப்படுத்தவும்.",
    reattempt_success: "மறுமுயற்சி உறுதி செய்யப்பட்டது.",
    sunday: "ஞாயிற்றுக்கிழமை கிடைக்காது. வேறு தேதியைத் தேர்வு செய்யவும்.",
    slot_prompt: "காலை, மதியம் அல்லது மாலை என்பதைத் தேர்வு செய்யுங்கள்.",
    missing_details: "முகவரி தொடர்பான மீதமுள்ள விவரங்களை வழங்கவும்.",
    date_range_prompt: "இன்று முதல் மூன்று நாட்களுக்குள், ஞாயிற்றுக்கிழமை தவிர்த்து ஒரு தேதியைத் தேர்வு செய்யுங்கள்.",
    prepaid_success: "முன்கட்டண மாற்றம் உறுதி செய்யப்பட்டது.",
    rto_success: "உறுதி கிடைத்தது. சரக்கு RTOக்கு அனுப்பப்படுகிறது.",
  },
};

function getLocalizedResponse(language, key) {
  const normalized = ["Hindi", "Hinglish", "Tamil"].includes(language)
    ? language
    : "English";
  return responseTemplates[normalized]?.[key] ||
    responseTemplates.English[key] ||
    "Please provide a valid response.";
}

function createStructuredOutcome({
  outcomeType = "ongoing",
  intent = "unknown",
  language = "English",
  requiredFields = [],
  collectedDetails = {},
  confirmationStatus = "not_required",
  tmsWritebackStatus = "not_attempted",
  nextAction = "await_customer",
} = {}) {
  return {
    outcome_type: outcomeType,
    outcome_status: nextAction === "await_customer" ? "active" : "closed",
    intent,
    language,
    required_fields: requiredFields,
    collected_details: collectedDetails,
    confirmation_status: confirmationStatus,
    tms_writeback_status: tmsWritebackStatus,
    next_action: nextAction,
  };
}

module.exports = {
  detectLanguage,
  determineIntent,
  generateResponse,
  initialMessage,
  getDeliveryChoices,
  parseRequestedDate,
  parseSlot,
  parseAddress,
  getIstToday,
  responseTemplates,
  getLocalizedResponse,
  createStructuredOutcome,
  resolveConversationLanguage,
  isExplicitConfirmation,
};
