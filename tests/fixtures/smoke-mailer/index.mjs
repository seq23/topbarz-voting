// The smoke test's stand-in for Cloudflare Email Service behind the REAL private Worker
// (workers/topbarz-mailer): the Worker runs as it does in production, and only its EMAIL binding is
// replaced by a call to the smoke test's local mail stub, so the Pages service binding (MAILER),
// the Worker's checks and its answer are all exercised over HTTP. Never deployed.
import worker from "../../../workers/topbarz-mailer/src/index.js";

export default {
  fetch(request, env) {
    const EMAIL = {
      async send(message) {
        const res = await fetch(env.SMOKE_MAIL_URL, { method: "POST", body: JSON.stringify(message) });
        if (!res.ok) throw Object.assign(new Error("stub"), { code: "E_INTERNAL_SERVER_ERROR" });
        return { messageId: "smoke" };
      },
    };
    return worker.fetch(request, { EMAIL });
  },
};
