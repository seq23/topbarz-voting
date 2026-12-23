// GET /admin: headquarters. The page holds no data; it asks /api/admin/*, which only an hq account can.
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";
export const onRequest = methods({ GET: (context) => serveShell(context, "admin") });
