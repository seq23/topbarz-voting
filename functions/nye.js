// /nye is the NYE landing's file (public/nye.html), served at / (functions/index.js): its own address
// goes there.
export const onRequest = () => new Response(null, { status: 302, headers: { location: "/", "cache-control": "no-store" } });
