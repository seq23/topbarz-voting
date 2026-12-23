// GET /venue: the bar's dashboard page. It holds nothing itself; every number comes from /api/venue and /api/connect.
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";

export const onRequest = methods({ GET: (context) => serveShell(context, "venue") });
