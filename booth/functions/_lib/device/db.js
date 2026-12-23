// SQL for pairing a device and its heartbeat. A device's booth comes from its row, never from what the request says.
export async function boothForPairing(env, slug) {
  return env.DB.prepare("SELECT id, venue_id, is_sample FROM booths WHERE slug = ?1 AND active = 1").bind(slug).first();
}

export async function insertDevice(env, { id, booth_id, label, token_hash, user_agent, now, is_sample }) {
  await env.DB.prepare("INSERT INTO devices (id, booth_id, label, token_hash, user_agent, paired_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(id, booth_id, label, token_hash, user_agent, now, is_sample).run();
}

export async function deviceByTokenHash(env, token_hash) {
  return env.DB.prepare("SELECT d.id, d.booth_id, d.is_sample, b.venue_id FROM devices d JOIN booths b ON b.id = d.booth_id WHERE d.token_hash = ?1 AND d.revoked_at IS NULL AND b.active = 1").bind(token_hash).first();
}

export async function insertCheckin(env, { id, booth_id, device_id, kind, app_version, details, now, is_sample }) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO device_checkins (id, booth_id, device_id, kind, app_version, details, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")
      .bind(id, booth_id, device_id, kind, app_version, details, now, is_sample),
    env.DB.prepare("UPDATE devices SET last_seen_at = ?2 WHERE id = ?1").bind(device_id, now),
  ]);
}
