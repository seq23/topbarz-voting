// GET /select: the static page (public/select.html) with the parts that are on (functions/_lib/parts.js).
import { freshPage, withParts } from "./_lib/parts.js";

export const onRequest = async (context) => withParts(context, await freshPage(context));
