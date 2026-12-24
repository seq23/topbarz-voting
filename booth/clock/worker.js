// The booth's clock. Pages Functions have no schedule of their own, so this small Worker knocks on the app every five minutes and
// holds no data and no logic. A refused or failed call throws, so the run shows as an error in Cloudflare; the app's admin page
// shows the other half ("the clock last ran"), which is what a person sees.
export default {
  async scheduled(controller, env) {
    if (!env.BOOTH_CLOCK_TOKEN || !env.CLOCK_URL) throw new Error("NAMED STOP: BOOTH_CLOCK_TOKEN or CLOCK_URL is not set");
    const res = await fetch(env.CLOCK_URL, { method: "POST", headers: { authorization: `Bearer ${env.BOOTH_CLOCK_TOKEN}` }, redirect: "manual" });
    if (res.status !== 200) throw new Error(`the booth clock call answered ${res.status}`);
  },
};
