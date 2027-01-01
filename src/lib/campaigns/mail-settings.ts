// Explicit production gate. Connecting a Resend team cannot start delivery.
export const usesResend = () => process.env.CAMPAIGN_MAIL_PROVIDER === "resend";
export const liveDomain = () =>
  usesResend() ? "mail.settled360.com" : process.env.CAMPAIGN_MAIL_DOMAIN;
export const pilotSale = (id: string) =>
  !usesResend() ||
  (process.env.CAMPAIGN_RELAY_SALES || "")
    .split(",")
    .map((x) => x.trim())
    .includes(id);
