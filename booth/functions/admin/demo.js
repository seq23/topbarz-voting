// GET /admin/demo: the test controls page. Its buttons call /api/demo/*, which refuses unless this is test mode.
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";
export const onRequest = methods({ GET: (context) => serveShell(context, "admin-demo") });
