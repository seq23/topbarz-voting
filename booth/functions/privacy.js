import { methods } from "./_lib/core/router.js";
import { policyPage } from "./_lib/live/policy_pages.js";

export const onRequest = methods({ get: async ({ env }) => policyPage(env, "privacy") });
