/**
 * export.js — Export dat pro Sygic (GPX 1.1) a přímé odkazy + QR pro Mapy.com
 */
(function (global) {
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

  /**
   * Vybere mezilehlé průjezdní (shaping) body tak, aby zůstaly zachovány uživatelské zastávky
   * a mezi nimi byly rovnoměrně podle vzdálenosti vloženy tvarovací body z vypočítané trasy.
   */
  function getExportViaPoints(waypoints, route, mode, maxViaCount = 10) {
    if (!waypoints || waypoints.length < 2) return [];
    const userVia = waypoints.slice(1, -1).map((w) => ({
      lat: Number(w.lat),
      lon: Number(w.lon),
      name: w.label || 'Zastávka',
      isUser: true
    }));

    if (mode !== 'exact' || !route || !route.legs || route.legs.length === 0) {
      return userVia.slice(0, maxViaCount);
    }

    const extraBudget = Math.max(0, maxViaCount - userVia.length);
    if (extraBudget === 0) {
      return userVia.slice(0, maxViaCount);
    }

    const totalLen = route.legs.reduce((acc, l) => acc + (l.lengthKm || 0), 0) || 1;
    const combined = [];

    const perLegCounts = route.legs.map((leg) =>
      Math.floor((extraBudget * (leg.lengthKm || 0)) / totalLen)
    );
    let assigned = perLegCounts.reduce((a, b) => a + b, 0);
    const order = route.legs
      .map((l, i) => ({ i, len: l.lengthKm || 0 }))
      .sort((a, b) => b.len - a.len);
    for (let k = 0; assigned < extraBudget && k < order.length; k++) {
      perLegCounts[order[k].i]++;
      assigned++;
    }

    for (let legIdx = 0; legIdx < route.legs.length; legIdx++) {
      const leg = route.legs[legIdx];
      const count = perLegCounts[legIdx];
      if (count > 0 && leg.coords && leg.coords.length > 4) {
        const cum = [0];
        for (let i = 1; i < leg.coords.length; i++) {
          cum.push(cum[i - 1] + haversineKm(leg.coords[i - 1], leg.coords[i]));
        }
        const legTotal = cum[cum.length - 1];
        for (let s = 1; s <= count; s++) {
          const targetDist = (legTotal * s) / (count + 1);
          let bestIdx = 1;
          for (let i = 1; i < cum.length - 1; i++) {
            if (cum[i] >= targetDist) {
              bestIdx = i;
              break;
            }
          }
          const pt = leg.coords[bestIdx];
          combined.push({
            lat: Number(pt[0].toFixed(5)),
            lon: Number(pt[1].toFixed(5)),
            name: `Průjezdní bod ${combined.length + 1}`,
            isUser: false
          });
        }
      }

      if (legIdx < userVia.length) {
        combined.push(userVia[legIdx]);
      }
    }

    return combined.slice(0, maxViaCount);
  }

  /**
   * Sestaví oficiální URL pro Mapy.com (/fnc/v1/route).
   * Mapy.com používá pořadí lon,lat a max 15 průjezdních bodů v waypoints.
   */
  function buildMapyUrl(waypoints, route, options = {}) {
    if (!waypoints || waypoints.length < 2) return '#';
    const start = waypoints[0];
    const end = waypoints[waypoints.length - 1];
    const maxVia = Math.min(15, Number(options.maxVia || 10));
    const viaPoints = getExportViaPoints(waypoints, route, options.mode || 'exact', maxVia);

    const fmt = (p) => `${Number(p.lon).toFixed(5)},${Number(p.lat).toFixed(5)}`;
    const params = new URLSearchParams();
    params.set('mapset', options.mapset || 'basic');
    params.set('start', fmt(start));
    params.set('end', fmt(end));
    params.set('routeType', options.routeType || 'car_fast');

    if (viaPoints.length > 0) {
      params.set('waypoints', viaPoints.map(fmt).join(';'));
    }
    if (options.navigate) {
      params.set('navigate', 'true');
    }

    return `https://mapy.com/fnc/v1/route?${params.toString()}`;
  }

  /**
   * Sestaví oficiální URL pro Google Maps Directions API v1 (celá trasa až s 9 průjezdními body).
   * Google Maps používá pořadí lat,lon a oddělovač '|' v parametru waypoints.
   */
  function buildGoogleMapsUrl(waypoints, route, options = {}) {
    if (!waypoints || waypoints.length < 2) return '#';
    const start = waypoints[0];
    const end = waypoints[waypoints.length - 1];
    // Google Maps mobilní aplikace spolehlivě podporuje max. 9 průjezdních bodů (waypoints)
    const maxVia = Math.min(9, Number(options.maxVia || 9));
    const viaPoints = getExportViaPoints(waypoints, route, options.mode || 'exact', maxVia);

    const fmt = (p) => `${Number(p.lat).toFixed(5)},${Number(p.lon).toFixed(5)}`;
    const params = new URLSearchParams();
    params.set('api', '1');
    params.set('origin', fmt(start));
    params.set('destination', fmt(end));
    params.set('travelmode', 'driving');

    if (viaPoints.length > 0) {
      params.set('waypoints', viaPoints.map(fmt).join('|'));
    }
    if (options.navigate) {
      params.set('dir_action', 'navigate');
    }

    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  /**
   * Sestaví oficiální URL pro Apple Mapy (/directions) s podporou více průjezdních bodů (waypoint=...).
   * Apple Mapy podporují celkem až 15 bodů na trase (start + až 13 mezibodů + cíl), pořadí lat,lon.
   */
  function buildAppleMapsUrl(waypoints, route, options = {}) {
    if (!waypoints || waypoints.length < 2) return '#';
    const start = waypoints[0];
    const end = waypoints[waypoints.length - 1];
    const maxVia = Math.min(13, Number(options.maxVia || 10));
    const viaPoints = getExportViaPoints(waypoints, route, options.mode || 'exact', maxVia);

    const fmt = (p) => `${Number(p.lat).toFixed(5)},${Number(p.lon).toFixed(5)}`;
    const params = new URLSearchParams();
    params.set('source', fmt(start));
    params.set('destination', fmt(end));
    for (const vp of viaPoints) {
      params.append('waypoint', fmt(vp));
    }
    params.set('mode', 'driving');

    return `https://maps.apple.com/directions?${params.toString()}`;
  }

  function escapeXml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  /**
   * Vygeneruje čistý GPX 1.1 soubor pro import do Sygic GPS Navigation i Mapy.com.
   */
  function buildGpxXml(waypoints, route, elevation, options = {}) {
    const includeWpt = options.includeWpt !== false;
    const includeRte = options.includeRte !== false;
    const includeTrk = options.includeTrk !== false;
    const tripName =
      options.tripName ||
      `${waypoints[0]?.label || 'Start'} – ${waypoints[waypoints.length - 1]?.label || 'Cíl'}`;
    const nowIso = new Date().toISOString();

    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Vyletnik V3 (Sygic GPX &amp; Mapy.com)" xmlns="http://www.topografix.com/GPX/1/1">',
      '  <metadata>',
      `    <name>${escapeXml(tripName)}</name>`,
      '    <desc>Výletní trasa autem naplánovaná v aplikaci Výletník</desc>',
      `    <time>${nowIso}</time>`,
      '  </metadata>'
    ];

    if (includeWpt) {
      waypoints.forEach((wp, idx) => {
        const defaultName =
          idx === 0 ? 'Start' : idx === waypoints.length - 1 ? 'Cíl' : `Zastávka ${idx}`;
        lines.push(`  <wpt lat="${Number(wp.lat).toFixed(6)}" lon="${Number(wp.lon).toFixed(6)}">`);
        lines.push(`    <name>${escapeXml(wp.label || defaultName)}</name>`);
        lines.push('  </wpt>');
      });
    }

    if (includeRte) {
      const viaPoints = getExportViaPoints(
        waypoints,
        route,
        options.mode || 'exact',
        Math.min(25, Number(options.maxVia || 12))
      );
      const rtePoints = [
        { lat: waypoints[0].lat, lon: waypoints[0].lon, name: waypoints[0].label || 'Start' },
        ...viaPoints,
        {
          lat: waypoints[waypoints.length - 1].lat,
          lon: waypoints[waypoints.length - 1].lon,
          name: waypoints[waypoints.length - 1].label || 'Cíl'
        }
      ];
      lines.push('  <rte>');
      lines.push(`    <name>${escapeXml(tripName)}</name>`);
      rtePoints.forEach((pt, i) => {
        lines.push(`    <rtept lat="${Number(pt.lat).toFixed(6)}" lon="${Number(pt.lon).toFixed(6)}">`);
        lines.push(`      <name>${escapeXml(pt.name || `Bod ${i + 1}`)}</name>`);
        lines.push('    </rtept>');
      });
      lines.push('  </rte>');
    }

    if (includeTrk && route && route.coords && route.coords.length > 0) {
      lines.push('  <trk>');
      lines.push(`    <name>${escapeXml(tripName)}</name>`);
      lines.push('    <trkseg>');

      const elevPts =
        elevation && elevation.points && elevation.points.length >= 2 ? elevation.points : null;
      const totalPts = route.coords.length;

      for (let i = 0; i < totalPts; i++) {
        const [lat, lon] = route.coords[i];
        if (elevPts) {
          const ratio = i / Math.max(1, totalPts - 1);
          const eIdx = Math.min(elevPts.length - 1, Math.round(ratio * (elevPts.length - 1)));
          const ele = Math.round(elevPts[eIdx].ele);
          lines.push(`      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele}</ele></trkpt>`);
        } else {
          lines.push(`      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}" />`);
        }
      }

      lines.push('    </trkseg>');
      lines.push('  </trk>');
    }

    lines.push('</gpx>');
    return lines.join('\n');
  }

  function downloadGpx(filename, xmlContent) {
    const blob = new Blob([xmlContent], { type: 'application/gpx+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.gpx') ? filename : `${filename}.gpx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function renderQrSvg(containerEl, text) {
    if (!containerEl) return;
    if (typeof global.qrcode !== 'function' || !text || text === '#') {
      containerEl.innerHTML = '<span style="font-size:11px;color:#64748b;">QR nedostupný</span>';
      return;
    }
    try {
      const qr = global.qrcode(0, text.length > 260 ? 'L' : 'M');
      qr.addData(text);
      qr.make();
      containerEl.innerHTML = qr.createSvgTag({ scalable: true, margin: 1 });
    } catch (_) {
      containerEl.innerHTML = '<span style="font-size:11px;color:#dc2626;">URL příliš dlouhá pro QR</span>';
    }
  }

  global.RouteExporter = {
    getExportViaPoints,
    buildMapyUrl,
    buildGoogleMapsUrl,
    buildAppleMapsUrl,
    buildGpxXml,
    downloadGpx,
    renderQrSvg
  };
})(window);
