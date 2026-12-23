// Pure checks for the device routes (no SQL, no env).
export const deviceLabelOk = (label) => label === null || (typeof label === "string" && label.length >= 1 && label.length <= 60);
export const CHECKIN_KINDS = ["heartbeat", "closing"];
export const MAX_DETAILS_BYTES = 4096;
export const APP_VERSION = /^[A-Za-z0-9._-]{1,40}$/;
