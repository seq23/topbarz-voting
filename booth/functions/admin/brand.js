// GET /admin/brand: HQ's sponsored-challenge page. Every number comes from /api/brand.
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";

export const onRequest = methods({ GET: (context) => serveShell(context, "admin-brand") });
