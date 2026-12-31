const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Origin, Content-Type',
};

const ALL_HUBS = [
  'LLBG', 'EGLL', 'EDDF', 'LFPG', 'EHAM', 'OMDB', 'OTHH',
  'KJFK', 'KLAX', 'KORD', 'KATL', 'RJTT', 'VHHH', 'WSSS',
  'LSZH', 'LEMD', 'LIRF', 'LFMN', 'LOWW', 'EBBR', 'EKCH',
  'YSSY', 'SBGR', 'FAOR', 'CYYZ', 'KSFO', 'LTFM',
];

const HUBS_BY_REGION = {
  'Middle East': ['LLBG', 'OMDB', 'OTHH', 'OEJN', 'OJAI', 'LTFM'],
  'Europe': ['EGLL', 'EDDF', 'LFPG', 'EHAM', 'LSZH', 'LEMD', 'LIRF', 'LFMN', 'LOWW', 'EBBR', 'EKCH'],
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
  airlinesByCode: null,
  routes: null,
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

function mapOpenFlightsEquip(token) {
  const map = {
    '318': 'A318', '319': 'A319', '320': 'A320', '321': 'A321',
    '32A': 'A320', '32B': 'A321', '32N': 'A20N', '32Q': 'A21N',
    '332': 'A332', '333': 'A333', '339': 'A339', '343': 'A343',
    '346': 'A346', '359': 'A359', '35K': 'A35K', '380': 'A388',
    '388': 'A388', '306': 'A306', '737': 'B737', '73G': 'B737',
    '738': 'B738', '73H': 'B738', '739': 'B739', '73J': 'B739',
    '7M8': 'B38M', '7M9': 'B39M', '752': 'B752', '753': 'B753',
    '763': 'B763', '764': 'B764', '772': 'B772', '77L': 'B772',
    '773': 'B77W', '77W': 'B77W', '77F': 'B77F', '788': 'B788',
    '789': 'B789', '78X': 'B78X', '744': 'B744', '748': 'B748',
    '74F': 'B74F', '76F': 'B76F', '75F': 'B75F', 'M11': 'MD11',
    'E70': 'E170', 'E75': 'E75L', 'E7W': 'E75L', 'E90': 'E190',
    'E95': 'E195', 'CR7': 'CRJ7', 'CR9': 'CRJ9', 'CRK': 'CRJX',
    'CS1': 'BCS1', 'CS3': 'BCS3', '221': 'BCS1', '223': 'BCS3',
    'AT4': 'AT45', 'AT7': 'AT76', 'DH4': 'DH8D', 'SF3': 'SF34',
  };
  return map[token] || '';
}

function mapAircraftIcao(model = '', distNm = 1500) {
  const m = model.toUpperCase();
  if (m.includes('A320NEO') || m.includes('A320-271N') || m.includes('A320-251N')) return 'A20N';
  if (m.includes('A320')) return 'A320';
  if (m.includes('A321NEO') || m.includes('A321-271N') || m.includes('A321-251N')) return 'A21N';
  if (m.includes('A321')) return 'A321';
  if (m.includes('A319')) return 'A319';
  if (m.includes('A318')) return 'A318';
  if (m.includes('A220-100') || m.includes('CS100')) return 'BCS1';
  if (m.includes('A220') || m.includes('CS300')) return 'BCS3';
  if (m.includes('A330-9') || m.includes('A339')) return 'A339';
  if (m.includes('A330-2') || m.includes('A332')) return 'A332';
  if (m.includes('A330-3') || m.includes('A333')) return 'A333';
  if (m.includes('A340-6')) return 'A346';
  if (m.includes('A340')) return 'A343';
  if (m.includes('A350-1000') || m.includes('A35K')) return 'A35K';
  if (m.includes('A350') || m.includes('A359')) return 'A359';
  if (m.includes('A380') || m.includes('A388')) return 'A388';
  if (m.includes('A300')) return 'A306';
  if (m.includes('MAX 8') || m.includes('737-8 ')) return 'B38M';
  if (m.includes('MAX 9') || m.includes('737-9 ')) return 'B39M';
  if (m.includes('737-9') || m.includes('739')) return 'B739';
  if (m.includes('737-8') || m.includes('738')) return 'B738';
  if (m.includes('737-7') || m.includes('737')) return 'B737';
  if (m.includes('757') && m.includes('F')) return 'B75F';
  if (m.includes('757')) return 'B752';
  if (m.includes('767') && m.includes('F')) return 'B76F';
  if (m.includes('767')) return 'B763';
  if (m.includes('777F') || m.includes('777-200F')) return 'B77F';
  if (m.includes('777-300') || m.includes('77W')) return 'B77W';
  if (m.includes('777-2') || m.includes('772')) return 'B772';
  if (m.includes('787-10') || m.includes('78X')) return 'B78X';
  if (m.includes('787-8') || m.includes('788')) return 'B788';
  if (m.includes('787-9') || m.includes('789')) return 'B789';
  if (m.includes('747') && m.includes('F')) return 'B74F';
  if (m.includes('747-8')) return 'B748';
  if (m.includes('747-4')) return 'B744';
  if (m.includes('E195')) return 'E195';
  if (m.includes('E190')) return 'E190';
  if (m.includes('E175')) return 'E75L';
  if (m.includes('E170')) return 'E170';
  if (m.includes('CRJ')) return 'CRJ9';
  if (m.includes('ATR 72') || m.includes('AT76')) return 'AT76';
  if (m.includes('DASH 8') || m.includes('Q400')) return 'DH8D';
  if (m.includes('MD-11')) return 'MD11';
  return distNm >= 2600 ? 'B789' : 'B738';
}

function categoryForAircraft(icao, distNm) {
  if (['A306', 'B74F', 'B75F', 'B76F', 'B77F', 'MD11'].includes(icao)) return 'Freighter';
  if (['A388', 'B744', 'B748'].includes(icao)) return 'Jumbo';
  if (['A332', 'A333', 'A339', 'A343', 'A346', 'A359', 'A35K', 'B763', 'B764', 'B772', 'B77W', 'B788', 'B789', 'B78X'].includes(icao)) return 'Wide-body';
  if (['AT45', 'AT76', 'BCS1', 'BCS3', 'CRJ7', 'CRJ9', 'CRJX', 'DH8D', 'E170', 'E190', 'E195', 'E75L', 'RJ1H', 'SF34'].includes(icao)) return 'Regional Jets';
  return distNm >= 3200 ? 'Wide-body' : 'Narrow-body';
}

function matchesFlightType(requestedType, origApt, destApt, distNm) {
  if (!requestedType) return true;
  const types = requestedType.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!types.length) return true;

  const isDomestic = origApt.country === destApt.country;
  const sameRegion = origApt.region === destApt.region;

  return types.some((type) => {
    if (type === 'domestic') return isDomestic;
    if (type === 'international') return !isDomestic;
    if (type === 'regional') return distNm <= 1000 && sameRegion;
    if (type === 'transcontinental') return distNm >= 2500 || (!sameRegion && distNm >= 2000);
    return true;
  });
}

function parseFlightCategory(metarRaw = '') {
  if (!metarRaw || metarRaw.includes('unavailable')) return '';
  let visSm = 10;
  let ceilingFt = 99999;

  if (/\b(CAVOK|9999)\b/.test(metarRaw)) {
    visSm = 10;
  } else {
    const smMatch = metarRaw.match(/\b(\d+)\s?SM\b/);
    const mMatch = metarRaw.match(/\s(\d{4})\s/);
    if (smMatch) visSm = Number(smMatch[1]);
    else if (mMatch) visSm = Number(mMatch[1]) / 1609.34;
  }

  const ceilingMatches = [...metarRaw.matchAll(/\b(BKN|OVC|VV)(\d{3})\b/g)];
  if (ceilingMatches.length) {
    ceilingFt = Math.min(...ceilingMatches.map((m) => Number(m[2]) * 100));
  }

  if (ceilingFt < 500 || visSm < 1) return 'LIFR';
  if (ceilingFt < 1000 || visSm < 3) return 'IFR';
  if (ceilingFt <= 3000 || visSm <= 5) return 'MVFR';
  return 'VFR';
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
    const enriched = { ...apt, icao, region, country };
    raw[icao] = enriched;
    if (iata.length === 3) byIata[iata] = enriched;
    list.push({
      icao,
      city: apt.city || icao,
      name: apt.name || icao,
      country,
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
    if (icao.length < 3 || icao.length > 4 || icao === '\\N' || seen.has(icao)) continue;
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
  const byCode = {};
  for (const line of text.split('\n')) {
    const cols = line.split(',').map((c) => c.replace(/"/g, '').trim());
    if (cols.length < 8 || cols[7] !== 'Y') continue;
    const iata = cols[3].toUpperCase();
    const icao = cols[4].toUpperCase();
    if (icao.length !== 3 || icao === '\\N') continue;
    const item = {
      icao,
      name: cols[1],
      callsign: cols[5] && cols[5] !== '\\N' ? cols[5].toUpperCase() : cols[1].toUpperCase(),
    };
    list.push(item);
    byCode[icao] = item;
    if (iata.length === 2 && iata !== '\\N') byCode[iata] = item;
  }
  CACHE.airlines = list;
  CACHE.airlinesByCode = byCode;
  return list;
}

async function ensureRoutes() {
  if (CACHE.routes) return;
  await Promise.all([ensureAirports(), getAirlines()]);
  const res = await fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/routes.dat');
  if (!res.ok) {
    CACHE.routes = [];
    return;
  }
  const text = await res.text();
  const parsed = [];
  const seen = new Set();

  for (const line of text.split('\n')) {
    const cols = line.split(',');
    if (cols.length < 9 || cols[7].trim() !== '0') continue;

    const airlineCode = cols[0].trim().toUpperCase();
    const srcCode = cols[2].trim().toUpperCase();
    const dstCode = cols[4].trim().toUpperCase();
    const equipRaw = cols[8].trim().toUpperCase();

    const airline = CACHE.airlinesByCode[airlineCode];
    const origApt = CACHE.airportsByIata[srcCode] || CACHE.airports[srcCode];
    const destApt = CACHE.airportsByIata[dstCode] || CACHE.airports[dstCode];
    if (!airline || !origApt || !destApt) continue;

    const depIcao = origApt.icao;
    const arrIcao = destApt.icao;
    if (depIcao === arrIcao) continue;

    const dedupeKey = `${airline.icao}-${depIcao}-${arrIcao}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const equipList = equipRaw
      .split(/\s+/)
      .map(mapOpenFlightsEquip)
      .filter(Boolean);

    parsed.push({
      airline_icao: airline.icao,
      dep_icao: depIcao,
      arr_icao: arrIcao,
      equip: equipList,
    });
  }

  CACHE.routes = parsed;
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
      departure: p.flight_plan?.departure || '',
      arrival: p.flight_plan?.arrival || '',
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
      departure: p.flightPlan?.departureId || '',
      arrival: p.flightPlan?.arrivalId || '',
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
  await Promise.all([ensureAirports(), getAirlines()]);
  const params = url.searchParams;
  const origin = (params.get('origin') || '').toUpperCase();
  const originRegion = params.get('originRegion') || '';
  const destFilter = (params.get('destination') || '').toUpperCase();
  const destRegion = params.get('destRegion') || '';
  const airlineFilter = (params.get('airline') || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const flightTypeFilter = params.get('flightType') || '';
  const aircraftFilter = (params.get('aircraft') || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const categoryFilter = (params.get('category') || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const maxMinutes = params.get('maxMinutes') ? Number(params.get('maxMinutes')) : null;
  const maxDistance = params.get('maxDistance') ? Number(params.get('maxDistance')) : null;

  function matches(f, origApt, destApt) {
    if (origin && f.origin_icao !== origin) return false;
    if (destFilter && f.dest_icao !== destFilter) return false;
    if (originRegion && f.origin_region !== originRegion) return false;
    if (destRegion && f.dest_region !== destRegion) return false;

    if (airlineFilter.length) {
      const prefix = (f.callsign || '').replace(/[0-9]/g, '').slice(0, 3).toUpperCase();
      const alIcao = (f.airline_icao || '').toUpperCase();
      if (!airlineFilter.includes(prefix) && !airlineFilter.includes(alIcao)) return false;
    }

    if (aircraftFilter.length && !aircraftFilter.includes(f.aircraft_icao)) return false;
    if (categoryFilter.length && !categoryFilter.includes(f.category.toLowerCase())) return false;
    if (flightTypeFilter && !matchesFlightType(flightTypeFilter, origApt, destApt, f.distance_nm)) return false;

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

  // 1. Try live AeroDataBox departures if RAPIDAPI_KEY is configured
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
          if (distNm < 40) continue;
          const airMins = Math.round((distNm / 445) * 60);
          const blockMins = airMins + 30;
          const acModel = f.aircraft?.model || 'Boeing 737-800';
          const acIcao = mapAircraftIcao(acModel, distNm);
          const category = categoryForAircraft(acIcao, distNm);

          const airlineIcao = (f.airline?.icao || '').toUpperCase();
          const airlineRec = CACHE.airlinesByCode[airlineIcao];
          const airlineName = f.airline?.name || airlineRec?.name || 'Commercial Airline';
          const rawNum = (f.number || '').replace(/\s+/g, '');
          const digits = rawNum.replace(/\D+/g, '') || String(Math.floor(100 + Math.random() * 899));
          const callsign = (f.callSign || `${airlineIcao || 'FLT'}${digits}`).toUpperCase();
          const prefix = callsign.replace(/[0-9]/g, '').slice(0, 3);
          const voiceBase = airlineRec?.callsign || CACHE.airlinesByCode[prefix]?.callsign || airlineName.toUpperCase();

          const candidate = {
            callsign,
            flight_number: digits,
            telephony: `${voiceBase} ${digits}`.trim(),
            airline_icao: airlineIcao || prefix,
            airline_name: airlineName,
            aircraft_icao: acIcao,
            aircraft_name: acModel,
            category,
            flight_type: origApt.country === destApt.country ? 'Domestic' : distNm >= 2500 ? 'Transcontinental' : 'International',
            distance_nm: distNm,
            block_minutes: blockMins,
            air_minutes: airMins,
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
          if (matches(candidate, origApt, destApt)) candidates.push(candidate);
        }
        if (candidates.length) {
          flight = candidates[Math.floor(Math.random() * candidates.length)];
        }
      }
    } catch {}
  }

  // 2. Real OpenFlights routes.dat fallback (never fabricates fake airline routes)
  if (!flight) {
    await ensureRoutes();
    const candidates = [];

    for (const r of CACHE.routes || []) {
      if (origin && r.dep_icao !== origin) continue;
      if (destFilter && r.arr_icao !== destFilter) continue;
      if (airlineFilter.length && !airlineFilter.includes(r.airline_icao)) continue;

      const origApt = CACHE.airports[r.dep_icao];
      const destApt = CACHE.airports[r.arr_icao];
      if (!origApt || !destApt) continue;
      if (originRegion && origApt.region !== originRegion) continue;
      if (destRegion && destApt.region !== destRegion) continue;

      const distNm = haversineNm(origApt.lat, origApt.lon, destApt.lat, destApt.lon);
      if (distNm < 45) continue;

      const airMins = Math.round((distNm / 445) * 60);
      const blockMins = airMins + 30;

      if (flightTypeFilter && !matchesFlightType(flightTypeFilter, origApt, destApt, distNm)) continue;
      if (maxMinutes) {
        const tol = Math.min(90, Math.max(30, Math.round(maxMinutes * 0.25)));
        if (blockMins < maxMinutes - tol || blockMins > maxMinutes + tol) continue;
      }
      if (maxDistance) {
        const tol = Math.min(600, Math.max(150, Math.round(maxDistance * 0.25)));
        if (distNm < maxDistance - tol || distNm > maxDistance + tol) continue;
      }

      // Only use aircraft actually listed on this route in routes.dat
      let acIcao = null;
      if (aircraftFilter.length) {
        const matchingAc = r.equip.filter((e) => aircraftFilter.includes(e));
        if (!matchingAc.length) continue;
        acIcao = matchingAc[Math.floor(Math.random() * matchingAc.length)];
      } else if (categoryFilter.length) {
        const matchingCat = r.equip.filter((e) => categoryFilter.includes(categoryForAircraft(e, distNm).toLowerCase()));
        if (!matchingCat.length) continue;
        acIcao = matchingCat[Math.floor(Math.random() * matchingCat.length)];
      } else {
        acIcao = r.equip.length
          ? r.equip[Math.floor(Math.random() * r.equip.length)]
          : (distNm >= 2600 ? 'B789' : 'B738');
      }

      candidates.push({ r, origApt, destApt, distNm, airMins, blockMins, acIcao });
    }

    if (candidates.length) {
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      const airlineRec = CACHE.airlinesByCode[pick.r.airline_icao];
      const num = String(Math.floor(100 + Math.random() * 899));

      flight = {
        callsign: `${airlineRec.icao}${num}`,
        flight_number: num,
        telephony: `${airlineRec.callsign} ${num}`,
        airline_icao: airlineRec.icao,
        airline_name: airlineRec.name,
        aircraft_icao: pick.acIcao,
        aircraft_name: pick.acIcao,
        category: categoryForAircraft(pick.acIcao, pick.distNm),
        flight_type: pick.origApt.country === pick.destApt.country ? 'Domestic' : pick.distNm >= 2500 ? 'Transcontinental' : 'International',
        distance_nm: pick.distNm,
        block_minutes: pick.blockMins,
        air_minutes: pick.airMins,
        source: 'openflights_fallback',
        origin_icao: pick.r.dep_icao,
        origin_name: pick.origApt.name || pick.r.dep_icao,
        origin_city: pick.origApt.city || pick.r.dep_icao,
        origin_region: pick.origApt.region,
        origin_lat: pick.origApt.lat,
        origin_lon: pick.origApt.lon,
        origin_elev: Math.round(pick.origApt.elevation || 0),
        origin_rwy: 'AUTO',
        dest_icao: pick.r.arr_icao,
        dest_name: pick.destApt.name || pick.r.arr_icao,
        dest_city: pick.destApt.city || pick.r.arr_icao,
        dest_region: pick.destApt.region,
        dest_lat: pick.destApt.lat,
        dest_lon: pick.destApt.lon,
        dest_elev: Math.round(pick.destApt.elevation || 0),
        dest_rwy: 'AUTO',
      };
    }
  }

  if (!flight) {
    return jsonResponse({ error: 'No matching real-world route found' }, 404);
  }

  const [originMetar, destMetar] = await Promise.all([
    getMetar(flight.origin_icao),
    getMetar(flight.dest_icao),
  ]);

  return jsonResponse({
    ...flight,
    origin_metar: originMetar,
    dest_metar: destMetar,
    origin_flight_category: parseFlightCategory(originMetar),
    dest_flight_category: parseFlightCategory(destMetar),
  });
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
    if (pathname === '/api/debug/aero') {
      const icao = (url.searchParams.get('icao') || 'EDDF').toUpperCase();
      const hasKey = Boolean(env.RAPIDAPI_KEY && env.RAPIDAPI_KEY.trim());
      if (!hasKey) {
        return jsonResponse({ has_key: false, error: 'RAPIDAPI_KEY secret missing at runtime' });
      }
      const apiUrl = `https://aerodatabox.p.rapidapi.com/flights/airports/icao/${icao}?offsetMinutes=-60&durationMinutes=720&withLeg=true&direction=Departure&withCancelled=false&withCodeshared=false`;
      const res = await fetch(apiUrl, {
        headers: {
          'X-RapidAPI-Key': env.RAPIDAPI_KEY.trim(),
          'X-RapidAPI-Host': 'aerodatabox.p.rapidapi.com',
        },
      });
      const text = await res.text();
      return jsonResponse({
        has_key: true,
        status: res.status,
        icao,
        departures_count: res.ok ? (JSON.parse(text).departures || []).length : 0,
        preview: res.ok ? 'OK' : text.slice(0, 300),
      });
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

    return env.ASSETS.fetch(request);
  },
};