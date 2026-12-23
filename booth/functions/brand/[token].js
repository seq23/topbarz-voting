// GET /brand/<token>: the sponsor's report page. It holds nothing itself; the numbers come from /api/report/<token>.
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";

export const onRequest = methods({ GET: (context) => serveShell(context, "brand-report") });
