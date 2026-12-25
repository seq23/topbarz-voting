const R = Date, off = R.parse(process.env.FAKE_NOW) - R.now();
globalThis.Date = class extends R { constructor(...a) { a.length ? super(...a) : super(R.now() + off); } static now() { return R.now() + off; } };
