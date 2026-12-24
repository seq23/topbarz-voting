// The journeys' short timings, so three takes do not cost three minutes. LOCAL database only. A spec that seeds again must run this
// after it: the seed puts the real timings back.
export const SHORT_TAKES = ["wrangler", "d1", "execute", "topbarz-booth", "--local", "--command",
  "UPDATE settings SET value = CASE key WHEN 'recording_seconds' THEN '4' WHEN 'countdown_seconds' THEN '1' WHEN 'reset_seconds' THEN '3' END WHERE scope = 'global' AND key IN ('recording_seconds', 'countdown_seconds', 'reset_seconds')"];
