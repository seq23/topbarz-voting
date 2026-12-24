// Where the browser journeys' stand-in mail service listens, and the settings that point the local server at it. Only addresses
// ending @lost.invalid are allowed, so every other journey's mail stays "team only" as before.
export const MAIL_PORT = 8791;
export const MAIL_BINDINGS = [
  "RESEND_API_KEY=local-not-a-key",
  "BOOTH_EMAIL_FROM=booth@example.invalid",
  "BOOTH_EMAIL_ALLOW=@lost.invalid",
  `BOOTH_RESEND_ENDPOINT=http://127.0.0.1:${MAIL_PORT}`,
];
