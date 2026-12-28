// Shared visitor map for the homepage.
// GET  /visits  -> every city seen so far
// POST /visits  -> record the caller's city (homepage only), then return the same list
// Cloudflare supplies the caller's city, so no geolocation API is needed.
// Only city-level data is stored: no IP addresses, cookies or user agents.
import { DurableObject } from 'cloudflare:workers';

const MAX_CITIES = 5000;

export class VisitorStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cities (
      city TEXT NOT NULL,
      region TEXT NOT NULL,
      country TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      visits INTEGER NOT NULL DEFAULT 1,
      last_visit TEXT NOT NULL,
      PRIMARY KEY (city, region, country)
    )`);
  }

  record(v) {
    this.sql.exec(
      `INSERT INTO cities (city, region, country, lat, lng, last_visit)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (city, region, country)
       DO UPDATE SET visits = visits + 1, last_visit = excluded.last_visit`,
      v.city, v.region, v.country, v.lat, v.lng, new Date().toISOString().slice(0, 10)
    );
  }

  list() {
    return this.sql.exec(
      `SELECT city, region, country, lat, lng, visits, last_visit AS lastVisit
       FROM cities ORDER BY last_visit DESC, visits DESC LIMIT ?`, MAX_CITIES
    ).toArray();
  }
}

function visitFrom(cf) {
  const lat = parseFloat(cf?.latitude);
  const lng = parseFloat(cf?.longitude);
  if (!cf?.city || !cf?.country || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return {
    city: cf.city,
    region: cf.region || '',
    country: cf.country,
    lat: Math.round(lat * 10) / 10,
    lng: Math.round(lng * 10) / 10
  };
}

export default {
  async fetch(request, env) {
    // Anyone may read the map (so local previews work); only the real site adds visits
    const counts = env.ALLOWED_ORIGINS.split(',').includes(request.headers.get('Origin') || '');
    const headers = {
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (new URL(request.url).pathname !== '/visits') {
      return new Response('Not found', { status: 404, headers });
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      return new Response('Method not allowed', { status: 405, headers });
    }

    const store = env.VISITORS.get(env.VISITORS.idFromName('homepage'));
    if (request.method === 'POST' && counts) {
      const visit = visitFrom(request.cf);
      if (visit) await store.record(visit);
    }
    return Response.json({ locations: await store.list() }, { headers });
  }
};
