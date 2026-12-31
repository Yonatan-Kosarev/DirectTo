const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Origin, Content-Type',
};

const ALL_HUBS = [
  'LLBG', 'EGLL', 'EDDF', 'LFPG', 'EHAM', 'OMDB', 'OTHH',
  'KJFK', 'KLAX', 'KORD', 'RJTT', 'VHHH', 'WSSS', 'LSZH',
  'LEMD', 'LIRF', 'YSSY', 'SBGR', 'FAOR',
];

const HUBS_BY_REGION = {
  'Middle East': ['LLBG', 'OMDB', 'OTHH', 'OEJN', 'OJAI'],
  'Europe': ['EGLL', 'EDDF', 'LFPG', 'EHAM', 'LSZH', 'LEMD', 'LIRF', 'LFMN'],
  'North America': ['KJFK', 'KLAX', 'KORD', 'KATL', 'CYYZ', 'KSFO'],
  'South America': ['SBGR', 'SCEL', 'SKBO', 'SAEZ'],
  'Asia': ['RJTT', 'VHHH', 'WSSS', 'RKSI', 'VTBS'],
  'Africa': ['FAOR', 'HECA', 'GMMN', 'HAAB'],
  'Oceania': ['YSSY', 'YMML', 'NZAA'],
};

const CACHE = {
  airports: null,
  airportsByIata: null,
  airportList: null,
  aircraft: null,
  airlines: null,
  vatsim: null,
  vatsimAt: 0,
  ivao: null,
  ivaoAt: 0,
  metar: new Map(),
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function toRad(deg) {
  return deg * (Math.PI / 180);
}

function haversineNm(lat1, lon1, lat2, lon2) {
  const R = 3440.065;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function regionFromCountry(country = '') {
  const c = country.toUpperCase();
  if (['IL', 'AE', 'SA', 'QA', 'JO', 'KW', 'BH', 'OM', 'LB', 'EG', 'TR', 'CY'].includes(c)) return 'Middle East';
  if (['US', 'CA', 'MX'].includes(c)) return 'North America';
  if (['BR', 'AR', 'CL', 'CO', 'PE'].includes(c)) return 'South America';
  if (['JP', 'CN', 'HK', 'SG', 'KR', 'TH', 'IN', 'MY', 'TW', 'PH', 'ID', 'VN'].includes(c)) return 'Asia';
  if (['ZA', 'MA', 'ET', 'KE', 'NG'].includes(c)) return 'Africa';
  if (['AU', 'NZ'].includes(c)) return 'Oceania';
  return 'Europe';
}

function categoryForAircraft(icao, distNm) {
  if (['A306', 'B74F', 'B75F', 'B76F', 'B77F', 'MD11'].includes(icao)) return 'Freighter';
  if (['A388', 'B744', 'B748'].includes(icao)) return 'Jumbo';
  if (['A332', 'A333', 'A339', 'A343', 'A346', 'A359', 'A35K', 'B763', 'B764', 'B772', 'B77W', 'B788', 'B789', 'B78X'].includes(icao)) return 'Wide-body';
  if (['AT45', 'AT76', 'BCS1', 'BCS3', 'CRJ7', 'CRJ9', 'CRJX', 'DH8D', 'E170', 'E190', 'E195', 'E75L', 'RJ1H', 'SF34'].includes(icao)) return 'Regional Jets';
  return distNm >= 3200 ? 'Wide-body' : 'Narrow-body';
}

async function ensureAirports() {
  if (CACHE.airports) return;
  const res = await fetch('https://raw.githubusercontent.com/mwgg/Airports/master/airports.json');
  const raw = await res.json();
  const byIata = {};
  const list = [];

  for (const [key, apt] of Object.entries(raw)) {
    const icao = key.toUpperCase();
    const iata = (apt.iata || '').toUpperCase();
    const country = (apt.country || '').toUpperCase();
    const region = regionFromCountry(country);
    const enriched = { ...apt, icao, region };
    raw[icao] = enriched;
    if (iata.length === 3) byIata[iata] = enriched;
    list.push({
      icao,
      city: apt.city || icao,
      name: apt.name || icao,
      country_name: country,
      region,
    });
  }

  list.sort((a, b) => a.icao.localeCompare(b.icao));
  CACHE.airports = raw;
  CACHE.airportsByIata = byIata;
  CACHE.airportList = list;
}

async function getAircraftCatalog() {
  if (CACHE.aircraft) return CACHE.aircraft;
  const res = await fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/planes.dat');
  const text = await res.text();
  const seen = new Set();
  const parsed = [];

  for (const line of text.split('\n')) {
    const cols = line.split(',').map((c) => c.replace(/"/g, '').trim());
    if (cols.length < 3) continue;
    const fullName = cols[0];
    const icao = cols[2].toUpperCase();
    if (icao.length !== 4 || icao === '\\N' || seen.has(icao)) continue;
    seen.add(icao);

    const upper = fullName.toUpperCase();
    const tags = [];
    if (upper.includes('AIRBUS')) tags.push('AIRBUS');
    if (upper.includes('BOEING') || upper.includes('MCDONNELL') || upper.includes('DOUGLAS')) tags.push('BOEING');
    const cat = categoryForAircraft(icao, 1500);
    if (cat === 'Regional Jets') tags.push('REGIONAL');
    if (cat === 'Freighter' || upper.includes('FREIGHTER') || upper.includes('CARGO')) tags.push('FREIGHTER');

    let group = 'NARROW-BODY & SINGLE-AISLE';
    if (tags.includes('FREIGHTER')) group = 'HEAVY FREIGHTERS';
    else if (cat === 'Regional Jets') group = 'REGIONAL JETS & COMMUTERS';
    else if (cat === 'Wide-body' || cat === 'Jumbo') group = 'WIDE-BODY & LONG-HAUL';

    parsed.push({ icao, name: fullName, desc: fullName, group, tags });
  }

  parsed.sort((a, b) => a.icao.localeCompare(b.icao));
  CACHE.aircraft = parsed;
  return parsed;
}

async function getAirlines() {
  if (CACHE.airlines) return CACHE.airlines;
  const res = await fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat');
  const text = await res.text();
  const list = [];
  for (const line of text.split('\n')) {
    const cols = line.split(',').map((c) => c.replace(/"/g, '').trim());
    if (cols.length < 8 || cols[7] !== 'Y') continue;
    const icao = cols[4].toUpperCase();
    if (icao.length !== 3 || icao === '\\N') continue;
    list.push({
      icao,
      name: cols[1],
      callsign: cols[5] && cols[5] !== '\\N' ? cols[5].toUpperCase() : cols[1].toUpperCase(),
    });
  }
  CACHE.airlines = list;
  return list;
}

async function getMetar(icao) {
  const code = icao.toUpperCase();
  const cached = CACHE.metar.get(code);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.raw;

  try {
    const res = await fetch(`https://aviationweather.gov/api/data/metar?ids=${code}&format=raw`);
    const raw = (await res.text()).trim() || `${code} METAR unavailable`;
    CACHE.metar.set(code, { raw, at: Date.now() });
    return raw;
  } catch {
    return `${code} METAR unavailable`;
  }
}

async function getVatsim() {
  if (CACHE.vatsim && Date.now() - CACHE.vatsimAt < 30 * 1000) return CACHE.vatsim;
  try {
    const res = await fetch('https://data.vatsim.net/v3/vatsim-data.json');
    const data = await res.json();
    const rawPilots = data.pilots || [];
    const rawControllers = data.controllers || [];
    const pilots = rawPilots.map((p) => ({
      callsign: p.callsign || '',
      aircraft: p.flight_plan?.aircraft_short || 'N/A',
      dep: p.flight_plan?.departure || '',
      arr: p.flight_plan?.arrival || '',
      lat: p.latitude,
      lon: p.longitude,
      alt: p.altitude || 0,
      hdg: p.heading || 0,
      gs: p.groundspeed || 0,
    }));
    const controllers = rawControllers
      .filter((c) => (c.facility || 0) > 0)
      .map((c) => ({ callsign: c.callsign || '', frequency: c.frequency || '', facility: c.facility || 0 }));

    CACHE.vatsim = {
      total_pilots: rawPilots.length,
      total_controllers: controllers.length,
      pilots,
      controllers,
      updated_at: new Date().toISOString(),
    };
    CACHE.vatsimAt = Date.now();
    return CACHE.vatsim;
  } catch {
    return CACHE.vatsim || { total_pilots: 0, total_controllers: 0, pilots: [], controllers: [] };
  }
}

async function getIvao() {
  if (CACHE.ivao && Date.now() - CACHE.ivaoAt < 30 * 1000) return CACHE.ivao;
  try {
    const res = await fetch('https://api.ivao.aero/v2/tracker/whazzup');
    const data = await res.json();
    const rawPilots = data.clients?.pilots || [];
    const rawAtcs = data.clients?.atcs || [];
    const pilots = rawPilots.map((p) => ({
      callsign: p.callsign || '',
      aircraft: p.flightPlan?.aircraftId || 'N/A',
      dep: p.flightPlan?.departureId || '',
      arr: p.flightPlan?.arrivalId || '',
      lat: p.lastTrack?.latitude,
      lon: p.lastTrack?.longitude,
      alt: p.lastTrack?.altitude || 0,
      hdg: p.lastTrack?.heading || 0,
      gs: p.lastTrack?.groundSpeed || 0,
    }));
    const controllers = rawAtcs.map((c) => ({
      callsign: c.callsign || '',
      frequency: c.atcSession?.frequency || '',
      facility: c.atcSession?.position || 0,
    }));

    CACHE.ivao = {
      total_pilots: rawPilots.length,
      total_controllers: controllers.length,
      pilots,
      controllers,
      updated_at: new Date().toISOString(),
    };
    CACHE.ivaoAt = Date.now();
    return CACHE.ivao;
  } catch {
    return CACHE.ivao || { total_pilots: 0, total_controllers: 0, pilots: [], controllers: [] };
  }
}

async function handleRandomFlight(url, env) {
  await ensureAirports();
  const params = url.searchParams;
  const origin = (params.get('origin') || '').toUpperCase();
  const originRegion = params.get('originRegion') || '';
  const destFilter = (params.get('destination') || '').toUpperCase();
  const destRegion = params.get('destRegion') || '';
  const airlineFilter = (params.get('airline') || '').toUpperCase();
  const flightTypeFilter = params.get('flightType') || '';
  const aircraftFilter = (params.get('aircraft') || '').split(',').filter(Boolean).map((s) => s.toUpperCase());
  const categoryFilter = (params.get('category') || '').split(',').filter(Boolean);
  const maxMinutes = params.get('maxMinutes') ? Number(params.get('maxMinutes')) : null;
  const maxDistance = params.get('maxDistance') ? Number(params.get('maxDistance')) : null;

  function matches(f) {
    if (origin && f.origin_icao !== origin) return false;
    if (destFilter && f.dest_icao !== destFilter) return false;
    if (originRegion && f.origin_region !== originRegion) return false;
    if (destRegion && f.dest_region !== destRegion) return false;
    if (airlineFilter && !f.callsign.startsWith(airlineFilter)) return false;
    if (aircraftFilter.length && !aircraftFilter.includes(f.aircraft_icao)) return false;
    if (categoryFilter.length && !categoryFilter.includes(f.category)) return false;
    if (flightTypeFilter && f.flight_type !== flightTypeFilter) return false;
    if (maxMinutes) {
      const tol = Math.min(90, Math.max(30, Math.round(maxMinutes * 0.25)));
      if (f.block_minutes < maxMinutes - tol || f.block_minutes > maxMinutes + tol) return false;
    }
    if (maxDistance) {
      const tol = Math.min(600, Math.max(150, Math.round(maxDistance * 0.25)));
      if (f.distance_nm < maxDistance - tol || f.distance_nm > maxDistance + tol) return false;
    }
    return true;
  }

  let depIcao;
  if (origin) depIcao = origin;
  else if (originRegion && HUBS_BY_REGION[originRegion]) {
    const pool = HUBS_BY_REGION[originRegion];
    depIcao = pool[Math.floor(Math.random() * pool.length)];
  } else {
    depIcao = ALL_HUBS[Math.floor(Math.random() * ALL_HUBS.length)];
  }

  let flight = null;

  // 1. Try AeroDataBox if RAPIDAPI_KEY is configured in Cloudflare Secrets
  if (env.RAPIDAPI_KEY) {
    try {
      const apiUrl = `https://aerodatabox.p.rapidapi.com/flights/airports/icao/${depIcao}?offsetMinutes=-60&durationMinutes=720&withLeg=true&direction=Departure&withCancelled=false&withCodeshared=false`;
      const res = await fetch(apiUrl, {
        headers: {
          'X-RapidAPI-Key': env.RAPIDAPI_KEY,
          'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com',
        },
      });
      if (res.ok) {
        const data = await res.json();
        const candidates = [];
        for (const f of data.departures || []) {
          const arrIcao = (f.arrival?.airport?.icao || '').toUpperCase();
          const origApt = CACHE.airports[depIcao];
          const destApt = CACHE.airports[arrIcao];
          if (!origApt || !destApt || arrIcao === depIcao) continue;

          const distNm = haversineNm(origApt.lat, origApt.lon, destApt.lat, destApt.lon);
          const blockMins = Math.round((distNm / 445) * 60) + 30;
          const acIcao = 'B738';
          const airlineName = f.airline?.name || 'Commercial Airline';
          const callsign = (f.callSign || `${f.airline?.icao || 'FLT'}${Math.floor(100 + Math.random() * 899)}`).toUpperCase();

          const candidate = {
            callsign,
            telephony: `${airlineName.toUpperCase()} ${callsign.slice(3)}`,
            airline_name: airlineName,
            aircraft_icao: acIcao,
            aircraft_name: f.aircraft?.model || 'Boeing 737-800',
            category: categoryForAircraft(acIcao, distNm),
            flight_type: origApt.country === destApt.country ? 'Domestic' : distNm >= 2500 ? 'Transcontinental' : 'International',
            distance_nm: distNm,
            block_minutes: blockMins,
            source: 'aerodatabox',
            origin_icao: depIcao,
            origin_name: origApt.name || depIcao,
            origin_city: origApt.city || depIcao,
            origin_region: origApt.region,
            origin_lat: origApt.lat,
            origin_lon: origApt.lon,
            origin_elev: Math.round(origApt.elevation || 0),
            origin_rwy: f.departure?.runway || 'AUTO',
            dest_icao: arrIcao,
            dest_name: destApt.name || arrIcao,
            dest_city: destApt.city || arrIcao,
            dest_region: destApt.region,
            dest_lat: destApt.lat,
            dest_lon: destApt.lon,
            dest_elev: Math.round(destApt.elevation || 0),
            dest_rwy: f.arrival?.runway || 'AUTO',
          };
          if (matches(candidate)) candidates.push(candidate);
        }
        if (candidates.length) {
          flight = candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
    } catch {}
  }

  // 2. Filtered hub-pair fallback (respects all active filters)
  if (!flight) {
    const depPool = origin ? [origin] : originRegion && HUBS_BY_REGION[originRegion] ? HUBS_BY_REGION[originRegion] : ALL_HUBS;
    const arrPool = destFilter ? [destFilter] : destRegion && HUBS_BY_REGION[destRegion] ? HUBS_BY_REGION[destRegion] : ALL_HUBS;
    const fallbackCandidates = [];

    for (const o of depPool) {
      const origApt = CACHE.airports[o];
      if (!origApt) continue;
      for (const d of arrPool) {
        if (o === d) continue;
        const destApt = CACHE.airports[d];
        if (!destApt) continue;
        const distNm = haversineNm(origApt.lat, origApt.lon, destApt.lat, destApt.lon);
        const blockMins = Math.round((distNm / 445) * 60) + 30;
        const acIcao = distNm >= 2600 ? 'B789' : 'B738';
        const num = Math.floor(100 + Math.random() * 899);

        const candidate = {
          callsign: `DAL${num}`,
          telephony: `DELTA ${num}`,
          airline_name: 'Delta Air Lines',
          aircraft_icao: acIcao,
          aircraft_name: acIcao,
          category: categoryForAircraft(acIcao, distNm),
          flight_type: origApt.country === destApt.country ? 'Domestic' : distNm >= 2500 ? 'Transcontinental' : 'International',
          distance_nm: distNm,
          block_minutes: blockMins,
          source: 'fallback_hub_pair',
          origin_icao: o,
          origin_name: origApt.name || o,
          origin_city: origApt.city || o,
          origin_region: origApt.region,
          origin_lat: origApt.lat,
          origin_lon: origApt.lon,
          origin_elev: Math.round(origApt.elevation || 0),
          origin_rwy: 'AUTO',
          dest_icao: d,
          dest_name: destApt.name || d,
          dest_city: destApt.city || d,
          dest_region: destApt.region,
          dest_lat: destApt.lat,
          dest_lon: destApt.lon,
          dest_elev: Math.round(destApt.elevation || 0),
          dest_rwy: 'AUTO',
        };
        if (matches(candidate)) fallbackCandidates.push(candidate);
      }
    }

    if (fallbackCandidates.length) {
      flight = fallbackCandidates[Math.floor(Math.random() * fallbackCandidates.length)];
    }
  }

  if (!flight) {
    return jsonResponse({ error: 'No matching flights found' }, 404);
  }

  const [originMetar, destMetar] = await Promise.all([
    getMetar(flight.origin_icao),
    getMetar(flight.dest_icao),
  ]);

  return jsonResponse({ ...flight, origin_metar: originMetar, dest_metar: destMetar });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response('', { status: 200, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === '/api/health') {
      return jsonResponse({ status: 'ok', service: 'DIRECTTO Cloudflare Worker' });
    }
    if (pathname === '/api/airports') {
      await ensureAirports();
      return jsonResponse(CACHE.airportList);
    }
    if (pathname === '/api/aircraft') {
      return jsonResponse(await getAircraftCatalog());
    }
    if (pathname === '/api/airlines') {
      return jsonResponse(await getAirlines());
    }
    if (pathname === '/api/countries') {
      return jsonResponse([]);
    }
    if (pathname === '/api/flights/random') {
      return handleRandomFlight(url, env);
    }
    if (pathname === '/api/network/vatsim') {
      return jsonResponse(await getVatsim());
    }
    if (pathname === '/api/network/ivao') {
      return jsonResponse(await getIvao());
    }

    // Serve client/index.html and static assets
    return env.ASSETS.fetch(request);
  },
};