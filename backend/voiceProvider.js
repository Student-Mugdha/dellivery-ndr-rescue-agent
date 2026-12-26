class VoiceProviderInterface {
  async initiateCall() {
    throw new Error("Voice provider initiateCall not implemented");
  }

  async getCallStatus() {
    throw new Error("Voice provider getCallStatus not implemented");
  }
}

class SimulatedVoiceProvider extends VoiceProviderInterface {
  async initiateCall(callRequest) {
    return {
      provider: "simulated",
      call_id: `SIM-${Date.now()}`,
      status: "not_started",
      simulated: true,
      customer: callRequest.customerMasked || "[MASKED]",
    };
  }

  async getCallStatus(callId) {
    return {
      call_id: callId,
      status: "pending_provider_configuration",
      simulated: true,
    };
  }
}

function getVoiceProvider() {
  const enabled = String(process.env.VOICE_CALLS_ENABLED || "false").toLowerCase();
  if (enabled === "true") {
    throw new Error("Voice provider credentials/configuration are not implemented");
  }
  return new SimulatedVoiceProvider();
}

module.exports = {
  VoiceProviderInterface,
  SimulatedVoiceProvider,
  getVoiceProvider,
};
