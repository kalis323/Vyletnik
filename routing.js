/**
 * routing.js — Hybridní routovací jádro:
 * - Valhalla API (rychlé routování, české pokyny, výškový profil)
 * - BRouter custom car-fast profil (chirurgický zákaz silnic 3. třídy `tertiary` a vedlejších okresek `unclassified`)
 * - Photon geokódování a Overpass výletní POI
 */
(function (global) {
  const VALHALLA_ROUTE_URL = 'https://valhalla1.openstreetmap.de/route';
  const VALHALLA_HEIGHT_URL = 'https://valhalla1.openstreetmap.de/height';
  const BROUTER_BASE_PROFILE_URL = 'https://brouter.de/brouter/profiles2/car-fast.brf';
  const BROUTER_UPLOAD_URL = 'https://brouter.de/brouter/profile';
  const BROUTER_ROUTE_URL = 'https://brouter.de/brouter';
  const PHOTON_URL = 'https://photon.komoot.io/api/';
  const PHOTON_REVERSE_URL = 'https://photon.komoot.io/reverse';
  const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

  let cachedBaseBrouterProfile = null;
  const cachedBrouterProfileIds = new Map();

  function decodePolyline6(str) {
    let index = 0;
    let lat = 0;
    let lng = 0;
    const coordinates = [];
    const factor = 1e6;

    while (index < str.length) {
      let byte = null;
      let shift = 0;
      let result = 0;
      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const deltaLat = (result & 1) ? ~(result >> 1) : (result >> 1);
      lat += deltaLat;

      shift = 0;
      result = 0;
      do {
        byte = str.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const deltaLng = (result & 1) ? ~(result >> 1) : (result >> 1);
      lng += deltaLng;

      coordinates.push([lat / factor, lng / factor]);
    }
    return coordinates;
  }

  function haversineKm(a, b) {
    const R = 6371;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b[0] - a[0]);
    const dLon = toRad(b[1] - a[1]);
    const s =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  function circleToPolygon(lat, lon, radiusKm, sides = 12) {
    const coords = [];
    const earthRadiusKm = 6371;
    const dLat = (radiusKm / earthRadiusKm) * (180 / Math.PI);
    const dLon = dLat / Math.cos((lat * Math.PI) / 180);

    for (let i = 0; i < sides; i++) {
      const angle = (2 * Math.PI * i) / sides;
      const pLat = lat + dLat * Math.sin(angle);
      const pLon = lon + dLon * Math.cos(angle);
      coords.push([Number(pLon.toFixed(6)), Number(pLat.toFixed(6))]);
    }
    coords.push(coords[0]);
    return coords;
  }

  // ========== BROUTER CUSTOM PROFILE (POVOLENÉ TYPY SILNIC PODLE MAPFACTORU) ==========
  async function getBaseBrouterProfile() {
    if (cachedBaseBrouterProfile) return cachedBaseBrouterProfile;
    if (global.BROUTER_CAR_FAST_TEMPLATE) {
      cachedBaseBrouterProfile = global.BROUTER_CAR_FAST_TEMPLATE;
      return cachedBaseBrouterProfile;
    }
    const res = await fetch(BROUTER_BASE_PROFILE_URL);
    if (!res.ok) throw new Error('Nepodařilo se načíst základní profil BRouter.');
    cachedBaseBrouterProfile = await res.text();
    return cachedBaseBrouterProfile;
  }

  async function getOrUploadBrouterProfile(avoidSettings, softFallback = false) {
    const rc = avoidSettings.roadClasses;
    const routeMode = avoidSettings.routeMode || 'fastest'; // 'fastest' | 'shortest' | 'economy' | 'alpy'
    const key = JSON.stringify({
      rc,
      routeMode,
      tolls: avoidSettings.tolls,
      unpaved: avoidSettings.unpaved,
      ferries: avoidSettings.ferries,
      tunnels: avoidSettings.tunnels,
      bridges: avoidSettings.bridges,
      soft: softFallback
    });

    if (cachedBrouterProfileIds.has(key)) {
      return cachedBrouterProfileIds.get(key);
    }

    const baseTxt = await getBaseBrouterProfile();
    const forbidVal = softFallback ? 150 : 10000;

    // Optimalizace výpočtu podle zvoleného režimu (respektuje Povolené typy silnic)
    const vmaxVal =
      routeMode === 'shortest'
        ? 55
        : routeMode === 'economy'
        ? 95
        : routeMode === 'alpy'
        ? 135
        : 160;

    const tollVal =
      avoidSettings.tolls === 'forbid'
        ? (softFallback ? 80 : 10000)
        : avoidSettings.tolls === 'avoid'
        ? 18
        : 0;
    const ferryVal = avoidSettings.ferries ? (softFallback ? 120 : 10000) : 0;
    const tunnelVal = avoidSettings.tunnels ? (softFallback ? 120 : 10000) : 0;
    const bridgeVal = avoidSettings.bridges ? (softFallback ? 120 : 10000) : 0;

    const extraDefs = [
      'assign isresidentialorliving = or highway=residential|living_street living_street=yes',
      'assign is_main_street and highway=residential maxspeed=50|60|70',
      'assign is_ferry_road route=ferry',
      'assign is_tunnel_road tunnel=yes',
      'assign is_bridge_road bridge=yes'
    ].join('\n');

    const costBranches = [];
    if (tollVal > 0) costBranches.push(`  else if toll=yes then ${tollVal}`);
    if (ferryVal > 0) costBranches.push(`  else if is_ferry_road then ${ferryVal}`);
    if (tunnelVal > 0) costBranches.push(`  else if is_tunnel_road then ${tunnelVal}`);
    if (bridgeVal > 0) costBranches.push(`  else if is_bridge_road then ${bridgeVal}`);

    if (!rc.motorway) costBranches.push(`  else if highway=motorway|motorway_link|trunk|trunk_link then ${forbidVal}`);
    if (!rc.primary) costBranches.push(`  else if highway=primary|primary_link then ${forbidVal}`);
    if (!rc.secondary) costBranches.push(`  else if highway=secondary|secondary_link then ${forbidVal}`);
    if (!rc.tertiary) costBranches.push(`  else if highway=tertiary|tertiary_link then ${forbidVal}`);
    if (!rc.unclassified) costBranches.push(`  else if highway=unclassified then ${forbidVal}`);
    if (!rc.main_street) costBranches.push(`  else if is_main_street then ${forbidVal}`);
    if (!rc.street) costBranches.push(`  else if highway=residential then ${forbidVal}`);
    if (!rc.local) costBranches.push(`  else if highway=living_street|service then ${forbidVal}`);
    else costBranches.push('  else if highway=living_street|service then 18');
    if (!rc.tracks) costBranches.push(`  else if highway=track|road then ${forbidVal}`);

    let patched = baseTxt
      .replace('assign vmax = 160', `assign vmax = ${vmaxVal}`)
      .replace('assign avoid_toll          = false', `assign avoid_toll          = ${avoidSettings.tolls !== 'allow'}`)
      .replace('assign avoid_unpaved       = false', `assign avoid_unpaved       = ${Boolean(avoidSettings.unpaved)}`)
      .replace('assign avoid_motorways     = false', `assign avoid_motorways     = ${!rc.motorway}`)
      .replace('assign use_offroad         = false', `assign use_offroad         = ${Boolean(rc.tracks)}`)
      .replace('assign consider_town       = false', `assign consider_town       = ${!rc.street}`)
      .replace('assign turnInstructionMode          = 0', 'assign turnInstructionMode          = 3')
      .replace(
        'assign isresidentialorliving = or highway=residential|living_street living_street=yes',
        extraDefs
      )
      .replace(
        '  else if is_avoided_toll_road then 10000\n  else if is_avoided_motorway then 10',
        costBranches.length > 0 ? costBranches.join('\n') : '  else if false then 0'
      );

    // Pro režim Nejkratší zploštíme rozdíl rychlostí mezi povolenými silnicemi, aby rozhodovala vzdálenost
    if (routeMode === 'shortest') {
      patched = patched
        .replace('switch highway=motorway                  999', 'switch highway=motorway                   65')
        .replace('switch highway=trunk                     250', 'switch highway=trunk                      65')
        .replace('switch highway=primary|primary_link      100', 'switch highway=primary|primary_link       65')
        .replace('switch highway=secondary|secondary_link   90', 'switch highway=secondary|secondary_link   65')
        .replace('switch highway=tertiary|tertiary_link     80', 'switch highway=tertiary|tertiary_link     65');
    }

    const up = await fetch(BROUTER_UPLOAD_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: patched
    });
    const upJson = await up.json();
    if (!up.ok || upJson.error || !upJson.profileid) {
      throw new Error(upJson.error || 'Chyba při přípravě vlastního profilu silnic.');
    }

    cachedBrouterProfileIds.set(key, upJson.profileid);
    return upJson.profileid;
  }

  /**
   * Rozdělí souvislou geometrii z BRouteru na úseky (legs) mezi uživatelskými zastávkami.
   */
  function splitCoordsIntoLegs(coords, waypoints) {
    if (!coords.length || waypoints.length < 2) {
      return [{ coords, lengthKm: 0, timeSec: 0 }];
    }
    const splitIndices = [0];
    let searchFrom = 0;

    for (let w = 1; w < waypoints.length - 1; w++) {
      const target = [Number(waypoints[w].lat), Number(waypoints[w].lon)];
      let bestIdx = searchFrom;
      let bestDist = Infinity;
      for (let i = searchFrom; i < coords.length; i++) {
        const d = haversineKm(coords[i], target);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      splitIndices.push(bestIdx);
      searchFrom = bestIdx;
    }
    splitIndices.push(coords.length - 1);

    const legs = [];
    for (let k = 0; k < splitIndices.length - 1; k++) {
      const startI = splitIndices[k];
      const endI = Math.max(startI + 1, splitIndices[k + 1]);
      const slice = coords.slice(startI, endI + 1);
      let len = 0;
      for (let i = 1; i < slice.length; i++) len += haversineKm(slice[i - 1], slice[i]);
      legs.push({ coords: slice, lengthKm: len, timeSec: 0 });
    }
    return legs;
  }

  /**
   * Parsuje GeoJSON odpověď BRouteru (včetně 3D výškového profilu a rozpisu tříd silnic).
   */
  function parseBrouterFeature(feature, waypoints) {
    const props = feature.properties || {};
    const rawCoords = feature.geometry?.coordinates || [];

    const coords = [];
    const elevPoints = [];
    let cumKm = 0;
    let minEle = Infinity;
    let maxEle = -Infinity;

    for (let i = 0; i < rawCoords.length; i++) {
      const [lon, lat, ele] = rawCoords[i];
      const pt = [lat, lon];
      if (i > 0) cumKm += haversineKm(coords[i - 1], pt);
      coords.push(pt);
      if (ele != null) {
        if (ele < minEle) minEle = ele;
        if (ele > maxEle) maxEle = ele;
      }
    }

    // Vzorkujeme max 80 bodů pro graf výškového profilu
    const step = Math.max(1, Math.floor((rawCoords.length - 1) / 79));
    cumKm = 0;
    let prev = null;
    for (let i = 0; i < rawCoords.length; i++) {
      const [lon, lat, ele] = rawCoords[i];
      if (prev) cumKm += haversineKm(prev, [lat, lon]);
      prev = [lat, lon];
      if ((i % step === 0 || i === rawCoords.length - 1) && ele != null) {
        elevPoints.push({ distKm: cumKm, ele, lat, lon });
      }
    }

    // Rozpis tříd silnic z properties.messages
    const breakdownM = {
      motorway: 0,
      trunk: 0,
      primary: 0,
      secondary: 0,
      tertiary: 0,
      unclassified: 0,
      other: 0
    };
    let hasToll = false;
    let hasFerry = false;
    let hasRough = false;

    const maneuvers = [];
    let lastRoadLabel = '';

    for (const msg of (props.messages || []).slice(1)) {
      const distM = Number(msg[3]) || 0;
      const tags = String(msg[9] || '');

      if (/\btoll=yes\b/.test(tags)) hasToll = true;
      if (/\broute=ferry\b/.test(tags)) hasFerry = true;
      if (/surface=(unpaved|gravel|dirt|earth|ground|sand|mud|grass)/.test(tags)) hasRough = true;

      const hm = tags.match(/highway=([a-z_]+)/);
      const cls = hm ? hm[1] : '';
      if (cls === 'motorway' || cls === 'motorway_link') breakdownM.motorway += distM;
      else if (cls === 'trunk' || cls === 'trunk_link') breakdownM.trunk += distM;
      else if (cls === 'primary' || cls === 'primary_link') breakdownM.primary += distM;
      else if (cls === 'secondary' || cls === 'secondary_link') breakdownM.secondary += distM;
      else if (cls === 'tertiary' || cls === 'tertiary_link') breakdownM.tertiary += distM;
      else if (cls === 'unclassified') breakdownM.unclassified += distM;
      else breakdownM.other += distM;

      const labelMap = {
        motorway: 'Dálnice',
        motorway_link: 'Nájezd na dálnici',
        trunk: 'Rychlostní silnice',
        primary: 'Silnice 1. třídy',
        secondary: 'Silnice 2. třídy',
        tertiary: 'Silnice 3. třídy (okreska)',
        unclassified: 'Vedlejší okresní silnice',
        residential: 'Místní ulice',
        living_street: 'Obytná zóna'
      };
      const roadLabel = labelMap[cls] || (hasFerry ? 'Trajekt' : 'Komunikace');
      if (roadLabel === lastRoadLabel && maneuvers.length > 0) {
        maneuvers[maneuvers.length - 1].lengthKm += distM / 1000;
      } else if (distM > 0) {
        maneuvers.push({
          instruction: `Pokračuj po: ${roadLabel}`,
          lengthKm: distM / 1000,
          timeSec: 0,
          streetNames: [],
          highway: cls === 'motorway',
          toll: hasToll,
          ferry: hasFerry,
          rough: hasRough
        });
        lastRoadLabel = roadLabel;
      }
    }

    const distanceKm = (Number(props['track-length']) || 0) / 1000;
    const timeSec = Number(props['total-time']) || 0;
    const ascend = Math.round(Number(props['filtered ascend']) || 0);
    const plainAscend = Math.round(Number(props['plain-ascend']) || 0);
    const descend = Math.max(0, ascend - plainAscend);

    const legs = splitCoordsIntoLegs(coords, waypoints);

    return {
      coords,
      legs,
      maneuvers,
      distanceKm,
      timeSec,
      hasHighway: breakdownM.motorway > 50,
      hasToll,
      hasFerry,
      hasRough,
      roadBreakdownKm: {
        motorway: breakdownM.motorway / 1000,
        trunk: breakdownM.trunk / 1000,
        primary: breakdownM.primary / 1000,
        secondary: breakdownM.secondary / 1000,
        tertiary: breakdownM.tertiary / 1000,
        unclassified: breakdownM.unclassified / 1000
      },
      embeddedElevation:
        elevPoints.length >= 2 && Number.isFinite(minEle)
          ? {
              points: elevPoints,
              minEle: Math.round(minEle),
              maxEle: Math.round(maxEle),
              gain: ascend,
              loss: descend
            }
          : null,
      engine: 'brouter'
    };
  }

  async function calculateRouteBRouter(waypoints, avoidSettings, avoidZones) {
    const lonlats = waypoints.map((w) => `${Number(w.lon).toFixed(6)},${Number(w.lat).toFixed(6)}`).join('|');
    const nogos = (avoidZones || [])
      .map((z) => `${Number(z.lon).toFixed(5)},${Number(z.lat).toFixed(5)},${Math.round(z.radiusKm * 1000)}`)
      .join('|');

    const callBrouter = async (profileId, altIdx = 0) => {
      const url = new URL(BROUTER_ROUTE_URL);
      url.searchParams.set('lonlats', lonlats);
      url.searchParams.set('profile', profileId);
      url.searchParams.set('alternativeidx', String(altIdx));
      url.searchParams.set('format', 'geojson');
      if (nogos) url.searchParams.set('nogos', nogos);

      const res = await fetch(url.toString());
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        return { ok: false, error: txt || `HTTP ${res.status}` };
      }
      const data = await res.json();
      return { ok: true, data };
    };

    let usedSoftFallback = false;
    let profileId = await getOrUploadBrouterProfile(avoidSettings, false);
    let res = await callBrouter(profileId, 0);

    // Pokud tvrdý zákaz (např. start/cíl v obci přímo na 3. třídě) neumožnil výjezd, přepneme na maximální penalizaci
    if (!res.ok) {
      const fallbackId = await getOrUploadBrouterProfile(avoidSettings, true);
      const fbRes = await callBrouter(fallbackId, 0);
      if (fbRes.ok) {
        res = fbRes;
        profileId = fallbackId;
        usedSoftFallback = true;
      }
    }

    if (!res.ok) {
      throw new Error(res.error || 'BRouter nenašel průjezdnou trasu.');
    }

    const routes = [parseBrouterFeature(res.data.features[0], waypoints)];

    // Zkusíme načíst i 1 alternativní trasu pro 2 body
    if (waypoints.length === 2) {
      try {
        const alt = await callBrouter(profileId, 1);
        if (alt.ok && alt.data?.features?.[0]) {
          routes.push(parseBrouterFeature(alt.data.features[0], waypoints));
        }
      } catch (_) {
        // Alternativa je volitelná
      }
    }

    return {
      routes,
      usedSoftFallback,
      engine: 'brouter'
    };
  }

  // ========== VALHALLA ROUTER (RYCHLÝ PRO DLOUHÉ 500KM+ TRASY A ZÁLOHA) ==========
  function buildAutoCostingOptions(avoidSettings, softFallback = false) {
    const rc = avoidSettings.roadClasses;
    const routeMode = avoidSettings.routeMode || 'fastest';
    const opts = {};

    if (!rc.motorway) {
      opts.use_highways = 0;
      if (!softFallback) opts.exclude_highways = true;
    } else {
      opts.use_highways = routeMode === 'economy' ? 0.65 : 1;
    }

    if (routeMode === 'shortest') {
      opts.shortest = true;
    } else if (routeMode === 'economy') {
      opts.use_distance = 0.5;
      opts.top_speed = 100;
    }

    if (avoidSettings.tolls === 'forbid') {
      opts.use_tolls = 0;
      if (!softFallback) opts.exclude_tolls = true;
    } else if (avoidSettings.tolls === 'avoid') {
      opts.use_tolls = 0;
    } else {
      opts.use_tolls = 1;
    }

    opts.exclude_unpaved = Boolean(avoidSettings.unpaved);
    opts.use_tracks = rc.tracks ? 0.5 : 0;

    if (avoidSettings.ferries) {
      opts.use_ferry = 0;
      if (!softFallback) opts.exclude_ferries = true;
    } else {
      opts.use_ferry = 0.5;
    }

    opts.use_living_streets = rc.local ? 0.15 : 0;
    if (!rc.unclassified || !rc.local) {
      opts.service_penalty = 60;
      opts.alley_factor = 4;
    }

    if (avoidSettings.tunnels && !softFallback) {
      opts.exclude_tunnels = true;
    }
    if (avoidSettings.bridges && !softFallback) {
      opts.exclude_bridges = true;
    }
    if (avoidSettings.borders) {
      opts.country_crossing_penalty = 3600;
    }

    return opts;
  }

  function parseValhallaTrip(trip) {
    const legs = [];
    const allCoords = [];
    const maneuvers = [];

    for (const leg of trip.legs || []) {
      const legCoords = decodePolyline6(leg.shape);
      legs.push({
        coords: legCoords,
        lengthKm: leg.summary.length,
        timeSec: leg.summary.time
      });

      for (let i = 0; i < legCoords.length; i++) {
        if (allCoords.length > 0 && i === 0) continue;
        allCoords.push(legCoords[i]);
      }

      for (const m of leg.maneuvers || []) {
        maneuvers.push({
          instruction: m.instruction,
          lengthKm: m.length,
          timeSec: m.time,
          streetNames: m.street_names || [],
          highway: Boolean(m.highway),
          toll: Boolean(m.toll),
          ferry: Boolean(m.ferry),
          rough: Boolean(m.rough)
        });
      }
    }

    const summary = trip.summary || {};
    return {
      coords: allCoords,
      legs,
      maneuvers,
      distanceKm: summary.length || 0,
      timeSec: summary.time || 0,
      hasHighway: Boolean(summary.has_highway),
      hasToll: Boolean(summary.has_toll),
      hasFerry: Boolean(summary.has_ferry),
      hasRough: maneuvers.some((m) => m.rough),
      roadBreakdownKm: null,
      embeddedElevation: null,
      engine: 'valhalla'
    };
  }

  async function calculateRouteValhalla(waypoints, avoidSettings, avoidZones) {
    const locations = waypoints.map((wp, idx) => ({
      lat: Number(wp.lat),
      lon: Number(wp.lon),
      type: (idx === 0 || idx === waypoints.length - 1) ? 'break' : 'break_through'
    }));

    const buildBody = (softFallback) => {
      const payload = {
        locations,
        costing: 'auto',
        costing_options: {
          auto: buildAutoCostingOptions(avoidSettings, softFallback)
        },
        directions_options: {
          units: 'kilometers',
          language: 'cs-CZ'
        }
      };

      if (waypoints.length === 2) {
        payload.alternates = 1;
      }

      if (avoidZones && avoidZones.length > 0) {
        payload.exclude_polygons = avoidZones.map((z) =>
          circleToPolygon(z.lat, z.lon, z.radiusKm)
        );
      }
      return payload;
    };

    const callValhalla = async (payload) => {
      const res = await fetch(VALHALLA_ROUTE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    };

    let usedSoftFallback = false;
    let response = await callValhalla(buildBody(false));

    const hasHardRule =
      !avoidSettings.roadClasses.motorway ||
      avoidSettings.tolls === 'forbid' ||
      avoidSettings.ferries ||
      avoidSettings.tunnels ||
      avoidSettings.bridges;

    if (!response.ok && hasHardRule) {
      const fallbackRes = await callValhalla(buildBody(true));
      if (fallbackRes.ok) {
        response = fallbackRes;
        usedSoftFallback = true;
      }
    }

    if (!response.ok) {
      const errMsg = response.data?.error || `Chyba routovací služby (HTTP ${response.status})`;
      throw new Error(errMsg);
    }

    const routes = [parseValhallaTrip(response.data.trip)];
    if (Array.isArray(response.data.alternates)) {
      for (const alt of response.data.alternates) {
        if (alt && alt.trip) {
          routes.push(parseValhallaTrip(alt.trip));
        }
      }
    }

    return {
      routes,
      usedSoftFallback,
      engine: 'valhalla'
    };
  }

  /**
   * Hlavní vstupní bod pro výpočet trasy (hybridní MapFactor engine):
   * - Na výletních a středních úsecích (max. přímá vzdálenost mezi body <= 190 km) použije přesný BRouter
   *   se všemi 9 třídami silnic, rychlostmi mimo/v obci a ★ prioritami (a rozpisem km podle tříd).
   * - Na velmi dlouhých přesunech (např. 475 km Alpy bez mezibodů) nebo při watchdogu BRouteru plynule
   *   přepne na rychlou Valhallu s namapovaným profilem, takže trasa vždy vyjde do sekundy.
   */
  async function calculateRoute(waypoints, avoidSettings, avoidZones) {
    let maxLegStraightKm = 0;
    for (let i = 1; i < waypoints.length; i++) {
      const d = haversineKm(
        [Number(waypoints[i - 1].lat), Number(waypoints[i - 1].lon)],
        [Number(waypoints[i].lat), Number(waypoints[i].lon)]
      );
      if (d > maxLegStraightKm) maxLegStraightKm = d;
    }

    // Pokud uživatel zakázal překročení hranic, Valhalla má nativní country_crossing_penalty
    const forceValhalla = Boolean(avoidSettings.borders) || maxLegStraightKm > 190;

    if (!forceValhalla) {
      try {
        return await calculateRouteBRouter(waypoints, avoidSettings, avoidZones);
      } catch (err) {
        // Při watchdogu / přetížení BRouteru automaticky přepneme na Valhallu
        const valRes = await calculateRouteValhalla(waypoints, avoidSettings, avoidZones);
        valRes.longRouteEngineNote = true;
        return valRes;
      }
    }

    const valRes = await calculateRouteValhalla(waypoints, avoidSettings, avoidZones);
    if (maxLegStraightKm > 190) {
      valRes.longRouteEngineNote = true;
    }
    return valRes;
  }

  /**
   * Výškový profil (u BRouteru už je přímo v trase; u Valhally volá /height).
   */
  async function fetchElevationProfile(coords, activeRoute = null) {
    if (activeRoute && activeRoute.embeddedElevation) {
      return activeRoute.embeddedElevation;
    }
    if (!coords || coords.length < 2) return null;

    const maxSamples = 80;
    const step = Math.max(1, Math.floor((coords.length - 1) / (maxSamples - 1)));
    const sampled = [];
    for (let i = 0; i < coords.length; i += step) {
      sampled.push({ lat: Number(coords[i][0].toFixed(5)), lon: Number(coords[i][1].toFixed(5)) });
    }
    const last = coords[coords.length - 1];
    const lastSample = sampled[sampled.length - 1];
    if (lastSample.lat !== Number(last[0].toFixed(5)) || lastSample.lon !== Number(last[1].toFixed(5))) {
      sampled.push({ lat: Number(last[0].toFixed(5)), lon: Number(last[1].toFixed(5)) });
    }

    const res = await fetch(VALHALLA_HEIGHT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ range: true, shape: sampled })
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data.range_height)) return null;

    const points = [];
    let minEle = Infinity;
    let maxEle = -Infinity;
    let gain = 0;
    let loss = 0;

    for (let i = 0; i < data.range_height.length; i++) {
      const [distM, eleM] = data.range_height[i];
      if (eleM == null) continue;
      const coord = sampled[i] || sampled[sampled.length - 1];
      points.push({ distKm: distM / 1000, ele: eleM, lat: coord.lat, lon: coord.lon });
      if (eleM < minEle) minEle = eleM;
      if (eleM > maxEle) maxEle = eleM;
      if (points.length > 1) {
        const diff = eleM - points[points.length - 2].ele;
        if (diff > 2) gain += diff;
        if (diff < -2) loss += Math.abs(diff);
      }
    }

    if (points.length < 2) return null;
    return {
      points,
      minEle: Math.round(minEle),
      maxEle: Math.round(maxEle),
      gain: Math.round(gain),
      loss: Math.round(loss)
    };
  }

  async function searchPlaces(query, biasCenter = { lat: 49.8175, lon: 15.473 }) {
    const q = (query || '').trim();
    if (q.length < 2) return [];

    const url = new URL(PHOTON_URL);
    url.searchParams.set('q', q);
    url.searchParams.set('limit', '6');
    url.searchParams.set('lat', String(biasCenter.lat));
    url.searchParams.set('lon', String(biasCenter.lon));

    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = await res.json();

    return (data.features || []).map((f) => {
      const p = f.properties || {};
      const [lon, lat] = f.geometry.coordinates;
      const mainName = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || 'Místo';
      const subParts = [];
      if (p.street && p.name && p.street !== p.name) {
        subParts.push([p.street, p.housenumber].filter(Boolean).join(' '));
      }
      if (p.city && p.city !== mainName) subParts.push(p.city);
      else if (p.district && p.district !== mainName) subParts.push(p.district);
      if (p.state && p.state !== p.city) subParts.push(p.state);
      if (p.country) subParts.push(p.country);

      const label = p.city && p.city !== mainName ? `${mainName}, ${p.city}` : mainName;
      return { name: mainName, sub: subParts.join(', '), label, lat, lon };
    });
  }

  async function reverseGeocode(lat, lon) {
    try {
      const url = `${PHOTON_REVERSE_URL}?lat=${lat}&lon=${lon}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('reverse failed');
      const data = await res.json();
      const f = data.features && data.features[0];
      if (!f) throw new Error('empty');
      const p = f.properties || {};
      const main = p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || p.village || p.town;
      const city = p.city || p.town || p.village;
      if (main && city && main !== city) return `${main}, ${city}`;
      if (main) return main;
      if (city) return city;
    } catch (_) {
      // fallback
    }
    return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  }

  async function findPoisAlongRoute(coords, categories) {
    if (!coords || coords.length < 2 || !categories.length) return [];

    const sampleCount = Math.min(12, coords.length);
    const sampled = [];
    for (let i = 0; i < sampleCount; i++) {
      const idx = Math.floor((i * (coords.length - 1)) / (sampleCount - 1));
      sampled.push(coords[idx]);
    }

    const aroundList = sampled.map((c) => `${c[0].toFixed(4)},${c[1].toFixed(4)}`).join(',');
    const radiusM = 2500;
    const parts = [];

    if (categories.includes('castle')) {
      parts.push(`nwr(around:${radiusM},${aroundList})["historic"~"castle|ruins|chateau"]["name"];`);
    }
    if (categories.includes('viewpoint')) {
      parts.push(`nwr(around:${radiusM},${aroundList})["tourism"="viewpoint"]["name"];`);
      parts.push(`nwr(around:${radiusM},${aroundList})["tower:type"="observation"]["name"];`);
    }
    if (categories.includes('nature')) {
      parts.push(`nwr(around:${radiusM},${aroundList})["natural"~"peak|cave_entrance|rock"]["name"];`);
      parts.push(`nwr(around:${radiusM},${aroundList})["waterway"="waterfall"]["name"];`);
    }
    if (categories.includes('parking')) {
      parts.push(`nwr(around:1200,${aroundList})["amenity"="parking"]["name"];`);
    }

    const query = `[out:json][timeout:18];(${parts.join('')});out center 45;`;
    const res = await fetch(`${OVERPASS_URL}?data=${encodeURIComponent(query)}`);
    if (!res.ok) throw new Error('Overpass API neodpovědělo (zkus to za chvilku).');

    const data = await res.json();
    const seen = new Set();
    const results = [];

    for (const el of data.elements || []) {
      const tags = el.tags || {};
      const name = tags.name;
      if (!name || seen.has(name.toLowerCase())) continue;
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (lat == null || lon == null) continue;
      seen.add(name.toLowerCase());

      let icon = '📍';
      let kind = 'Zajímavost';
      if (tags.historic === 'castle' || tags.historic === 'chateau') {
        icon = '🏰'; kind = 'Hrad / zámek';
      } else if (tags.historic === 'ruins') {
        icon = '🏛️'; kind = 'Zřícenina';
      } else if (tags['tower:type'] === 'observation') {
        icon = '🗼'; kind = 'Rozhledna';
      } else if (tags.tourism === 'viewpoint') {
        icon = '👀'; kind = 'Vyhlídka';
      } else if (tags.amenity === 'parking') {
        icon = '🅿️'; kind = 'Parkoviště';
      } else if (tags.waterway === 'waterfall') {
        icon = '💧'; kind = 'Vodopád';
      } else {
        icon = '⛰️'; kind = 'Příroda';
      }

      results.push({ name, kind, icon, lat, lon });
      if (results.length >= 35) break;
    }

    return results;
  }

  /**
   * Vyhledá veřejná parkoviště v okolí zadaného bodu (typicky cíle trasy) přes Overpass API.
   * Vrací pole parkovišť seřazené podle vzdálenosti od cíle (v metrech).
   */
  async function findParkingNear(lat, lon, radiusM = 1000) {
    const query = `[out:json][timeout:15];(nwr(around:${Math.round(radiusM)},${Number(lat).toFixed(5)},${Number(lon).toFixed(5)})["amenity"="parking"]["access"!~"private|no|residents|customers"]["parking"!="private"];);out center 60;`;
    const res = await fetch(`${OVERPASS_URL}?data=${encodeURIComponent(query)}`);
    if (!res.ok) {
      throw new Error(`Nepodařilo se načíst parkoviště (HTTP ${res.status}). Zkus to za okamžik.`);
    }

    const data = await res.json();
    const typeLabels = {
      surface: 'Venkovní',
      'multi-storey': 'Parkovací dům',
      underground: 'Podzemní',
      street_side: 'U silnice',
      rooftop: 'Střešní',
      carports: 'Kryté'
    };
    const surfaceLabels = {
      asphalt: 'Asfalt',
      paved: 'Zpevněné',
      concrete: 'Beton',
      paving_stones: 'Dlažba',
      cobblestone: 'Kostky',
      gravel: 'Štěrk',
      fine_gravel: 'Jemný štěrk',
      unpaved: 'Nezpevněné',
      dirt: 'Hlína',
      grass: 'Tráva'
    };

    const raw = [];
    for (const el of data.elements || []) {
      const tags = el.tags || {};
      // Vynecháme čistě autobusová / kamionová / moto / invalidní stání
      if (tags.motorcar === 'no' || tags.car === 'no') continue;
      if (tags.bus === 'only' || tags.hgv === 'only') continue;

      const pLat = el.lat ?? el.center?.lat;
      const pLon = el.lon ?? el.center?.lon;
      if (pLat == null || pLon == null) continue;

      const distM = Math.round(haversineKm([lat, lon], [pLat, pLon]) * 1000);
      const parkingType = typeLabels[tags.parking] || 'Parkoviště';
      const streetPart = tags['addr:street'] ? ` (${tags['addr:street']})` : '';
      const name = tags.name || `${parkingType}${streetPart}`;

      let feeStatus = 'unknown'; // 'free' | 'paid' | 'unknown'
      let feeText = '';
      if (tags.fee === 'no') {
        feeStatus = 'free';
        feeText = 'Zdarma';
      } else if (tags.fee === 'yes') {
        feeStatus = 'paid';
        feeText = 'Placené';
      } else if (tags.fee) {
        feeStatus = 'paid';
        feeText = `Placené (${tags.fee})`;
      }

      const capacity = tags.capacity && /^\d+$/.test(String(tags.capacity)) ? Number(tags.capacity) : null;
      const surface = surfaceLabels[tags.surface] || '';

      raw.push({
        id: `${el.type}_${el.id}`,
        name,
        typeLabel: parkingType,
        feeStatus,
        feeText,
        capacity,
        surface,
        maxstay: tags.maxstay || '',
        lat: pLat,
        lon: pLon,
        distM
      });
    }

    // Seřadíme od nejbližšího k cíli
    raw.sort((a, b) => a.distM - b.distM);

    // Lehká deduplikace bodů blíž než 20 m (často node + polygon téhož parkoviště)
    const deduped = [];
    for (const item of raw) {
      const dup = deduped.find(
        (existing) => haversineKm([existing.lat, existing.lon], [item.lat, item.lon]) < 0.02
      );
      if (!dup) {
        deduped.push(item);
      } else if (!dup.name.includes(' ') && item.name && item.name !== item.typeLabel) {
        // Ponecháme pojmenovanější variantu
        dup.name = item.name;
      }
      if (deduped.length >= 25) break;
    }

    return deduped;
  }

  /**
   * Vyhledá čerpací stanice podél vypočítané trasy (ve stylu Sygic):
   * - seřadí je přesně v pořadí jízdy podle kilometru od startu (`routeKm`),
   * - spočítá odstup od trasy (`detourM`) a úsek (`legIdx`) pro přesné vložení jako zastávky,
   * - vytěží značku, otevírací dobu (24/7) a dostupná paliva (Benzín, Nafta, LPG, CNG, AdBlue).
   */
  async function findFuelAlongRoute(route, maxDistM = 1000) {
    if (!route || !route.coords || route.coords.length < 2) return [];

    const coords = route.coords;
    // Předpočítáme kumulativní kilometry podél celé trasy
    const cumKm = [0];
    for (let i = 1; i < coords.length; i++) {
      cumKm.push(cumKm[i - 1] + haversineKm(coords[i - 1], coords[i]));
    }

    // Zjistíme rozsah indexů v `coords` pro každý `leg` (pro správné vložení zastávky)
    const legEndKm = [];
    let accLegKm = 0;
    for (const leg of route.legs || []) {
      accLegKm += leg.lengthKm || 0;
      legEndKm.push(accLegKm);
    }

    // Navzorkujeme až 35 rovnoměrných bodů pro Overpass around(radius, polyline)
    const sampleCount = Math.min(35, coords.length);
    const sampled = [];
    for (let i = 0; i < sampleCount; i++) {
      const idx = Math.floor((i * (coords.length - 1)) / (sampleCount - 1));
      sampled.push(coords[idx]);
    }

    const aroundList = sampled.map((c) => `${c[0].toFixed(4)},${c[1].toFixed(4)}`).join(',');
    // Mírná rezerva pro lomenou čáru při hrubším vzorkování na dlouhých trasách
    const queryRadiusM = Math.min(4000, Math.max(maxDistM + 350, 900));
    const query = `[out:json][timeout:18];(nwr(around:${Math.round(queryRadiusM)},${aroundList})["amenity"="fuel"]["access"!~"private|no|customers"];);out center 100;`;

    const res = await fetch(`${OVERPASS_URL}?data=${encodeURIComponent(query)}`);
    if (!res.ok) {
      throw new Error(`Nepodařilo se načíst čerpací stanice (HTTP ${res.status}). Zkus to za okamžik.`);
    }

    const data = await res.json();

    // Krok pro rychlé hledání nejbližšího bodu na polyline (u hustých tras)
    const stride = coords.length > 1500 ? Math.floor(coords.length / 800) : 1;
    const raw = [];

    for (const el of data.elements || []) {
      const tags = el.tags || {};
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (lat == null || lon == null) continue;

      // Najdeme nejbližší bod na celé trase
      let bestIdx = 0;
      let bestDistKm = Infinity;
      for (let i = 0; i < coords.length; i += stride) {
        const d = haversineKm([lat, lon], coords[i]);
        if (d < bestDistKm) {
          bestDistKm = d;
          bestIdx = i;
        }
      }
      // Zpřesníme v okolí bestIdx
      const fromI = Math.max(0, bestIdx - stride);
      const toI = Math.min(coords.length - 1, bestIdx + stride);
      for (let i = fromI; i <= toI; i++) {
        const d = haversineKm([lat, lon], coords[i]);
        if (d < bestDistKm) {
          bestDistKm = d;
          bestIdx = i;
        }
      }

      const detourM = Math.round(bestDistKm * 1000);
      if (detourM > maxDistM) continue;

      const routeKm = cumKm[bestIdx];
      let legIdx = 0;
      for (let l = 0; l < legEndKm.length; l++) {
        if (routeKm <= legEndKm[l] + 0.05) {
          legIdx = l;
          break;
        }
        legIdx = l;
      }

      const brand = tags.brand || '';
      const rawName = tags.name || brand || tags.operator || 'Čerpací stanice';
      const city = tags['addr:city'] || '';
      const displayName =
        brand && !rawName.toLowerCase().includes(brand.toLowerCase())
          ? `${brand} — ${rawName}`
          : city && !rawName.toLowerCase().includes(city.toLowerCase())
          ? `${rawName} (${city})`
          : rawName;

      const hours = tags.opening_hours || '';
      const is247 = /24\/7/i.test(hours);

      const hasPetrol =
        tags['fuel:octane_95'] === 'yes' ||
        tags['fuel:octane_98'] === 'yes' ||
        tags['fuel:e10'] === 'yes' ||
        tags['fuel:e5'] === 'yes';
      const hasDiesel = tags['fuel:diesel'] === 'yes' || tags['fuel:HGV_diesel'] === 'yes';
      const hasLpg = tags['fuel:lpg'] === 'yes';
      const hasCng = tags['fuel:cng'] === 'yes';
      const hasAdblue = tags['fuel:adblue'] === 'yes';

      raw.push({
        id: `${el.type}_${el.id}`,
        name: displayName,
        brand,
        hours,
        is247,
        fuels: {
          petrol: hasPetrol,
          diesel: hasDiesel,
          lpg: hasLpg,
          cng: hasCng,
          adblue: hasAdblue
        },
        lat,
        lon,
        routeKm,
        detourM,
        legIdx
      });
    }

    // Seřadíme v pořadí jízdy od startu k cíli
    raw.sort((a, b) => a.routeKm - b.routeKm || a.detourM - b.detourM);

    // Deduplikace (např. budova + stojan téže čerpačky do 45 m)
    const deduped = [];
    for (const item of raw) {
      const dup = deduped.find(
        (ex) => haversineKm([ex.lat, ex.lon], [item.lat, item.lon]) < 0.045
      );
      if (!dup) {
        deduped.push(item);
      } else {
        // Sloučíme dostupná paliva a 24/7 z duplicitního prvku
        dup.is247 = dup.is247 || item.is247;
        dup.fuels.petrol = dup.fuels.petrol || item.fuels.petrol;
        dup.fuels.diesel = dup.fuels.diesel || item.fuels.diesel;
        dup.fuels.lpg = dup.fuels.lpg || item.fuels.lpg;
        dup.fuels.cng = dup.fuels.cng || item.fuels.cng;
        dup.fuels.adblue = dup.fuels.adblue || item.fuels.adblue;
        if (!dup.hours && item.hours) dup.hours = item.hours;
      }
      if (deduped.length >= 45) break;
    }

    return deduped;
  }

  /**
   * Vypočítá ideální kilometry přestávek na trase pro zadaný interval (např. každých 180 / 200 km).
   * Rovnoměrně rozdělí trasu na úseky tak, aby žádný úsek nepřekročil interval (pokud je trasa delší než 80 km).
   */
  function computeBreakTargets(totalKm, intervalKm = 200) {
    if (totalKm < 80) return [];
    const segments = Math.max(2, Math.ceil(totalKm / intervalKm));
    const step = totalKm / segments;
    const targets = [];
    for (let i = 1; i < segments; i++) {
      targets.push({
        slot: i,
        targetKm: step * i
      });
    }
    return targets;
  }

  /**
   * Vyhledá místa pro přestávku na kávu podél dlouhé trasy (McDonald's / McCafé, dálniční odpočívadla, kavárny).
   * Automaticky určí doporučené přestávky (Přestávka 1, 2, ...) podle intervalu km a odhadovaného času jízdy.
   */
  async function findBreakStopsAlongRoute(route, options = {}) {
    if (!route || !route.coords || route.coords.length < 2) {
      return { stops: [], targets: [], recommended: [] };
    }

    const type = options.type || 'mcdonalds'; // 'mcdonalds' | 'services' | 'cafe' | 'mcd_services'
    const intervalKm = Number(options.intervalKm || 200);
    const maxDetourM = Number(options.maxDetourM || 2500);
    const coords = route.coords;

    // Kumulativní km podél celé trasy
    const cumKm = [0];
    for (let i = 1; i < coords.length; i++) {
      cumKm.push(cumKm[i - 1] + haversineKm(coords[i - 1], coords[i]));
    }
    const totalKm = cumKm[cumKm.length - 1] || route.distanceKm || 1;
    const totalTimeSec = route.timeSec || 0;

    // Rozsah jednotlivých úseků (legs) pro správné vložení bodu do trasy
    const legEndKm = [];
    let accLegKm = 0;
    for (const leg of route.legs || []) {
      accLegKm += leg.lengthKm || 0;
      legEndKm.push(accLegKm);
    }

    const targets = computeBreakTargets(totalKm, intervalKm);

    // Pro McDonald's a dálniční odpočívadla prohledáme celou trasu (jsou řídké a rychlé).
    // Pro obecné kavárny cílíme do oken ±30 km kolem doporučených přestávek, aby dotaz na 500 km byl bleskový.
    let sampled = [];
    if (type === 'cafe' && targets.length > 0) {
      const windowKm = Math.min(35, Math.max(15, intervalKm * 0.22));
      for (const t of targets) {
        const minK = Math.max(10, t.targetKm - windowKm);
        const maxK = Math.min(totalKm - 10, t.targetKm + windowKm);
        const windowCoords = [];
        for (let i = 0; i < coords.length; i++) {
          if (cumKm[i] >= minK && cumKm[i] <= maxK) windowCoords.push(coords[i]);
        }
        const pickN = Math.min(10, windowCoords.length);
        for (let k = 0; k < pickN; k++) {
          const idx = Math.floor((k * (windowCoords.length - 1)) / Math.max(1, pickN - 1));
          sampled.push(windowCoords[idx]);
        }
      }
    }
    if (!sampled.length) {
      const sampleCount = Math.min(45, coords.length);
      for (let i = 0; i < sampleCount; i++) {
        const idx = Math.floor((i * (coords.length - 1)) / Math.max(1, sampleCount - 1));
        sampled.push(coords[idx]);
      }
    }

    const aroundStr = sampled.map((c) => `${c[0].toFixed(4)},${c[1].toFixed(4)}`).join(',');
    const queryRadiusM = Math.min(4500, Math.max(maxDetourM + 600, 1800));
    const parts = [];

    if (type === 'mcdonalds' || type === 'mcd_services') {
      parts.push(`nwr(around:${queryRadiusM},${aroundStr})["brand"~"McDonald",i];`);
      parts.push(`nwr(around:${queryRadiusM},${aroundStr})["name"~"McDonald|McCafé|McCafe",i];`);
    }
    if (type === 'services' || type === 'mcd_services') {
      parts.push(`nwr(around:${Math.min(2000, queryRadiusM)},${aroundStr})["highway"="services"];`);
      parts.push(`nwr(around:${Math.min(1500, queryRadiusM)},${aroundStr})["highway"="rest_area"]["name"];`);
    }
    if (type === 'cafe') {
      parts.push(`nwr(around:${Math.min(2000, queryRadiusM)},${aroundStr})["amenity"="cafe"]["name"];`);
    }

    const query = `[out:json][timeout:22];(${parts.join('')});out center 120;`;
    const res = await fetch(`${OVERPASS_URL}?data=${encodeURIComponent(query)}`);
    if (!res.ok) {
      throw new Error(`Nepodařilo se načíst místa pro přestávku (HTTP ${res.status}). Zkus to za okamžik.`);
    }

    const data = await res.json();
    const stride = coords.length > 1500 ? Math.floor(coords.length / 800) : 1;
    const raw = [];

    for (const el of data.elements || []) {
      const tags = el.tags || {};
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (lat == null || lon == null) continue;

      let bestIdx = 0;
      let bestDistKm = Infinity;
      for (let i = 0; i < coords.length; i += stride) {
        const d = haversineKm([lat, lon], coords[i]);
        if (d < bestDistKm) {
          bestDistKm = d;
          bestIdx = i;
        }
      }
      const fromI = Math.max(0, bestIdx - stride);
      const toI = Math.min(coords.length - 1, bestIdx + stride);
      for (let i = fromI; i <= toI; i++) {
        const d = haversineKm([lat, lon], coords[i]);
        if (d < bestDistKm) {
          bestDistKm = d;
          bestIdx = i;
        }
      }

      const detourM = Math.round(bestDistKm * 1000);
      if (detourM > maxDetourM) continue;

      const routeKm = cumKm[bestIdx];
      const estTimeSec = totalKm > 0 ? Math.round((routeKm / totalKm) * totalTimeSec) : 0;

      let legIdx = 0;
      for (let l = 0; l < legEndKm.length; l++) {
        if (routeKm <= legEndKm[l] + 0.05) {
          legIdx = l;
          break;
        }
        legIdx = l;
      }

      const isMcd =
        /mcdonald|mccaf/i.test(tags.brand || '') || /mcdonald|mccaf/i.test(tags.name || '');
      const isService = tags.highway === 'services' || tags.highway === 'rest_area';
      const kind = isMcd ? 'mcdonalds' : isService ? 'services' : 'cafe';

      const baseName = tags.name || (isMcd ? "McDonald's" : isService ? 'Odpočívadlo' : 'Kavárna');
      const locExtra = tags['addr:city'] || tags['addr:town'] || tags['addr:street'] || '';
      const displayName =
        locExtra && !baseName.toLowerCase().includes(locExtra.toLowerCase())
          ? `${baseName} — ${locExtra}`
          : baseName;

      const hours = tags.opening_hours || '';
      const is247 = /24\/7/i.test(hours);
      const hasDriveThru = tags.drive_through === 'yes';
      const hasMcCafe =
        /mccaf/i.test(tags.name || '') ||
        /mccaf/i.test(tags.description || '') ||
        tags.cuisine?.toLowerCase().includes('coffee') ||
        tags['brand:wikidata'] === 'Q4518061';

      raw.push({
        id: `${el.type}_${el.id}`,
        name: displayName,
        baseName,
        city: tags['addr:city'] || '',
        kind,
        hours,
        is247,
        hasDriveThru,
        hasMcCafe,
        lat,
        lon,
        routeKm,
        estTimeSec,
        detourM,
        legIdx,
        recommendedSlot: null
      });
    }

    raw.sort((a, b) => a.routeKm - b.routeKm || a.detourM - b.detourM);

    // Deduplikace (budova + drive-thru / McCafé u téže pobočky do 120 m)
    const deduped = [];
    for (const item of raw) {
      const dup = deduped.find(
        (ex) => ex.kind === item.kind && haversineKm([ex.lat, ex.lon], [item.lat, item.lon]) < 0.12
      );
      if (!dup) {
        deduped.push(item);
      } else {
        dup.is247 = dup.is247 || item.is247;
        dup.hasDriveThru = dup.hasDriveThru || item.hasDriveThru;
        dup.hasMcCafe = dup.hasMcCafe || item.hasMcCafe;
        if (!dup.hours && item.hours) dup.hours = item.hours;
        if (item.city && !dup.city) {
          dup.city = item.city;
          dup.name = item.name;
        }
        if (item.detourM < dup.detourM) {
          dup.detourM = item.detourM;
          dup.lat = item.lat;
          dup.lon = item.lon;
        }
      }
    }

    // Pro každý ideální bod přestávky vybereme nejlepší doporučenou zastávku v okně ±45 km
    const recommended = [];
    const maxWindowKm = Math.max(35, intervalKm * 0.32);

    for (const target of targets) {
      let best = null;
      let bestScore = Infinity;

      for (const st of deduped) {
        // Ignorujeme místa v těsné blízkosti startu nebo cíle (prvních/posledních 20 km u dlouhých tras)
        if (totalKm > 120 && (st.routeKm < 20 || st.routeKm > totalKm - 20)) continue;
        const deltaKm = Math.abs(st.routeKm - target.targetKm);
        if (deltaKm > maxWindowKm) continue;
        if (recommended.some((r) => r.id === st.id)) continue;

        // Skóre: preference malé odchylky od ideálního km + malá zajížďka + bonus pro McDonald's & Drive-Thru
        const detourPenalty = (st.detourM / 1000) * 14;
        const brandBonus = st.kind === 'mcdonalds' ? -5 : 0;
        const driveBonus = st.hasDriveThru ? -3 : 0;
        const score = deltaKm + detourPenalty + brandBonus + driveBonus;

        if (score < bestScore) {
          bestScore = score;
          best = st;
        }
      }

      if (best) {
        best.recommendedSlot = target.slot;
        recommended.push(best);
      }
    }

    return {
      stops: deduped.slice(0, 60),
      targets,
      recommended
    };
  }

  /**
   * Stáhne živé dopravní incidenty (uzavírky, práce na silnici, nehody, kolony) podél celé trasy
   * přes TomTom Traffic Incidents API v5 (automaticky dělí dlouhé 500km trasy na menší bboxy pod limit 10 000 km²).
   */
  async function findTrafficIncidentsAlongRoute(route, apiKey, maxDistM = 350) {
    if (!apiKey) {
      throw new Error('Chybí TomTom API klíč. Zadej ho v záložce Výlety → Živá doprava (TomTom) nebo v config.local.js.');
    }
    if (!route || !route.coords || route.coords.length < 2) return [];

    const coords = route.coords;
    const cumKm = [0];
    for (let i = 1; i < coords.length; i++) {
      cumKm.push(cumKm[i - 1] + haversineKm(coords[i - 1], coords[i]));
    }
    const totalKm = cumKm[cumKm.length - 1] || 1;

    // Rozdělíme trasu na segmenty po max ~55 km, každý bbox s rezervou ~0.04° (~4 km) -> bezpečně pod 10 000 km²
    const segCount = Math.max(1, Math.min(12, Math.ceil(totalKm / 55)));
    const bboxes = [];
    for (let s = 0; s < segCount; s++) {
      const fromI = Math.floor((s * coords.length) / segCount);
      const toI = Math.min(coords.length - 1, Math.floor(((s + 1) * coords.length) / segCount));
      let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
      for (let i = fromI; i <= toI; i++) {
        const [lat, lon] = coords[i];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
      }
      const pad = 0.035;
      bboxes.push(
        `${(minLon - pad).toFixed(5)},${(minLat - pad).toFixed(5)},${(maxLon + pad).toFixed(5)},${(maxLat + pad).toFixed(5)}`
      );
    }

    const fields =
      '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code},from,to,length,delay,roadNumbers}}}';

    const responses = await Promise.all(
      bboxes.map(async (bbox) => {
        const url =
          `https://api.tomtom.com/traffic/services/5/incidentDetails` +
          `?key=${encodeURIComponent(apiKey)}` +
          `&bbox=${encodeURIComponent(bbox)}` +
          `&fields=${encodeURIComponent(fields)}` +
          `&language=cs-CZ&timeValidityFilter=present`;
        const res = await fetch(url);
        if (res.status === 401 || res.status === 403) {
          throw new Error('Neplatný TomTom API klíč (HTTP ' + res.status + '). Zkontroluj klíč v nastavení.');
        }
        if (!res.ok) return [];
        const json = await res.json();
        return Array.isArray(json.incidents) ? json.incidents : [];
      })
    );

    const categoryMeta = {
      8: { kind: 'closure', icon: '⛔', label: 'Uzavírka silnice', severity: 3 },
      1: { kind: 'accident', icon: '💥', label: 'Nehoda', severity: 3 },
      7: { kind: 'lane', icon: '🚧', label: 'Uzavřený pruh', severity: 2 },
      9: { kind: 'roadworks', icon: '🚧', label: 'Práce na silnici', severity: 2 },
      6: { kind: 'jam', icon: '🚗', label: 'Kolona / zácpa', severity: 2 },
      11: { kind: 'closure', icon: '🌊', label: 'Záplava / omezení', severity: 3 },
      3: { kind: 'danger', icon: '⚠️', label: 'Nebezpečí na silnici', severity: 2 },
      5: { kind: 'danger', icon: '❄️', label: 'Náledí', severity: 2 },
      14: { kind: 'danger', icon: '🔧', label: 'Porouchané vozidlo', severity: 1 }
    };

    const stride = coords.length > 1500 ? Math.floor(coords.length / 800) : 1;
    const seenIds = new Set();
    const incidents = [];

    for (const batch of responses) {
      for (const feat of batch) {
        const props = feat.properties || {};
        const geom = feat.geometry || {};
        const id = props.id || JSON.stringify(geom.coordinates?.[0] || Math.random());
        if (seenIds.has(id)) continue;

        // Získáme středový bod incidentu + případnou polylinu
        let midLat = null;
        let midLon = null;
        let lineLatLngs = null;
        if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
          midLon = geom.coordinates[0];
          midLat = geom.coordinates[1];
        } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates) && geom.coordinates.length) {
          lineLatLngs = geom.coordinates.map((c) => [c[1], c[0]]);
          const mid = geom.coordinates[Math.floor(geom.coordinates.length / 2)];
          midLon = mid[0];
          midLat = mid[1];
        }
        if (midLat == null || midLon == null) continue;

        // Najdeme nejbližší bod na naší trase
        let bestIdx = 0;
        let bestDistKm = Infinity;
        for (let i = 0; i < coords.length; i += stride) {
          const d = haversineKm([midLat, midLon], coords[i]);
          if (d < bestDistKm) {
            bestDistKm = d;
            bestIdx = i;
          }
        }
        const fromI = Math.max(0, bestIdx - stride);
        const toI = Math.min(coords.length - 1, bestIdx + stride);
        for (let i = fromI; i <= toI; i++) {
          const d = haversineKm([midLat, midLon], coords[i]);
          if (d < bestDistKm) {
            bestDistKm = d;
            bestIdx = i;
          }
        }

        const distM = Math.round(bestDistKm * 1000);
        if (distM > maxDistM) continue;

        seenIds.add(id);
        const cat = categoryMeta[props.iconCategory] || {
          kind: 'other',
          icon: '⚠️',
          label: 'Dopravní omezení',
          severity: 1
        };

        const eventDesc = (props.events || []).map((e) => e.description).filter(Boolean).join('; ');
        const roadNum = (props.roadNumbers || []).join(', ');
        const delayMin = props.delay ? Math.round(props.delay / 60) : 0;
        const lengthM = Math.round(props.length || 0);
        // Doporučený poloměr zakázané zóny pro objetí uzavírky
        const avoidRadiusKm = Math.max(0.5, Math.min(2.5, Number(((lengthM / 2000) + 0.4).toFixed(1))));

        incidents.push({
          id,
          kind: cat.kind,
          icon: cat.icon,
          label: cat.label,
          severity: cat.severity,
          description: eventDesc || cat.label,
          from: props.from || '',
          to: props.to || '',
          roadNum,
          delayMin,
          lengthM,
          avoidRadiusKm,
          lat: midLat,
          lon: midLon,
          lineLatLngs,
          routeKm: cumKm[bestIdx],
          distM
        });
      }
    }

    incidents.sort((a, b) => a.routeKm - b.routeKm);
    return incidents;
  }

  global.RoutingEngine = {
    calculateRoute,
    fetchElevationProfile,
    searchPlaces,
    reverseGeocode,
    findPoisAlongRoute,
    findParkingNear,
    findFuelAlongRoute,
    findBreakStopsAlongRoute,
    findTrafficIncidentsAlongRoute,
    circleToPolygon
  };
})(window);
