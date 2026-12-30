// /nye-terms: the NYE guest recording terms (public/nye-terms.html), the text a NYE sign-up agrees to
// (NYE_TERMS_VERSION, functions/_lib/party.js). Always served: what a guest agreed to stays readable.
import { freshPage, withParts } from "./_lib/parts.js";

export const onRequest = async (context) => withParts(context, await freshPage(context));
