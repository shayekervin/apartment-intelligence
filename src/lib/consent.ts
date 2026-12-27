const DEFAULT_CONSENT_COPY =
  "I understand I am interacting with an AI apartment assistant and consent to sharing my search preferences and contact details with this licensed apartment locator so they may contact me regarding apartment matches and tours.";

export function renterConsent(hasTranscript: boolean) {
  return DEFAULT_CONSENT_COPY + (hasTranscript ? " I also agree to share this chat with my locator." : "");
}
