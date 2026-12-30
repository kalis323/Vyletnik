/**
 * app.js — Hlavní aplikační logika Výletníku (plánovač výletů autem pro Sygic & Mapy.com)
 */
(function () {
  const STORAGE_TRIPS_KEY = 'vyletnik_saved_trips_v1';
  const STORAGE_MAPY_KEY = 'vyletnik_mapy_apikey_v1';
  const STORAGE_TOMTOM_KEY = 'vyletnik_tomtom_apikey_v1';
  const STORAGE_ROADS_KEY = 'vyletnik_road_settings_v2';

  function getTomTomApiKey() {
    const local = (localStorage.getItem(STORAGE_TOMTOM_KEY) || '').trim();
    if (local) return local;
    const priv = window.VYLETNIK_PRIVATE_CONFIG && window.VYLETNIK_PRIVATE_CONFIG.tomtomApiKey;
    return (priv || '').trim();
  }

  function getMapyApiKey() {
    const local = (localStorage.getItem(STORAGE_MAPY_KEY) || '').trim();
    if (local) return local;
    const priv = window.VYLETNIK_PRIVATE_CONFIG && window.VYLETNIK_PRIVATE_CONFIG.mapyApiKey;
    return (priv || '').trim();
  }

  const ROAD_CLASS_META = [
    { key: 'motorway', name: 'Dálnice', desc: 'Dálnice a rychlostní tahy (D1, D5, …)' },
    { key: 'primary', name: 'Silnice 1. třídy', desc: 'Hlavní meziměstské silnice' },
    { key: 'secondary', name: 'Silnice 2. třídy', desc: 'Regionální silnice spojující města' },
    { key: 'tertiary', name: 'Okresní silnice', desc: 'Spojnice mezi obcemi (tertiary)' },
    { key: 'unclassified', name: 'Silnice 3. třídy', desc: 'Menší venkovské a vedlejší spojky' },
    { key: 'main_street', name: 'Ulice hlavní', desc: 'Hlavní průjezdní ulice ve městech' },
    { key: 'street', name: 'Ulice', desc: 'Běžné městské a obecní ulice' },
    { key: 'local', name: 'Malé lokální silnice', desc: 'Obytné zóny, příjezdové a servisní uličky' },
    { key: 'tracks', name: 'Cesty a stezky', desc: 'Polní, lesní a nezpevněné cesty' }
  ];

  const MODE_LABELS = {
    fastest: 'Nejrychlejší',
    shortest: 'Nejkratší',
    economy: 'Ekonomy',
    alpy: 'Alpy'
  };

  const DEFAULT_AVOID = {
    routeMode: 'fastest',
    roadClasses: {
      motorway: true,
      primary: true,
      secondary: true,
      tertiary: true,
      unclassified: false,
      main_street: true,
      street: true,
      local: true,
      tracks: false
    },
    tolls: 'allow',
    unpaved: true,
    ferries: true,
    tunnels: false,
    bridges: false,
    borders: false
  };

  const ALPY_ROADS_CONFIG = {
    roadClasses: {
      motorway: true,
      primary: true,
      secondary: true,
      tertiary: true,
      unclassified: false,
      main_street: true,
      street: true,
      local: true,
      tracks: false
    },
    tolls: 'allow',
    unpaved: true,
    ferries: true
  };

  function cloneAvoid(src) {
    return {
      ...DEFAULT_AVOID,
      ...(src || {}),
      roadClasses: {
        ...DEFAULT_AVOID.roadClasses,
        ...((src && src.roadClasses) || {})
      }
    };
  }

  function loadStoredAvoid() {
    try {
      const raw = localStorage.getItem(STORAGE_ROADS_KEY);
      if (raw) return cloneAvoid(JSON.parse(raw));
    } catch (_) {
      // ignore
    }
    return cloneAvoid(DEFAULT_AVOID);
  }

  function persistAvoidSettings() {
    try {
      localStorage.setItem(STORAGE_ROADS_KEY, JSON.stringify(state.avoid));
    } catch (_) {
      // ignore
    }
  }

  const SAMPLE_TRIPS = {
    alpy: {
      name: 'Praha → Zell am See (Alpy)',
      mode: 'alpy',
      waypoints: [
        { label: 'Praha', lat: 50.0755, lon: 14.4378 },
        { label: 'Zell am See (Alpy)', lat: 47.3235, lon: 12.7969 }
      ]
    },
    karlstejn: {
      name: 'Praha → Karlštejn → Křivoklát',
      mode: 'economy',
      noHighway: true,
      waypoints: [
        { label: 'Praha — Smíchov', lat: 50.0695, lon: 14.4041 },
        { label: 'Hrad Karlštejn', lat: 49.9395, lon: 14.1881 },
        { label: 'Hrad Křivoklát', lat: 50.0377, lon: 13.8722 }
      ]
    },
    krkonose: {
      name: 'Hradec Králové → Pec pod Sněžkou → Vrchlabí',
      mode: 'economy',
      noHighway: true,
      waypoints: [
        { label: 'Hradec Králové', lat: 50.2092, lon: 15.8328 },
        { label: 'Pec pod Sněžkou', lat: 50.6933, lon: 15.7336 },
        { label: 'Vrchlabí', lat: 50.6271, lon: 15.6095 }
      ]
    },
    jiznicechy: {
      name: 'České Budějovice → Český Krumlov → Lipno',
      mode: 'fastest',
      noHighway: true,
      waypoints: [
        { label: 'České Budějovice', lat: 48.9745, lon: 14.4743 },
        { label: 'Český Krumlov', lat: 48.8127, lon: 14.3175 },
        { label: 'Lipno nad Vltavou', lat: 48.6391, lon: 14.2294 }
      ]
    }
  };

  // ========== STAV APLIKACE ==========
  const state = {
    waypoints: [
      { id: uid(), label: '', lat: null, lon: null },
      { id: uid(), label: '', lat: null, lon: null }
    ],
    avoid: loadStoredAvoid(),
    avoidZones: [],
    drawingZone: false,
    zoneRadiusKm: 2.0,
    routes: [],
    activeRouteIdx: 0,
    usedSoftFallback: false,
    elevation: null,
    pois: [],
    parkings: [],
    parkingOrigin: null,
    fuelStations: [],
    fuelFilter: 'all',
    breakStops: [],
    breakTargets: [],
    breakRecommended: [],
    breakType: 'mcdonalds',
    trafficIncidents: [],
    trafficFlowEnabled: false,
    wazeTargetIdx: -1, // -1 = cílový bod (poslední validní waypoint)
    exportMode: 'exact',
    shapingCount: 10,
    activeTab: 'plan',
    fuelConsumption: 6.8,
    fuelPrice: 37.5,
    routeRequestSeq: 0
  };

  // ========== MAPA A VRSTVY ==========
  let map;
  let tileLayers = {};
  let activeBaseLayer = null;
  let markersLayer;
  let routesLayer;
  let zonesLayer;
  let poiLayer;
  let parkingLayer;
  let fuelLayer;
  let breakLayer;
  let trafficLayer;
  let trafficFlowTileLayer = null;
  let shapingLayer;
  let hoverElevMarker = null;
  let toastTimer = null;

  function uid() {
    return 'id_' + Math.random().toString(36).slice(2, 9);
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function setLoading(isLoading) {
    document.getElementById('loading-pill').classList.toggle('hidden', !isLoading);
  }

  function showRouteMessage(msg, type = 'error') {
    const el = document.getElementById('route-message');
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.className = `alert-box ${type}`;
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function formatDuration(sec) {
    const mins = Math.round((sec || 0) / 60);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h} h ${m} min` : `${m} min`;
  }

  function formatKm(km) {
    return km >= 100 ? `${Math.round(km)} km` : `${km.toFixed(1).replace('.', ',')} km`;
  }

  function getValidWaypoints() {
    return state.waypoints.filter((w) => w.lat !== null && w.lon !== null);
  }

  function getActiveRoute() {
    return state.routes[state.activeRouteIdx] || null;
  }

  // ========== INICIALIZACE MAPY ==========
  function initMap() {
    map = L.map('map', {
      center: [49.8175, 15.473],
      zoom: 8,
      zoomControl: false
    });
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    tileLayers = {
      osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap přispěvatelé'
      }),
      topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
        maxZoom: 17,
        attribution: '&copy; OpenStreetMap, SRTM | &copy; OpenTopoMap'
      }),
      sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 18,
        attribution: 'Tiles &copy; Esri'
      })
    };

    const savedMapyKey = getMapyApiKey();
    if (savedMapyKey) {
      enableMapyTileLayer(savedMapyKey);
      document.getElementById('input-mapy-key').value = savedMapyKey;
    }
switchBaseLayer('osm');

    routesLayer = L.layerGroup().addTo(map);
    zonesLayer = L.layerGroup().addTo(map);
    shapingLayer = L.layerGroup().addTo(map);
    poiLayer = L.layerGroup().addTo(map);
    parkingLayer = L.layerGroup().addTo(map);
    fuelLayer = L.layerGroup().addTo(map);
    breakLayer = L.layerGroup().addTo(map);
    trafficLayer = L.layerGroup().addTo(map);
    markersLayer = L.layerGroup().addTo(map);

    map.on('click', handleMapClick);
  }

  function enableMapyTileLayer(apiKey) {
    tileLayers['mapy-basic'] = L.tileLayer(
      `https://api.mapy.com/v1/maptiles/basic/256/{z}/{x}/{y}?apikey=${encodeURIComponent(apiKey)}`,
      {
        maxZoom: 19,
        attribution: '&copy; Seznam.cz, a.s. (Mapy.com)'
      }
    );
    document.getElementById('btn-layer-mapy').classList.remove('hidden');
  }

  function switchBaseLayer(name) {
    if (!tileLayers[name]) return;
    if (activeBaseLayer) map.removeLayer(activeBaseLayer);
    activeBaseLayer = tileLayers[name];
    activeBaseLayer.addTo(map);
    document.querySelectorAll('.layer-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.layer === name);
    });
  }

  // ========== KLIKNUTÍ DO MAPY ==========
  async function handleMapClick(e) {
    const { lat, lng } = e.latlng;

    // 1. Režim kreslení zakázané zóny
    if (state.drawingZone) {
      addAvoidZone(lat, lng, state.zoneRadiusKm);
      return;
    }

    // 2. Pokud chybí start nebo cíl, rovnou je doplníme
    const emptyIdx = state.waypoints.findIndex((w) => w.lat === null || w.lon === null);
    if (emptyIdx !== -1) {
      await setWaypointCoords(emptyIdx, lat, lng);
      return;
    }

    // 3. Oba body už existují -> zobrazíme čistý kontextový popup
    const container = document.createElement('div');
    container.style.display = 'flex';
    container.style.flexDirection = 'column';
    container.style.gap = '6px';
    container.style.minWidth = '175px';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.fontSize = '12.5px';
    title.textContent = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    container.appendChild(title);

    const mkBtn = (text, cls, fn) => {
      const b = document.createElement('button');
      b.className = `btn ${cls} btn-xs`;
      b.textContent = text;
      b.onclick = () => {
        map.closePopup();
        fn();
      };
      return b;
    };

    container.appendChild(
      mkBtn('+ Přidat jako zastávku', 'btn-primary', async () => {
        const insertIdx = state.waypoints.length - 1;
        state.waypoints.splice(insertIdx, 0, { id: uid(), label: 'Načítám...', lat, lon: lng });
        renderWaypointsList();
        renderMarkers();
        triggerRouteCalculation();
        const name = await RoutingEngine.reverseGeocode(lat, lng);
        state.waypoints[insertIdx].label = name;
        renderWaypointsList();
      })
    );

    container.appendChild(
      mkBtn('🚩 Nastavit jako cíl', 'btn-secondary', async () => {
        await setWaypointCoords(state.waypoints.length - 1, lat, lng);
      })
    );

    container.appendChild(
      mkBtn('⛔ Vyhnout se místu zde', 'btn-ghost', () => {
        addAvoidZone(lat, lng, state.zoneRadiusKm);
      })
    );

    L.popup().setLatLng(e.latlng).setContent(container).openOn(map);
  }

  async function setWaypointCoords(idx, lat, lon, knownLabel = null) {
    if (!state.waypoints[idx]) return;
    state.waypoints[idx].lat = lat;
    state.waypoints[idx].lon = lon;
    state.waypoints[idx].label = knownLabel || `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();

    if (!knownLabel) {
      const name = await RoutingEngine.reverseGeocode(lat, lngSafe(lon));
      if (state.waypoints[idx] && state.waypoints[idx].lat === lat) {
        state.waypoints[idx].label = name;
        renderWaypointsList();
      }
    }
  }

  function lngSafe(v) { return Number(v); }

  // ========== VYKRESLOVÁNÍ ZASTÁVEK (UI + MARKERY) ==========
  function renderWaypointsList() {
    const list = document.getElementById('waypoints-list');
    list.innerHTML = '';

    state.waypoints.forEach((wp, idx) => {
      const isStart = idx === 0;
      const isEnd = idx === state.waypoints.length - 1;
      const roleClass = isStart ? 'start' : isEnd ? 'end' : 'via';
      const badgeText = isStart ? 'A' : isEnd ? 'B' : String(idx);
      const placeholder = isStart
        ? 'Odkud vyjíždíš? (nebo klikni do mapy)'
        : isEnd
        ? 'Kam jedeš na výlet?'
        : `Zastávka ${idx} (město, hrad, vyhlídka...)`;

      const row = document.createElement('div');
      row.className = 'wp-row';

      const badge = document.createElement('div');
      badge.className = `wp-badge ${roleClass}`;
      badge.textContent = badgeText;

      const inputWrap = document.createElement('div');
      inputWrap.className = 'wp-input-wrap';

      const input = document.createElement('input');
      input.className = 'wp-input';
      input.type = 'text';
      input.value = wp.label || '';
      input.placeholder = placeholder;
      input.autocomplete = 'off';

      const dropdown = document.createElement('div');
      dropdown.className = 'autocomplete-dropdown hidden';

      let debounceTimer = null;
      input.addEventListener('input', () => {
        wp.label = input.value;
        clearTimeout(debounceTimer);
        const q = input.value.trim();
        if (q.length < 2) {
          dropdown.classList.add('hidden');
          return;
        }
        debounceTimer = setTimeout(async () => {
          const center = map.getCenter();
          const results = await RoutingEngine.searchPlaces(q, { lat: center.lat, lon: center.lng });
          dropdown.innerHTML = '';
          if (!results.length) {
            dropdown.classList.add('hidden');
            return;
          }
          results.forEach((res) => {
            const item = document.createElement('div');
            item.className = 'ac-item';
            item.innerHTML = `<div class="ac-name">${escapeHtml(res.name)}</div><div class="ac-sub">${escapeHtml(res.sub)}</div>`;
            item.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              dropdown.classList.add('hidden');
              setWaypointCoords(idx, res.lat, res.lon, res.label);
              map.panTo([res.lat, res.lon]);
            });
            dropdown.appendChild(item);
          });
          dropdown.classList.remove('hidden');
        }, 280);
      });

      input.addEventListener('blur', () => {
        setTimeout(() => dropdown.classList.add('hidden'), 180);
      });

      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          const first = dropdown.querySelector('.ac-item');
          if (first) first.dispatchEvent(new MouseEvent('mousedown'));
        }
      });

      inputWrap.appendChild(input);
      inputWrap.appendChild(dropdown);

      const controls = document.createElement('div');
      controls.className = 'wp-controls';

      if (idx > 0) {
        const upBtn = document.createElement('button');
        upBtn.className = 'wp-ctrl-btn';
        upBtn.title = 'Posunout výš';
        upBtn.textContent = '↑';
        upBtn.onclick = () => moveWaypoint(idx, idx - 1);
        controls.appendChild(upBtn);
      }

      if (idx < state.waypoints.length - 1) {
        const downBtn = document.createElement('button');
        downBtn.className = 'wp-ctrl-btn';
        downBtn.title = 'Posunout níž';
        downBtn.textContent = '↓';
        downBtn.onclick = () => moveWaypoint(idx, idx + 1);
        controls.appendChild(downBtn);
      }

      if (isEnd && wp.lat !== null && wp.lon !== null) {
        const parkBtn = document.createElement('button');
        parkBtn.className = 'wp-ctrl-btn';
        parkBtn.title = 'Vyhledat parkoviště v cíli';
        parkBtn.textContent = '🅿️';
        parkBtn.onclick = () => handleFindParkingAtDestination();
        controls.appendChild(parkBtn);
      }

      if (state.waypoints.length > 2) {
        const remBtn = document.createElement('button');
        remBtn.className = 'wp-ctrl-btn remove';
        remBtn.title = 'Odebrat bod';
        remBtn.textContent = '✕';
        remBtn.onclick = () => removeWaypoint(idx);
        controls.appendChild(remBtn);
      }

      row.appendChild(badge);
      row.appendChild(inputWrap);
      row.appendChild(controls);
      list.appendChild(row);
    });
  }

  function moveWaypoint(from, to) {
    const [item] = state.waypoints.splice(from, 1);
    state.waypoints.splice(to, 0, item);
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
  }

  function removeWaypoint(idx) {
    if (state.waypoints.length <= 2) return;
    state.waypoints.splice(idx, 1);
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
  }

  function renderMarkers() {
    markersLayer.clearLayers();
    state.waypoints.forEach((wp, idx) => {
      if (wp.lat === null || wp.lon === null) return;
      const isStart = idx === 0;
      const isEnd = idx === state.waypoints.length - 1;
      const cls = isStart ? 'start' : isEnd ? 'end' : 'via';
      const txt = isStart ? 'A' : isEnd ? 'B' : String(idx);

      const icon = L.divIcon({
        className: '',
        html: `<div class="custom-pin ${cls}"><span>${txt}</span></div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 30]
      });

      const marker = L.marker([wp.lat, wp.lon], { icon, draggable: true }).addTo(markersLayer);
      marker.bindTooltip(wp.label || `Bod ${txt}`, { direction: 'top', offset: [0, -28] });

      marker.on('dragend', async (ev) => {
        const pos = ev.target.getLatLng();
        await setWaypointCoords(idx, pos.lat, pos.lng);
      });
    });
  }

  // ========== ZAKÁZANÉ ZÓNY NA MAPĚ ==========
  function addAvoidZone(lat, lon, radiusKm) {
    state.avoidZones.push({
      id: uid(),
      lat,
      lon,
      radiusKm
    });
    renderAvoidZones();
    updateAvoidBadge();
    triggerRouteCalculation();
    showToast(`Zakázaná oblast (${radiusKm.toFixed(1).replace('.', ',')} km) přidána`);
  }

  function removeAvoidZone(id) {
    state.avoidZones = state.avoidZones.filter((z) => z.id !== id);
    renderAvoidZones();
    updateAvoidBadge();
    triggerRouteCalculation();
  }

  function setZoneDrawingMode(enabled) {
    state.drawingZone = enabled;
    const btn = document.getElementById('btn-add-zone');
    const banner = document.getElementById('zone-draw-banner');
    btn.classList.toggle('active-draw', enabled);
    btn.textContent = enabled ? '✓ Ukončit přidávání oblastí' : '⛔ Přidat zakázanou zónu na mapu';
    banner.classList.toggle('hidden', !enabled);
    document.getElementById('banner-radius').textContent = `${state.zoneRadiusKm.toFixed(1).replace('.', ',')} km`;
    map.getContainer().style.cursor = enabled ? 'crosshair' : '';
  }

  function renderAvoidZones() {
    zonesLayer.clearLayers();
    const list = document.getElementById('avoid-zones-list');
    list.innerHTML = '';
    document.getElementById('btn-clear-zones').classList.toggle('hidden', state.avoidZones.length === 0);

    state.avoidZones.forEach((z, idx) => {
      const circle = L.circle([z.lat, z.lon], {
        radius: z.radiusKm * 1000,
        color: '#dc2626',
        weight: 2,
        dashArray: '6 4',
        fillColor: '#ef4444',
        fillOpacity: 0.22
      }).addTo(zonesLayer);

      circle.bindTooltip(`Zakázaná oblast #${idx + 1} (${z.radiusKm} km) — kliknutím smažeš`);
      circle.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        removeAvoidZone(z.id);
      });

      const item = document.createElement('div');
      item.className = 'zone-item';
      item.innerHTML = `<span>⛔ Oblast #${idx + 1} • poloměr ${z.radiusKm.toFixed(1).replace('.', ',')} km</span>`;
      const del = document.createElement('button');
      del.className = 'text-btn danger';
      del.textContent = 'Odebrat';
      del.onclick = () => removeAvoidZone(z.id);
      item.appendChild(del);
      list.appendChild(item);
    });
  }

  // ========== VÝPOČET TRASY ==========
  async function triggerRouteCalculation() {
    const validWps = getValidWaypoints();
    if (validWps.length < 2) {
      state.routes = [];
      state.elevation = null;
      routesLayer.clearLayers();
      shapingLayer.clearLayers();
      document.getElementById('route-summary-card').classList.add('hidden');
      showRouteMessage('');
      updateExportPanel();
      return;
    }

    const seq = ++state.routeRequestSeq;
    setLoading(true);
    showRouteMessage('');

    try {
      const result = await RoutingEngine.calculateRoute(validWps, state.avoid, state.avoidZones);
      if (seq !== state.routeRequestSeq) return; // Přišel novější požadavek

      state.routes = result.routes;
      state.activeRouteIdx = 0;
      state.usedSoftFallback = result.usedSoftFallback;
      state.elevation = null;

      renderRoutesOnMap(true);
      renderRouteSummary();
      updateExportPanel();

      if (result.usedSoftFallback) {
        showRouteMessage(
          'Některý bod leží přímo na zakázaném typu silnice (např. 3. třída/tunel/dálnice) — trasa byla vedena s nejvyšší možnou penalizací jen na nejbližší povolenou silnici.',
          'info'
        );
      }

      // Asynchronně načteme výškový profil
      loadElevationForActiveRoute(seq);
    } catch (err) {
      if (seq !== state.routeRequestSeq) return;
      state.routes = [];
      routesLayer.clearLayers();
      shapingLayer.clearLayers();
      document.getElementById('route-summary-card').classList.add('hidden');
      showRouteMessage(`Nepodařilo se najít trasu: ${err.message}. Zkus uvolnit některý z tvrdých zákazů nebo posunout zakázanou oblast.`, 'error');
      updateExportPanel();
    } finally {
      if (seq === state.routeRequestSeq) setLoading(false);
    }
  }

  async function loadElevationForActiveRoute(seq) {
    const route = getActiveRoute();
    const box = document.getElementById('elevation-box');
    if (!route) {
      box.classList.add('hidden');
      return;
    }
    try {
      const elev = await RoutingEngine.fetchElevationProfile(route.coords, route);
      if (seq !== state.routeRequestSeq) return;
      state.elevation = elev;
      if (elev) {
        renderElevationChart(elev);
        box.classList.remove('hidden');
      } else {
        box.classList.add('hidden');
      }
    } catch (_) {
      box.classList.add('hidden');
    }
  }

  function renderRoutesOnMap(fitBounds = false) {
    routesLayer.clearLayers();
    if (!state.routes.length) return;

    // Nejprve neaktivní alternativy
    state.routes.forEach((route, idx) => {
      if (idx === state.activeRouteIdx) return;
      const altLine = L.polyline(route.coords, {
        color: '#64748b',
        weight: 5,
        opacity: 0.55,
        dashArray: '8 8'
      }).addTo(routesLayer);

      altLine.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        selectRouteVariant(idx);
      });
      altLine.bindTooltip(`Alternativa ${idx + 1}: ${formatKm(route.distanceKm)}, ${formatDuration(route.timeSec)}`, {
        sticky: true
      });
    });

    // Aktivní trasa s obrysem pro skvělou čitelnost na každé mapě
    const active = getActiveRoute();
    L.polyline(active.coords, {
      color: '#ffffff',
      weight: 9,
      opacity: 0.9
    }).addTo(routesLayer);

    const mainLine = L.polyline(active.coords, {
      color: '#2563eb',
      weight: 5.5,
      opacity: 0.95
    }).addTo(routesLayer);

    if (fitBounds) {
      const bounds = mainLine.getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [50, 50] });
      }
    }

    renderShapingPreview();
  }

  function selectRouteVariant(idx) {
    if (!state.routes[idx]) return;
    state.activeRouteIdx = idx;
    state.elevation = null;
    renderRoutesOnMap(false);
    renderRouteSummary();
    updateExportPanel();
    loadElevationForActiveRoute(state.routeRequestSeq);
  }

  function renderRouteSummary() {
    const route = getActiveRoute();
    const card = document.getElementById('route-summary-card');
    if (!route) {
      card.classList.add('hidden');
      return;
    }
    card.classList.remove('hidden');

    document.getElementById('stat-distance').textContent = formatKm(route.distanceKm);
    document.getElementById('stat-duration').textContent = formatDuration(route.timeSec);
    updateFuelStat();

    // Kontrolní štítky
    const badges = document.getElementById('route-badges');
    badges.innerHTML = '';
    const addBadge = (text, ok) => {
      const span = document.createElement('span');
      span.className = `r-badge ${ok ? 'ok' : 'warn'}`;
      span.textContent = text;
      badges.appendChild(span);
    };

    addBadge(route.hasHighway ? '🛣️ Obsahuje dálnici' : '✓ Bez dálnic', !route.hasHighway);
    addBadge(route.hasToll ? '💶 Obsahuje mýto/známku' : '✓ Bez mýta', !route.hasToll);
    if (route.roadBreakdownKm) {
      const t3 = route.roadBreakdownKm.tertiary || 0;
      const unc = route.roadBreakdownKm.unclassified || 0;
      if (!state.avoid.roadClasses.tertiary) {
        addBadge(t3 < 0.8 ? '✓ Bez okresních silnic' : `🚗 Okresní: ${formatKm(t3)}`, t3 < 0.8);
      }
      if (!state.avoid.roadClasses.unclassified) {
        addBadge(unc < 0.5 ? '✓ Bez 3. třídy' : `🚜 3. třída: ${formatKm(unc)}`, unc < 0.5);
      }
    }
    if (route.hasFerry) addBadge('⛴️ Obsahuje trajekt', false);
    if (route.hasRough) addBadge('🪨 Obsahuje nezpevněný úsek', false);
    if (state.avoidZones.length > 0) addBadge(`⛔ Vyhýbá se ${state.avoidZones.length} zóně`, true);

    // Rozpis tříd silnic (pokud je k dispozici z BRouteru)
    const bdEl = document.getElementById('road-breakdown');
    if (route.roadBreakdownKm) {
      const bd = route.roadBreakdownKm;
      const parts = [];
      if (bd.motorway >= 0.1) parts.push(`<span>Dálnice: <strong>${formatKm(bd.motorway)}</strong></span>`);
      if (bd.trunk + bd.primary >= 0.1) parts.push(`<span>1. třída: <strong>${formatKm(bd.trunk + bd.primary)}</strong></span>`);
      if (bd.secondary >= 0.1) parts.push(`<span>2. třída: <strong>${formatKm(bd.secondary)}</strong></span>`);
      if (bd.tertiary >= 0.1) parts.push(`<span>Okresní: <strong>${formatKm(bd.tertiary)}</strong></span>`);
      if (bd.unclassified >= 0.1) parts.push(`<span>3. třída: <strong>${formatKm(bd.unclassified)}</strong></span>`);
      if (parts.length > 0) {
        bdEl.innerHTML = parts.join('');
        bdEl.classList.remove('hidden');
      } else {
        bdEl.classList.add('hidden');
      }
    } else {
      bdEl.classList.add('hidden');
    }

    // Alternativní varianty
    const altRow = document.getElementById('alternatives-row');
    if (state.routes.length > 1) {
      altRow.innerHTML = '';
      state.routes.forEach((r, idx) => {
        const b = document.createElement('button');
        b.className = `alt-btn ${idx === state.activeRouteIdx ? 'active' : ''}`;
        b.innerHTML = `<strong>Trasa ${idx + 1}</strong><span>${formatKm(r.distanceKm)} • ${formatDuration(r.timeSec)}</span>`;
        b.onclick = () => selectRouteVariant(idx);
        altRow.appendChild(b);
      });
      altRow.classList.remove('hidden');
    } else {
      altRow.classList.add('hidden');
    }

    // Český itinerář
    document.getElementById('maneuvers-count').textContent = String(route.maneuvers.length);
    const mList = document.getElementById('maneuvers-list');
    mList.innerHTML = '';
    route.maneuvers.forEach((m) => {
      const li = document.createElement('li');
      const distStr = m.lengthKm > 0 ? `(${m.lengthKm < 1 ? Math.round(m.lengthKm * 1000) + ' m' : m.lengthKm.toFixed(1) + ' km'})` : '';
      li.innerHTML = `${escapeHtml(m.instruction)} <span class="maneuver-dist">${distStr}</span>`;
      mList.appendChild(li);
    });
  }

  function updateFuelStat() {
    const route = getActiveRoute();
    if (!route) return;
    const liters = (route.distanceKm / 100) * state.fuelConsumption;
    const czk = Math.round(liters * state.fuelPrice);
    document.getElementById('stat-fuel').textContent = `${czk} Kč`;
  }

  // ========== VÝŠKOVÝ PROFIL (SVG) ==========
  function renderElevationChart(elev) {
    document.getElementById('elevation-stats').textContent = `↗ ${elev.gain} m  ↘ ${elev.loss} m  (${elev.minEle}–${elev.maxEle} m)`;

    const container = document.getElementById('elevation-chart');
    const pts = elev.points;
    const w = 360;
    const h = 80;
    const padX = 4;
    const padY = 8;
    const maxDist = pts[pts.length - 1].distKm || 1;
    const minE = elev.minEle;
    const spanE = Math.max(20, elev.maxEle - elev.minEle);

    const svgPts = pts.map((p) => {
      const x = padX + (p.distKm / maxDist) * (w - padX * 2);
      const y = h - padY - ((p.ele - minE) / spanE) * (h - padY * 2);
      return [x, y, p];
    });

    const lineD = svgPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const areaD = `${lineD} L${svgPts[svgPts.length - 1][0].toFixed(1)},${h} L${svgPts[0][0].toFixed(1)},${h} Z`;

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="elevGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#2563eb" stop-opacity="0.35"/>
            <stop offset="100%" stop-color="#2563eb" stop-opacity="0.03"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#elevGrad)"/>
        <path d="${lineD}" fill="none" stroke="#2563eb" stroke-width="2" stroke-linejoin="round"/>
        <circle id="elev-hover-dot" cx="-10" cy="-10" r="4" fill="#ef4444" stroke="#fff" stroke-width="1.5"/>
      </svg>
    `;

    const svg = container.querySelector('svg');
    const dot = container.querySelector('#elev-hover-dot');

    svg.addEventListener('mousemove', (ev) => {
      const rect = svg.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const idx = Math.min(svgPts.length - 1, Math.round(ratio * (svgPts.length - 1)));
      const [cx, cy, pt] = svgPts[idx];
      dot.setAttribute('cx', cx.toFixed(1));
      dot.setAttribute('cy', cy.toFixed(1));

      if (!hoverElevMarker) {
        hoverElevMarker = L.circleMarker([pt.lat, pt.lon], {
          radius: 6,
          color: '#fff',
          weight: 2,
          fillColor: '#ef4444',
          fillOpacity: 1
        }).addTo(map);
      } else {
        hoverElevMarker.setLatLng([pt.lat, pt.lon]);
      }
      hoverElevMarker.bindTooltip(`${Math.round(pt.ele)} m n. m. (${pt.distKm.toFixed(1)} km)`, { direction: 'top' }).openTooltip();
    });

    svg.addEventListener('mouseleave', () => {
      dot.setAttribute('cx', '-10');
      dot.setAttribute('cy', '-10');
      if (hoverElevMarker) {
        map.removeLayer(hoverElevMarker);
        hoverElevMarker = null;
      }
    });
  }

  // ========== PARKOVIŠTĚ V CÍLI ==========
  function formatMeters(m) {
    return m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${m} m`;
  }

  function clearParkingResults() {
    state.parkings = [];
    state.parkingOrigin = null;
    parkingLayer.clearLayers();
    document.getElementById('parking-list').classList.add('hidden');
    document.getElementById('parking-list').innerHTML = '';
    document.getElementById('parking-filter-row').classList.add('hidden');
    document.getElementById('parking-status').classList.add('hidden');
    document.getElementById('btn-clear-parking').classList.add('hidden');
  }

  async function handleFindParkingAtDestination() {
    const valid = getValidWaypoints();
    if (valid.length < 1) {
      showToast('Nejprve zadej cíl trasy.');
      return;
    }
    const dest = valid[valid.length - 1];
    const radiusM = Number(document.getElementById('parking-radius').value) || 1000;
    const statusEl = document.getElementById('parking-status');
    const listEl = document.getElementById('parking-list');

    statusEl.textContent = `Hledám veřejná parkoviště do ${formatMeters(radiusM)} od cíle...`;
    statusEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    parkingLayer.clearLayers();

    try {
      const results = await RoutingEngine.findParkingNear(dest.lat, dest.lon, radiusM);
      state.parkings = results;
      state.parkingOrigin = { lat: dest.lat, lon: dest.lon, radiusM, label: dest.label };
      document.getElementById('btn-clear-parking').classList.remove('hidden');

      if (!results.length) {
        statusEl.textContent = `Do ${formatMeters(radiusM)} od cíle nebylo nalezeno žádné veřejné parkoviště. Zkus zvětšit okruh na 2 km.`;
        document.getElementById('parking-filter-row').classList.add('hidden');
        return;
      }

      statusEl.classList.add('hidden');
      document.getElementById('parking-filter-row').classList.remove('hidden');
      renderParkingResults(true);
    } catch (err) {
      statusEl.textContent = err.message;
      statusEl.classList.remove('hidden');
    }
  }

  function setParkingAsDestination(p) {
    const endIdx = state.waypoints.length - 1;
    const label = p.name.toLowerCase().includes('parkovi') ? p.name : `Parkoviště ${p.name}`;
    state.waypoints[endIdx].lat = p.lat;
    state.waypoints[endIdx].lon = p.lon;
    state.waypoints[endIdx].label = label;
    map.closePopup();
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
    showToast(`Cíl přepnut na: ${label}`);
  }

  function addParkingAsStopBeforeDestination(p) {
    const insertIdx = Math.max(1, state.waypoints.length - 1);
    const label = p.name.toLowerCase().includes('parkovi') ? p.name : `Parkoviště ${p.name}`;
    state.waypoints.splice(insertIdx, 0, { id: uid(), label, lat: p.lat, lon: p.lon });
    map.closePopup();
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
    showToast(`Přidána zastávka: ${label}`);
  }

  function renderParkingResults(fitToDest = false) {
    parkingLayer.clearLayers();
    const listEl = document.getElementById('parking-list');
    const freeOnly = document.getElementById('parking-free-only').checked;
    const filtered = freeOnly
      ? state.parkings.filter((p) => p.feeStatus === 'free')
      : state.parkings;

    document.getElementById('parking-count-label').textContent = `${filtered.length} z ${state.parkings.length} parkovišť`;

    // Vykreslíme vyhledávací okruh kolem cíle
    if (state.parkingOrigin) {
      const circle = L.circle([state.parkingOrigin.lat, state.parkingOrigin.lon], {
        radius: state.parkingOrigin.radiusM,
        color: '#2563eb',
        weight: 1.5,
        dashArray: '5 5',
        fillColor: '#3b82f6',
        fillOpacity: 0.06,
        interactive: false
      }).addTo(parkingLayer);

      if (fitToDest) {
        map.fitBounds(circle.getBounds(), { padding: [40, 40], maxZoom: 16 });
      }
    }

    listEl.innerHTML = '';
    if (!filtered.length) {
      listEl.innerHTML = '<p class="hint-text" style="margin:4px 0;">Žádné parkoviště nevyhovuje filtru „Jen zdarma“.</p>';
      listEl.classList.remove('hidden');
      return;
    }

    const markerById = new Map();

    filtered.forEach((p) => {
      const iconCls = p.feeStatus === 'free' ? 'free' : p.feeStatus === 'paid' ? 'paid' : '';
      const icon = L.divIcon({
        className: '',
        html: `<div class="parking-marker ${iconCls}" title="${escapeHtml(p.name)}">P</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13]
      });

      const marker = L.marker([p.lat, p.lon], { icon }).addTo(parkingLayer);
      markerById.set(p.id, marker);

      const popupDiv = document.createElement('div');
      popupDiv.style.minWidth = '185px';
      const metaParts = [formatMeters(p.distM) + ' od cíle'];
      if (p.feeText) metaParts.push(p.feeText);
      if (p.capacity) metaParts.push(`${p.capacity} míst`);
      if (p.surface) metaParts.push(p.surface);

      popupDiv.innerHTML = `
        <div style="font-weight:700;font-size:13px;margin-bottom:2px;">🅿️ ${escapeHtml(p.name)}</div>
        <div style="font-size:11.5px;color:#64748b;margin-bottom:8px;">${escapeHtml(metaParts.join(' • '))}</div>
      `;

      const pActions = document.createElement('div');
      pActions.style.display = 'flex';
      pActions.style.gap = '6px';
      const btnSetDest = document.createElement('button');
      btnSetDest.className = 'btn btn-primary btn-xs';
      btnSetDest.textContent = '🎯 Nastavit jako cíl';
      btnSetDest.onclick = () => setParkingAsDestination(p);

      const btnAddStop = document.createElement('button');
      btnAddStop.className = 'btn btn-secondary btn-xs';
      btnAddStop.textContent = '+ Zastávka';
      btnAddStop.onclick = () => addParkingAsStopBeforeDestination(p);

      pActions.appendChild(btnSetDest);
      pActions.appendChild(btnAddStop);
      popupDiv.appendChild(pActions);
      marker.bindPopup(popupDiv);

      // Položka v bočním seznamu
      const item = document.createElement('div');
      item.className = 'parking-item';

      const tagsHtml = [];
      if (p.feeText) {
        tagsHtml.push(`<span class="p-tag ${p.feeStatus}">${escapeHtml(p.feeText)}</span>`);
      }
      tagsHtml.push(`<span class="p-tag">${escapeHtml(p.typeLabel)}</span>`);
      if (p.capacity) tagsHtml.push(`<span class="p-tag">${p.capacity} míst</span>`);
      if (p.surface) tagsHtml.push(`<span class="p-tag">${escapeHtml(p.surface)}</span>`);

      item.innerHTML = `
        <div class="parking-item-top">
          <span class="parking-name">${escapeHtml(p.name)}</span>
          <span class="parking-dist">${formatMeters(p.distM)}</span>
        </div>
        <div class="parking-meta">${tagsHtml.join('')}</div>
      `;

      const itemActs = document.createElement('div');
      itemActs.className = 'parking-item-actions';

      const bDest = document.createElement('button');
      bDest.className = 'btn btn-primary btn-xs';
      bDest.textContent = '🎯 Cíl sem';
      bDest.onclick = (ev) => {
        ev.stopPropagation();
        setParkingAsDestination(p);
      };

      const bStop = document.createElement('button');
      bStop.className = 'btn btn-secondary btn-xs';
      bStop.textContent = '+ Zastávka';
      bStop.onclick = (ev) => {
        ev.stopPropagation();
        addParkingAsStopBeforeDestination(p);
      };

      itemActs.appendChild(bDest);
      itemActs.appendChild(bStop);
      item.appendChild(itemActs);

      item.onclick = () => {
        map.setView([p.lat, p.lon], 16);
        const mk = markerById.get(p.id);
        if (mk) mk.openPopup();
      };

      listEl.appendChild(item);
    });

    listEl.classList.remove('hidden');
  }

  // ========== ČERPACÍ STANICE PO TRASE (VE STYLU SYGIC) ==========
  function clearFuelResults() {
    state.fuelStations = [];
    fuelLayer.clearLayers();
    document.getElementById('fuel-list').classList.add('hidden');
    document.getElementById('fuel-list').innerHTML = '';
    document.getElementById('fuel-filter-row').classList.add('hidden');
    document.getElementById('fuel-status').classList.add('hidden');
    document.getElementById('btn-clear-fuel').classList.add('hidden');
  }

  async function handleFindFuelAlongRoute() {
    const route = getActiveRoute();
    if (!route) {
      showToast('Nejprve naplánuj trasu.');
      return;
    }

    const maxDistM = Number(document.getElementById('fuel-max-dist').value) || 1000;
    const statusEl = document.getElementById('fuel-status');
    const listEl = document.getElementById('fuel-list');

    statusEl.textContent = `Hledám čerpací stanice do ${formatMeters(maxDistM)} od trasy...`;
    statusEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    fuelLayer.clearLayers();

    try {
      const stations = await RoutingEngine.findFuelAlongRoute(route, maxDistM);
      state.fuelStations = stations;
      document.getElementById('btn-clear-fuel').classList.remove('hidden');

      if (!stations.length) {
        statusEl.textContent = `Do ${formatMeters(maxDistM)} od trasy nebyla nalezena žádná čerpací stanice. Zkus zvětšit limit na 2,5 km.`;
        document.getElementById('fuel-filter-row').classList.add('hidden');
        return;
      }

      statusEl.classList.add('hidden');
      document.getElementById('fuel-filter-row').classList.remove('hidden');
      renderFuelResults();
    } catch (err) {
      statusEl.textContent = err.message;
      statusEl.classList.remove('hidden');
    }
  }

  function addFuelStationToRoute(st) {
    // Vložíme čerpačku přesně do správného úseku mezi zastávkami podle legIdx
    const insertIdx = Math.min(state.waypoints.length - 1, Math.max(1, (st.legIdx || 0) + 1));
    const label = st.name.toLowerCase().includes('čerpac') || st.brand ? `⛽ ${st.name}` : `⛽ ČS ${st.name}`;
    state.waypoints.splice(insertIdx, 0, { id: uid(), label, lat: st.lat, lon: st.lon });
    map.closePopup();
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
    showToast(`Přidána čerpací stanice na ${st.routeKm.toFixed(1).replace('.', ',')} km: ${st.name}`);
  }

  function renderFuelResults() {
    fuelLayer.clearLayers();
    const listEl = document.getElementById('fuel-list');
    const filter = state.fuelFilter;

    const filtered = state.fuelStations.filter((st) => {
      if (filter === 'all') return true;
      if (filter === '247') return st.is247;
      return Boolean(st.fuels && st.fuels[filter]);
    });

    document.getElementById('fuel-count-label').textContent =
      `${filtered.length} z ${state.fuelStations.length} stanic (seřazeno po trase)`;

    listEl.innerHTML = '';
    if (!filtered.length) {
      listEl.innerHTML = '<p class="hint-text" style="margin:4px 0;">Žádná stanice na trase neodpovídá zvolenému filtru paliva.</p>';
      listEl.classList.remove('hidden');
      return;
    }

    const markerById = new Map();

    filtered.forEach((st) => {
      const icon = L.divIcon({
        className: '',
        html: `<div class="fuel-marker ${st.is247 ? 'open247' : ''}" title="${escapeHtml(st.name)}">⛽</div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });

      const detourTxt = st.detourM <= 80 ? 'přímo u trasy' : `${formatMeters(st.detourM)} od trasy`;
      const kmTxt = `na ${st.routeKm.toFixed(1).replace('.', ',')} km`;

      const marker = L.marker([st.lat, st.lon], { icon }).addTo(fuelLayer);
      marker.bindTooltip(`${st.name} • ${kmTxt} (${detourTxt})`, { direction: 'top', offset: [0, -12] });
      markerById.set(st.id, marker);

      const tagsList = [];
      if (st.is247) tagsList.push('<span class="p-tag free">24/7</span>');
      if (st.fuels.petrol) tagsList.push('<span class="p-tag">Benzín</span>');
      if (st.fuels.diesel) tagsList.push('<span class="p-tag">Nafta</span>');
      if (st.fuels.lpg) tagsList.push('<span class="p-tag paid">LPG</span>');
      if (st.fuels.cng) tagsList.push('<span class="p-tag">CNG</span>');
      if (st.fuels.adblue) tagsList.push('<span class="p-tag">AdBlue</span>');

      // Popup na mapě
      const pop = document.createElement('div');
      pop.style.minWidth = '195px';
      pop.innerHTML = `
        <div style="font-weight:700;font-size:13px;margin-bottom:2px;">⛽ ${escapeHtml(st.name)}</div>
        <div style="font-size:11.5px;color:#64748b;margin-bottom:6px;">${kmTxt} • ${detourTxt}${st.hours ? ' • ' + escapeHtml(st.hours) : ''}</div>
        <div class="parking-meta" style="margin-bottom:8px;">${tagsList.join('')}</div>
      `;
      const popBtn = document.createElement('button');
      popBtn.className = 'btn btn-sygic btn-xs';
      popBtn.textContent = '+ Přidat zastávku na trasu';
      popBtn.onclick = () => addFuelStationToRoute(st);
      pop.appendChild(popBtn);
      marker.bindPopup(pop);

      // Karta v bočním seznamu
      const item = document.createElement('div');
      item.className = 'parking-item';
      item.innerHTML = `
        <div class="parking-item-top">
          <span class="parking-name">${escapeHtml(st.name)}</span>
          <span class="fuel-km-pill">${kmTxt}</span>
        </div>
        <div class="fuel-detour-text">${detourTxt}${st.hours && !st.is247 ? ' • ' + escapeHtml(st.hours) : ''}</div>
        ${tagsList.length ? `<div class="parking-meta">${tagsList.join('')}</div>` : ''}
      `;

      const acts = document.createElement('div');
      acts.className = 'parking-item-actions';
      const addBtn = document.createElement('button');
      addBtn.className = 'btn btn-sygic btn-xs';
      addBtn.textContent = '+ Přidat na trasu';
      addBtn.onclick = (ev) => {
        ev.stopPropagation();
        addFuelStationToRoute(st);
      };
      acts.appendChild(addBtn);
      item.appendChild(acts);

      item.onclick = () => {
        map.setView([st.lat, st.lon], 15);
        const mk = markerById.get(st.id);
        if (mk) mk.openPopup();
      };

      listEl.appendChild(item);
    });

    listEl.classList.remove('hidden');
  }

  // ========== PŘESTÁVKY NA KÁVU (McDonald's / ODPOČÍVADLA / KAVÁRNY) ==========
  function clearBreakResults() {
    state.breakStops = [];
    state.breakTargets = [];
    state.breakRecommended = [];
    breakLayer.clearLayers();
    document.getElementById('break-list').classList.add('hidden');
    document.getElementById('break-list').innerHTML = '';
    document.getElementById('break-plan-summary').classList.add('hidden');
    document.getElementById('break-auto-row').classList.add('hidden');
    document.getElementById('break-status').classList.add('hidden');
    document.getElementById('btn-clear-breaks').classList.add('hidden');
  }

  async function handleFindBreaksAlongRoute() {
    const route = getActiveRoute();
    if (!route) {
      showToast('Nejprve naplánuj trasu.');
      return;
    }

    const intervalKm = Number(document.getElementById('break-interval').value) || 200;
    const statusEl = document.getElementById('break-status');
    const listEl = document.getElementById('break-list');

    const typeTitle =
      state.breakType === 'mcdonalds'
        ? "McDonald's / McCafé"
        : state.breakType === 'services'
        ? 'dálniční odpočívadla'
        : state.breakType === 'cafe'
        ? 'kavárny'
        : "McDonald's a odpočívadla";

    statusEl.textContent = `Hledám ${typeTitle} podél trasy (${formatKm(route.distanceKm)})...`;
    statusEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    document.getElementById('break-plan-summary').classList.add('hidden');
    document.getElementById('break-auto-row').classList.add('hidden');
    breakLayer.clearLayers();

    try {
      const result = await RoutingEngine.findBreakStopsAlongRoute(route, {
        type: state.breakType,
        intervalKm,
        maxDetourM: 3000
      });

      state.breakStops = result.stops;
      state.breakTargets = result.targets;
      state.breakRecommended = result.recommended;
      document.getElementById('btn-clear-breaks').classList.remove('hidden');

      if (!result.stops.length) {
        statusEl.textContent = `Podél této trasy nebylo nalezeno žádné místo (${typeTitle}) do 3 km od silnice. Zkus přepnout na „McD & Odpočívadla“.`;
        return;
      }

      statusEl.classList.add('hidden');

      // Souhrn doporučených přestávek podle délky cesty
      const sumEl = document.getElementById('break-plan-summary');
      if (result.targets.length > 0) {
        const targetDesc = result.targets
          .map((t) => {
            const estSec = route.distanceKm > 0 ? (t.targetKm / route.distanceKm) * route.timeSec : 0;
            return `<strong>Přestávka ${t.slot}</strong> ~${Math.round(t.targetKm)} km (${formatDuration(estSec)})`;
          })
          .join(' • ');
        sumEl.innerHTML = `☕ Na ${formatKm(route.distanceKm)} doporučeno: ${targetDesc}`;
        sumEl.classList.remove('hidden');
      } else {
        sumEl.innerHTML = `Nalezeno <strong>${result.stops.length}</strong> míst po trase (kratší trasa do 80 km).`;
        sumEl.classList.remove('hidden');
      }

      const autoRow = document.getElementById('break-auto-row');
      const autoBtn = document.getElementById('btn-auto-add-breaks');
      if (result.recommended.length > 0) {
        autoBtn.textContent = `✨ Přidat ${result.recommended.length} doporučené přestávky`;
        autoBtn.classList.remove('hidden');
        autoRow.classList.remove('hidden');
        // Na dlouhých trasách s mnoha výsledky rovnou zapneme přehledný filtr "Jen doporučené" nebo ukážeme doporučené nahoře
        document.getElementById('break-recommended-only').checked = result.stops.length > 12;
      } else {
        autoBtn.classList.add('hidden');
        autoRow.classList.add('hidden');
        document.getElementById('break-recommended-only').checked = false;
      }

      renderBreakResults();
    } catch (err) {
      statusEl.textContent = err.message;
      statusEl.classList.remove('hidden');
    }
  }

  async function addBreakStopToRoute(st) {
    const insertIdx = Math.min(state.waypoints.length - 1, Math.max(1, (st.legIdx || 0) + 1));
    const prefix = st.kind === 'mcdonalds' ? '🍔 ' : st.kind === 'services' ? '🍽️ ' : '☕ ';
    let label = `${prefix}${st.name}`;
    const newWp = { id: uid(), label, lat: st.lat, lon: st.lon };
    state.waypoints.splice(insertIdx, 0, newWp);
    map.closePopup();
    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
    showToast(`Přidána přestávka na ${Math.round(st.routeKm)} km: ${st.name}`);

    // Pokud v OSM chybělo město u McDonald's, doplníme ho reverzním geokódováním pro přehledný název zastávky
    if (!st.city && st.baseName.toLowerCase().includes('mcdonald')) {
      const rev = await RoutingEngine.reverseGeocode(st.lat, st.lon);
      if (rev && !rev.toLowerCase().includes('mcdonald')) {
        newWp.label = `🍔 McDonald's (${rev})`;
        renderWaypointsList();
      }
    }
  }

  async function handleAutoAddRecommendedBreaks() {
    if (!state.breakRecommended.length) return;
    // Seřadíme sestupně podle routeKm, aby vkládání podle legIdx neposouvalo indexy předchozích zastávek
    const sortedDesc = [...state.breakRecommended].sort((a, b) => b.routeKm - a.routeKm);
    const inserted = [];

    for (const st of sortedDesc) {
      const insertIdx = Math.min(state.waypoints.length - 1, Math.max(1, (st.legIdx || 0) + 1));
      const prefix = st.kind === 'mcdonalds' ? '🍔 ' : st.kind === 'services' ? '🍽️ ' : '☕ ';
      const wp = { id: uid(), label: `${prefix}${st.name}`, lat: st.lat, lon: st.lon };
      state.waypoints.splice(insertIdx, 0, wp);
      inserted.push({ wp, st });
    }

    renderWaypointsList();
    renderMarkers();
    triggerRouteCalculation();
    showToast(`Přidáno ${inserted.length} doporučených přestávek do trasy!`);

    // Doplníme města k pobočkám, které v OSM neměly addr:city
    for (const { wp, st } of inserted) {
      if (!st.city && st.baseName.toLowerCase().includes('mcdonald')) {
        const rev = await RoutingEngine.reverseGeocode(st.lat, st.lon);
        if (rev && !rev.toLowerCase().includes('mcdonald')) {
          wp.label = `🍔 McDonald's (${rev})`;
          renderWaypointsList();
        }
      }
    }
  }

  function renderBreakResults() {
    breakLayer.clearLayers();
    const listEl = document.getElementById('break-list');
    const recOnly = document.getElementById('break-recommended-only').checked;

    const visibleStops = recOnly
      ? state.breakStops.filter((s) => s.recommendedSlot !== null)
      : state.breakStops;

    // Seřadíme tak, aby doporučené přestávky byly přehledně v pořadí jízdy
    const ordered = [...visibleStops].sort((a, b) => a.routeKm - b.routeKm);

    listEl.innerHTML = '';
    if (!ordered.length) {
      listEl.innerHTML = '<p class="hint-text" style="margin:4px 0;">Žádná místa pro zvolený filtr.</p>';
      listEl.classList.remove('hidden');
      return;
    }

    const markerById = new Map();

    ordered.forEach((st) => {
      const isRec = st.recommendedSlot !== null;
      const isMcd = st.kind === 'mcdonalds';
      const symbol = isMcd ? 'M' : st.kind === 'services' ? '🍽' : '☕';
      const cls = `${isMcd ? 'mcd' : ''} ${isRec ? 'recommended' : ''}`;
      const size = isRec ? 34 : 28;

      const icon = L.divIcon({
        className: '',
        html: `<div class="break-marker ${cls}" title="${escapeHtml(st.name)}">${symbol}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });

      const kmTxt = `na ${Math.round(st.routeKm)} km`;
      const timeTxt = formatDuration(st.estTimeSec);
      const detourTxt = st.detourM <= 250 ? 'přímo u sjezdu' : `${formatMeters(st.detourM)} od trasy`;

      const marker = L.marker([st.lat, st.lon], {
        icon,
        zIndexOffset: isRec ? 500 : 100
      }).addTo(breakLayer);
      marker.bindTooltip(
        `${isRec ? `⭐ Přestávka ${st.recommendedSlot}: ` : ''}${st.name} • ${kmTxt} (${timeTxt})`,
        { direction: 'top', offset: [0, -14] }
      );
      markerById.set(st.id, marker);

      const tagsHtml = [];
      if (isRec) tagsHtml.push(`<span class="p-tag rec">⭐ Přestávka ${st.recommendedSlot}</span>`);
      if (st.hasMcCafe) tagsHtml.push('<span class="p-tag">☕ McCafé</span>');
      if (st.hasDriveThru) tagsHtml.push('<span class="p-tag">🚗 Drive-Thru</span>');
      if (st.is247) tagsHtml.push('<span class="p-tag free">24/7</span>');

      // Popup na mapě
      const pop = document.createElement('div');
      pop.style.minWidth = '200px';
      pop.innerHTML = `
        <div style="font-weight:700;font-size:13px;margin-bottom:2px;">${isMcd ? '🍔' : '☕'} ${escapeHtml(st.name)}</div>
        <div style="font-size:11.5px;color:#64748b;margin-bottom:6px;">${kmTxt} (~${timeTxt} jízdy) • ${detourTxt}${st.hours ? '<br>' + escapeHtml(st.hours) : ''}</div>
        <div class="parking-meta" style="margin-bottom:8px;">${tagsHtml.join('')}</div>
      `;
      const popBtn = document.createElement('button');
      popBtn.className = 'btn btn-break btn-xs';
      popBtn.textContent = '+ Přidat přestávku na trasu';
      popBtn.onclick = () => addBreakStopToRoute(st);
      pop.appendChild(popBtn);
      marker.bindPopup(pop);

      // Karta v bočním seznamu
      const item = document.createElement('div');
      item.className = `parking-item ${isRec ? 'recommended-break' : ''}`;
      item.innerHTML = `
        <div class="parking-item-top">
          <span class="parking-name">${escapeHtml(st.name)}</span>
          <span class="fuel-km-pill">${kmTxt}</span>
        </div>
        <div class="fuel-detour-text">~${timeTxt} jízdy • ${detourTxt}${st.hours && !st.is247 ? ' • ' + escapeHtml(st.hours) : ''}</div>
        ${tagsHtml.length ? `<div class="parking-meta">${tagsHtml.join('')}</div>` : ''}
      `;

      const acts = document.createElement('div');
      acts.className = 'parking-item-actions';
      const addBtn = document.createElement('button');
      addBtn.className = 'btn btn-break btn-xs';
      addBtn.textContent = '+ Přidat přestávku';
      addBtn.onclick = (ev) => {
        ev.stopPropagation();
        addBreakStopToRoute(st);
      };
      acts.appendChild(addBtn);
      item.appendChild(acts);

      item.onclick = () => {
        map.setView([st.lat, st.lon], 14);
        const mk = markerById.get(st.id);
        if (mk) mk.openPopup();
      };

      listEl.appendChild(item);
    });

    listEl.classList.remove('hidden');
  }

  // ========== ŽIVÁ DOPRAVA A UZAVÍRKY (TOMTOM TRAFFIC API) ==========
  function updateTomTomKeyStatus() {
    const statusEl = document.getElementById('tomtom-key-status');
    const inputEl = document.getElementById('input-tomtom-key');
    if (!statusEl) return;

    const localKey = (localStorage.getItem(STORAGE_TOMTOM_KEY) || '').trim();
    const privKey = ((window.VYLETNIK_PRIVATE_CONFIG && window.VYLETNIK_PRIVATE_CONFIG.tomtomApiKey) || '').trim();

    if (localKey) {
      inputEl.value = localKey;
      statusEl.textContent = '✓ TomTom klíč je aktivní (uloženo v prohlížeči)';
      statusEl.style.color = '#059669';
    } else if (privKey) {
      statusEl.textContent = '✓ TomTom klíč je aktivní (načteno z neveřejného config.local.js)';
      statusEl.style.color = '#059669';
    } else {
      statusEl.textContent = 'ℹ️ TomTom klíč zatím není zadán — živá vrstva se odemkne po jeho vložení.';
      statusEl.style.color = '#64748b';
    }
  }

  function promptForTomTomKey() {
    switchTab('saved');
    const acc = document.getElementById('api-keys-accordion');
    if (acc) acc.open = true;
    const inp = document.getElementById('input-tomtom-key');
    if (inp) inp.focus();
    showToast('Vlož bezplatný TomTom API klíč (nebo ho zapiš do config.local.js)');
  }

  function setTrafficFlowEnabled(enabled) {
    const btn = document.getElementById('btn-toggle-traffic');
    if (enabled) {
      const key = getTomTomApiKey();
      if (!key) {
        promptForTomTomKey();
        return;
      }
      if (trafficFlowTileLayer) {
        map.removeLayer(trafficFlowTileLayer);
      }
      trafficFlowTileLayer = L.tileLayer(
        `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(key)}&tileSize=256&thickness=5`,
        {
          maxZoom: 18,
          opacity: 0.85,
          zIndex: 450,
          attribution: '&copy; TomTom Traffic'
        }
      ).addTo(map);
      state.trafficFlowEnabled = true;
      btn.classList.add('traffic-on');
      showToast('Živá dopravní vrstva (kolony/zácpy) zapnuta');
    } else {
      if (trafficFlowTileLayer) {
        map.removeLayer(trafficFlowTileLayer);
        trafficFlowTileLayer = null;
      }
      state.trafficFlowEnabled = false;
      btn.classList.remove('traffic-on');
    }
  }

  function clearTrafficResults() {
    state.trafficIncidents = [];
    trafficLayer.clearLayers();
    document.getElementById('traffic-list').classList.add('hidden');
    document.getElementById('traffic-list').innerHTML = '';
    document.getElementById('traffic-auto-row').classList.add('hidden');
    document.getElementById('traffic-status').classList.add('hidden');
    document.getElementById('btn-clear-traffic').classList.add('hidden');
  }

  async function handleCheckTrafficAlongRoute() {
    const route = getActiveRoute();
    if (!route) {
      showToast('Nejprve naplánuj trasu.');
      return;
    }
    const key = getTomTomApiKey();
    if (!key) {
      promptForTomTomKey();
      return;
    }

    const statusEl = document.getElementById('traffic-status');
    const listEl = document.getElementById('traffic-list');
    statusEl.textContent = 'Kontroluji aktuální uzavírky, práce na silnici a zácpy podél trasy...';
    statusEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    document.getElementById('traffic-auto-row').classList.add('hidden');
    trafficLayer.clearLayers();

    try {
      const incidents = await RoutingEngine.findTrafficIncidentsAlongRoute(route, key, 350);
      state.trafficIncidents = incidents;
      document.getElementById('btn-clear-traffic').classList.remove('hidden');

      if (!incidents.length) {
        statusEl.textContent = '✓ Podél celé trasy nejsou aktuálně hlášeny žádné uzavírky ani větší zácpy.';
        return;
      }

      statusEl.classList.add('hidden');
      renderTrafficResults();
    } catch (err) {
      statusEl.textContent = err.message;
      statusEl.classList.remove('hidden');
    }
  }

  function avoidTrafficIncident(inc) {
    addAvoidZone(inc.lat, inc.lon, inc.avoidRadiusKm || 0.8);
    showToast(`Přidána objížďka kolem: ${inc.label} (${inc.roadNum || formatKm(inc.routeKm)})`);
  }

  function handleAvoidAllClosures() {
    const closures = state.trafficIncidents.filter((i) => i.kind === 'closure' || i.severity >= 3);
    const targets = closures.length ? closures : state.trafficIncidents;
    if (!targets.length) return;

    targets.forEach((inc) => {
      state.avoidZones.push({
        id: uid(),
        lat: inc.lat,
        lon: inc.lon,
        radiusKm: inc.avoidRadiusKm || 0.8
      });
    });
    renderAvoidZones();
    updateAvoidBadge();
    triggerRouteCalculation();
    showToast(`Přidána objížďka kolem ${targets.length} uzavírek — přepočítávám trasu...`);
  }

  function renderTrafficResults() {
    trafficLayer.clearLayers();
    const listEl = document.getElementById('traffic-list');
    const autoRow = document.getElementById('traffic-auto-row');
    const avoidAllBtn = document.getElementById('btn-avoid-all-closures');
    const countLabel = document.getElementById('traffic-count-label');

    const incidents = state.trafficIncidents;
    const closuresCount = incidents.filter((i) => i.kind === 'closure').length;
    countLabel.textContent = `${incidents.length} událostí${closuresCount ? ` (${closuresCount} uzavírky)` : ''}`;
    avoidAllBtn.textContent =
      closuresCount > 0 ? `⛔ Objed ${closuresCount} uzavírky` : `⛔ Objed všechna omezení`;
    autoRow.classList.remove('hidden');

    listEl.innerHTML = '';
    const markerById = new Map();

    incidents.forEach((inc) => {
      const isClosure = inc.kind === 'closure';
      const markerCls = isClosure ? 'closure' : inc.kind === 'jam' ? 'jam' : '';
      const size = isClosure ? 31 : 28;

      if (inc.lineLatLngs && inc.lineLatLngs.length > 1) {
        L.polyline(inc.lineLatLngs, {
          color: isClosure ? '#dc2626' : inc.kind === 'jam' ? '#eab308' : '#ea580c',
          weight: 7,
          opacity: 0.9
        }).addTo(trafficLayer);
      }

      const icon = L.divIcon({
        className: '',
        html: `<div class="traffic-marker ${markerCls}" title="${escapeHtml(inc.description)}">${inc.icon}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2]
      });

      const kmTxt = `na ${inc.routeKm.toFixed(1).replace('.', ',')} km`;
      const marker = L.marker([inc.lat, inc.lon], { icon, zIndexOffset: isClosure ? 700 : 400 }).addTo(trafficLayer);
      marker.bindTooltip(`${inc.icon} ${inc.label}${inc.roadNum ? ' (' + inc.roadNum + ')' : ''} • ${kmTxt}`, {
        direction: 'top',
        offset: [0, -14]
      });
      markerById.set(inc.id, marker);

      const whereTxt = [inc.roadNum, inc.from && inc.to ? `${inc.from} → ${inc.to}` : inc.from || inc.to]
        .filter(Boolean)
        .join(' • ');

      const pop = document.createElement('div');
      pop.style.minWidth = '200px';
      pop.innerHTML = `
        <div style="font-weight:700;font-size:13px;margin-bottom:2px;">${inc.icon} ${escapeHtml(inc.label)}</div>
        <div style="font-size:11.5px;color:#334155;margin-bottom:4px;">${escapeHtml(inc.description)}</div>
        <div style="font-size:11px;color:#64748b;margin-bottom:8px;">${kmTxt}${inc.delayMin > 0 ? ` • zdržení +${inc.delayMin} min` : ''}${whereTxt ? '<br>' + escapeHtml(whereTxt) : ''}</div>
      `;
      const popBtn = document.createElement('button');
      popBtn.className = 'btn btn-danger btn-xs';
      popBtn.textContent = '⛔ Objed tuto uzavírku';
      popBtn.onclick = () => {
        map.closePopup();
        avoidTrafficIncident(inc);
      };
      pop.appendChild(popBtn);
      marker.bindPopup(pop);

      // Karta v bočním seznamu
      const item = document.createElement('div');
      item.className = `parking-item ${isClosure ? 'incident-closure' : ''}`;

      const tags = [];
      if (isClosure) tags.push('<span class="p-tag closure">Uzavírka</span>');
      if (inc.roadNum) tags.push(`<span class="p-tag">${escapeHtml(inc.roadNum)}</span>`);
      if (inc.delayMin > 0) tags.push(`<span class="p-tag paid">+${inc.delayMin} min</span>`);
      if (inc.lengthM >= 100) tags.push(`<span class="p-tag">${formatMeters(inc.lengthM)}</span>`);

      item.innerHTML = `
        <div class="parking-item-top">
          <span class="parking-name">${inc.icon} ${escapeHtml(inc.description)}</span>
          <span class="fuel-km-pill">${kmTxt}</span>
        </div>
        ${whereTxt ? `<div class="fuel-detour-text">${escapeHtml(whereTxt)}</div>` : ''}
        ${tags.length ? `<div class="parking-meta">${tags.join('')}</div>` : ''}
      `;

      const acts = document.createElement('div');
      acts.className = 'parking-item-actions';
      const bAvoid = document.createElement('button');
      bAvoid.className = `btn ${isClosure ? 'btn-danger' : 'btn-danger-soft'} btn-xs`;
      bAvoid.textContent = '⛔ Objed uzavírku';
      bAvoid.onclick = (ev) => {
        ev.stopPropagation();
        avoidTrafficIncident(inc);
      };
      acts.appendChild(bAvoid);
      item.appendChild(acts);

      item.onclick = () => {
        map.setView([inc.lat, inc.lon], 14);
        const mk = markerById.get(inc.id);
        if (mk) mk.openPopup();
      };

      listEl.appendChild(item);
    });

    listEl.classList.remove('hidden');
  }

  // ========== VÝLETNÍ BODY ZÁJMU (POI) ==========
  async function handleFindPoi() {
    const route = getActiveRoute();
    if (!route) return;

    const checked = Array.from(document.querySelectorAll('#poi-filters input:checked')).map((i) => i.value);
    const status = document.getElementById('poi-status');
    if (!checked.length) {
      showToast('Vyber alespoň jednu kategorii výletních míst.');
      return;
    }

    status.textContent = 'Hledám zajímavá místa v okolí trasy...';
    status.classList.remove('hidden');
    poiLayer.clearLayers();

    try {
      const pois = await RoutingEngine.findPoisAlongRoute(route.coords, checked);
      state.pois = pois;
      if (!pois.length) {
        status.textContent = 'V těsném okolí trasy se nepodařilo najít žádné body pro vybrané filtry.';
        return;
      }
      status.textContent = `Nalezeno ${pois.length} tipů na mapě — kliknutím na ikonu přidáš místo do výletu.`;

      pois.forEach((p) => {
        const icon = L.divIcon({
          className: '',
          html: `<div class="poi-marker" title="${escapeHtml(p.name)}">${p.icon}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        });
        const m = L.marker([p.lat, p.lon], { icon }).addTo(poiLayer);

        const wrap = document.createElement('div');
        wrap.innerHTML = `<div style="font-weight:700;font-size:13px;margin-bottom:2px;">${p.icon} ${escapeHtml(p.name)}</div>
                          <div style="font-size:11.5px;color:#64748b;margin-bottom:8px;">${escapeHtml(p.kind)}</div>`;
        const addBtn = document.createElement('button');
        addBtn.className = 'btn btn-primary btn-xs';
        addBtn.textContent = '+ Přidat jako zastávku výletu';
        addBtn.onclick = () => {
          map.closePopup();
          const insertIdx = Math.max(1, state.waypoints.length - 1);
          state.waypoints.splice(insertIdx, 0, { id: uid(), label: p.name, lat: p.lat, lon: p.lon });
          renderWaypointsList();
          renderMarkers();
          triggerRouteCalculation();
          showToast(`Přidána zastávka: ${p.name}`);
        };
        wrap.appendChild(addBtn);
        m.bindPopup(wrap);
      });
    } catch (err) {
      status.textContent = `Chyba při hledání POI: ${err.message}`;
    }
  }

  // ========== EXPORT PRO MAPY.COM, WAZE A SYGIC (GPX DATA) ==========
  function getSelectedWazeTarget(validWps) {
    if (!validWps || validWps.length < 2) return null;
    if (state.wazeTargetIdx >= 1 && state.wazeTargetIdx < validWps.length) {
      return { point: validWps[state.wazeTargetIdx], idx: state.wazeTargetIdx };
    }
    return { point: validWps[validWps.length - 1], idx: validWps.length - 1 };
  }

  function getExportLinks() {
    const validWps = getValidWaypoints();
    const route = getActiveRoute();
    if (validWps.length < 2 || !route) return null;

    const mapset = document.getElementById('mapy-mapset').value;
    const useTraffic = document.getElementById('mapy-traffic').checked;
    const navigate = document.getElementById('mapy-autonav').checked;
    const routeType =
      state.avoid.routeMode === 'shortest'
        ? 'car_short'
        : useTraffic
        ? 'car_fast_traffic'
        : 'car_fast';

    const mapyUrl = RouteExporter.buildMapyUrl(validWps, route, {
      mode: state.exportMode,
      maxVia: state.shapingCount,
      mapset,
      navigate,
      routeType
    });

    const selected = getSelectedWazeTarget(validWps);
    const wazeUrl = RouteExporter.buildWazeUrl(selected.point, true);
    const wazeLiveUrl = RouteExporter.buildWazeLiveMapUrl(validWps[0], selected.point);

    return { mapyUrl, wazeUrl, wazeLiveUrl, wazeTarget: selected };
  }

  function renderWazeStopsSelector(validWps, activeIdx) {
    const box = document.getElementById('waze-stops-box');
    const list = document.getElementById('waze-stops-list');
    if (!box || !list) return;

    // Zobrazíme výběr etap, pokud existuje alespoň 1 mezizastávka (celkem >= 3 body)
    if (!validWps || validWps.length < 3) {
      box.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    list.innerHTML = '';
    for (let i = 1; i < validWps.length; i++) {
      const wp = validWps[i];
      const isEnd = i === validWps.length - 1;
      const prefix = isEnd ? 'B (cíl)' : `Etapa ${i}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `waze-stop-chip ${i === activeIdx ? 'active' : ''}`;
      btn.innerHTML = `<span>${escapeHtml(prefix)}: ${escapeHtml(wp.label || 'Bod')}</span><span>${i === activeIdx ? '✓' : '→'}</span>`;
      btn.onclick = () => {
        state.wazeTargetIdx = i;
        updateExportPanel();
      };
      list.appendChild(btn);
    }
    box.classList.remove('hidden');
  }

  function updateExportPanel() {
    const validWps = getValidWaypoints();
    const links = getExportLinks();
    const notice = document.getElementById('export-empty-notice');
    const content = document.getElementById('export-content');

    if (!links) {
      notice.classList.remove('hidden');
      content.classList.add('hidden');
      shapingLayer.clearLayers();
      return;
    }

    notice.classList.add('hidden');
    content.classList.remove('hidden');

    // Mapy.com
    document.getElementById('link-mapy').href = links.mapyUrl;
    RouteExporter.renderQrSvg(document.getElementById('qr-mapy'), links.mapyUrl);

    // Waze
    const wTarget = links.wazeTarget;
    const isFinalDest = wTarget.idx === validWps.length - 1;
    const targetName = wTarget.point.label || (isFinalDest ? 'cíl' : `zastávka ${wTarget.idx}`);

    document.getElementById('link-waze').href = links.wazeUrl;
    document.getElementById('link-waze-live').href = links.wazeLiveUrl;
    document.getElementById('qr-waze-target').textContent = `Spustí Waze na: ${targetName}`;
    RouteExporter.renderQrSvg(document.getElementById('qr-waze'), links.wazeUrl);
    renderWazeStopsSelector(validWps, wTarget.idx);

    // Aktualizujeme QR modal (Mapy.com + Waze)
    document.getElementById('modal-link-mapy').href = links.mapyUrl;
    RouteExporter.renderQrSvg(document.getElementById('modal-qr-mapy'), links.mapyUrl);
    document.getElementById('modal-waze-title').textContent = isFinalDest ? 'Waze (cíl)' : `Waze (${targetName.slice(0, 22)})`;
    document.getElementById('modal-link-waze').href = links.wazeUrl;
    RouteExporter.renderQrSvg(document.getElementById('modal-qr-waze'), links.wazeUrl);

    renderShapingPreview();
  }

  /**
   * Když je uživatel na záložce Sygic & Mapy, zobrazí na mapě jemné body tvarovacích průjezdů.
   */
  function renderShapingPreview() {
    shapingLayer.clearLayers();
    if (state.activeTab !== 'export' || state.exportMode !== 'exact') return;
    const validWps = getValidWaypoints();
    const route = getActiveRoute();
    if (validWps.length < 2 || !route) return;

    const via = RouteExporter.getExportViaPoints(validWps, route, 'exact', state.shapingCount);
    via.forEach((p, i) => {
      if (p.isUser) return;
      L.circleMarker([p.lat, p.lon], {
        radius: 5,
        color: '#ffffff',
        weight: 2,
        fillColor: '#f97316',
        fillOpacity: 0.95
      })
        .bindTooltip(`Průjezdní bod pro Sygic/Mapy #${i + 1}`)
        .addTo(shapingLayer);
    });
  }

  function handleDownloadGpx() {
    const validWps = getValidWaypoints();
    const route = getActiveRoute();
    if (validWps.length < 2 || !route) return;

    const xml = RouteExporter.buildGpxXml(validWps, route, state.elevation, {
      includeWpt: document.getElementById('gpx-inc-wpt').checked,
      includeRte: document.getElementById('gpx-inc-rte').checked,
      includeTrk: document.getElementById('gpx-inc-trk').checked,
      mode: state.exportMode,
      maxVia: Math.max(12, state.shapingCount)
    });

    const slug = (s) =>
      (s || 'bod')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .toLowerCase()
        .slice(0, 22);

    const filename = `vylet-${slug(validWps[0].label)}-${slug(validWps[validWps.length - 1].label)}.gpx`;
    RouteExporter.downloadGpx(filename, xml);
    showToast(`Soubor ${filename} stažen — připraven pro Sygic i Mapy.com`);
  }

  // ========== POVOLENÉ TYPY SILNIC (MAPFACTOR STYL) A PRESETY ==========
  function renderRoadClassesList() {
    const container = document.getElementById('mf-road-classes-list');
    if (!container) return;
    container.innerHTML = '';

    ROAD_CLASS_META.forEach((meta) => {
      const isEnabled = Boolean(state.avoid.roadClasses[meta.key]);
      const row = document.createElement('label');
      row.className = `mf-road-row ${isEnabled ? 'enabled' : 'disabled'}`;
      row.dataset.roadKey = meta.key;

      row.innerHTML = `
        <div class="mf-road-info">
          <div class="mf-road-name">${escapeHtml(meta.name)}</div>
          <div class="mf-road-sub">${escapeHtml(meta.desc)}</div>
        </div>
        <div class="mf-road-right">
          <span class="mf-state-pill">${isEnabled ? 'Povoleno' : 'Zakázáno'}</span>
          <input type="checkbox" ${isEnabled ? 'checked' : ''} />
          <span class="switch"></span>
        </div>
      `;

      const cb = row.querySelector('input');
      cb.addEventListener('change', () => {
        state.avoid.roadClasses[meta.key] = cb.checked;
        persistAvoidSettings();
        renderRoadClassesList();
        updateActiveRoadsSummary();
        updateAvoidBadge();
        triggerRouteCalculation();
      });

      container.appendChild(row);
    });
  }

  function updateActiveRoadsSummary() {
    const summaryEl = document.getElementById('active-roads-summary');
    if (!summaryEl) return;
    const disabledNames = ROAD_CLASS_META.filter((m) => !state.avoid.roadClasses[m.key]).map((m) => m.name);
    if (state.avoid.tolls === 'forbid') disabledNames.push('Mýto');
    if (disabledNames.length === 0) {
      summaryEl.textContent = 'Všechny typy silnic povoleny';
    } else if (disabledNames.length <= 3) {
      summaryEl.textContent = `Zakázáno: ${disabledNames.join(', ')}`;
    } else {
      summaryEl.textContent = `Zakázáno: ${disabledNames.slice(0, 2).join(', ')} (+${disabledNames.length - 2} další)`;
    }
  }

  function syncAvoidControlsFromState() {
    renderRoadClassesList();
    updateActiveRoadsSummary();

    const mode = state.avoid.routeMode || 'fastest';
    document.querySelectorAll('#preset-grid .preset-chip').forEach((c) => {
      c.classList.toggle('active', c.dataset.mode === mode);
    });

    document.querySelectorAll('.segmented').forEach((seg) => {
      const key = seg.dataset.setting;
      const val = state.avoid[key];
      seg.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === val);
      });
    });

    document.getElementById('opt-unpaved').checked = state.avoid.unpaved;
    document.getElementById('opt-ferries').checked = state.avoid.ferries;
    document.getElementById('opt-tunnels').checked = state.avoid.tunnels;
    document.getElementById('opt-bridges').checked = state.avoid.bridges;
    document.getElementById('opt-borders').checked = state.avoid.borders;

    const sub = document.getElementById('mf-profile-subtitle');
    if (sub) {
      sub.textContent = `Výpočet: ${MODE_LABELS[mode] || mode} • nastavení se ukládá`;
    }

    updateAvoidBadge();
  }

  function updateAvoidBadge() {
    let count = 0;
    Object.values(state.avoid.roadClasses).forEach((enabled) => {
      if (!enabled) count++;
    });
    if (state.avoid.tolls !== 'allow') count++;
    if (state.avoid.unpaved) count++;
    if (state.avoid.ferries) count++;
    if (state.avoid.tunnels) count++;
    if (state.avoid.bridges) count++;
    if (state.avoid.borders) count++;
    count += state.avoidZones.length;

    const badge = document.getElementById('avoid-count-badge');
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  /**
   * Přepne režim výpočtu trasy:
   * - fastest / shortest / economy: NEMĚNÍ uživatelovy Povolené typy silnic!
   * - alpy: nastaví dlouhý alpský režim (hlavní tahy a dálnice povoleny, 3. třída a cesty zakázány).
   */
  function applyRouteMode(mode) {
    if (!MODE_LABELS[mode]) return;
    state.avoid.routeMode = mode;

    if (mode === 'alpy') {
      state.avoid.roadClasses = { ...ALPY_ROADS_CONFIG.roadClasses };
      state.avoid.tolls = ALPY_ROADS_CONFIG.tolls;
      state.avoid.unpaved = ALPY_ROADS_CONFIG.unpaved;
      state.avoid.ferries = ALPY_ROADS_CONFIG.ferries;
    }

    persistAvoidSettings();
    syncAvoidControlsFromState();
    triggerRouteCalculation();
  }

  // ========== ULOŽENÉ VÝLETY (localStorage) ==========
  function loadSavedTrips() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_TRIPS_KEY) || '[]');
    } catch (_) {
      return [];
    }
  }

  function saveTripsToStorage(trips) {
    localStorage.setItem(STORAGE_TRIPS_KEY, JSON.stringify(trips));
  }

  function renderSavedTrips() {
    const trips = loadSavedTrips();
    const list = document.getElementById('saved-trips-list');
    list.innerHTML = '';

    if (!trips.length) {
      list.innerHTML = '<p class="hint-text">Zatím nemáš uložený žádný vlastní výlet.</p>';
      return;
    }

    trips.forEach((trip) => {
      const row = document.createElement('div');
      row.className = 'saved-trip-item';

      const info = document.createElement('div');
      info.className = 'saved-trip-info';
      info.innerHTML = `<strong>${escapeHtml(trip.name)}</strong><span>${trip.waypoints.length} bodů • ${trip.distanceText || ''}</span>`;
      info.onclick = () => {
        state.waypoints = trip.waypoints.map((w) => ({ id: uid(), ...w }));
        state.avoid = trip.avoid && trip.avoid.roadClasses
          ? cloneAvoid(trip.avoid)
          : cloneAvoid(DEFAULT_AVOID);
        persistAvoidSettings();
        state.avoidZones = (trip.avoidZones || []).map((z) => ({ id: uid(), ...z }));
        syncAvoidControlsFromState();
        renderWaypointsList();
        renderMarkers();
        renderAvoidZones();
        switchTab('plan');
        triggerRouteCalculation();
        showToast(`Načten výlet: ${trip.name}`);
      };

      const del = document.createElement('button');
      del.className = 'text-btn danger';
      del.textContent = 'Smazat';
      del.onclick = () => {
        const updated = loadSavedTrips().filter((t) => t.id !== trip.id);
        saveTripsToStorage(updated);
        renderSavedTrips();
      };

      row.appendChild(info);
      row.appendChild(del);
      list.appendChild(row);
    });
  }

  function handleSaveCurrentTrip() {
    const validWps = getValidWaypoints();
    if (validWps.length < 2) {
      showToast('Nejprve naplánuj trasu (alespoň 2 body).');
      return;
    }
    const input = document.getElementById('input-trip-name');
    const name = input.value.trim() || `${validWps[0].label} → ${validWps[validWps.length - 1].label}`;
    const route = getActiveRoute();

    const trips = loadSavedTrips();
    trips.unshift({
      id: uid(),
      name,
      distanceText: route ? `${formatKm(route.distanceKm)}, ${formatDuration(route.timeSec)}` : '',
      waypoints: validWps.map(({ label, lat, lon }) => ({ label, lat, lon })),
      avoid: cloneAvoid(state.avoid),
      avoidZones: state.avoidZones.map(({ lat, lon, radiusKm }) => ({ lat, lon, radiusKm })),
      savedAt: Date.now()
    });
    saveTripsToStorage(trips.slice(0, 30));
    input.value = '';
    renderSavedTrips();
    showToast(`Výlet "${name}" uložen`);
  }

  function loadSampleTrip(key) {
    const sample = SAMPLE_TRIPS[key];
    if (!sample) return;
    state.waypoints = sample.waypoints.map((w) => ({ id: uid(), ...w }));
    state.avoidZones = [];
    renderAvoidZones();
    if (sample.noHighway) {
      state.avoid.roadClasses.motorway = false;
      state.avoid.tolls = 'forbid';
    }
    applyRouteMode(sample.mode || 'fastest');
    renderWaypointsList();
    renderMarkers();
    switchTab('plan');
    showToast(`Ukázkový výlet: ${sample.name}`);
  }

  // ========== PŘEPÍNÁNÍ ZÁLOŽEK ==========
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const isAct = b.dataset.tab === tabName;
      b.classList.toggle('active', isAct);
      b.setAttribute('aria-selected', String(isAct));
    });
    document.querySelectorAll('.tab-content').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `tab-${tabName}`);
    });
    if (tabName === 'export') {
      updateExportPanel();
    } else {
      shapingLayer.clearLayers();
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ========== PROPOJENÍ UDÁLOSTÍ ==========
  function bindEvents() {
    // Záložky
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Režimy výpočtu trasy (Nejrychlejší / Nejkratší / Ekonomy / Alpy)
    document.querySelectorAll('#preset-grid .preset-chip').forEach((chip) => {
      chip.addEventListener('click', () => applyRouteMode(chip.dataset.mode));
    });
    document.getElementById('btn-jump-roads').addEventListener('click', () => switchTab('roads'));

    // Ovládání bodů trasy
    document.getElementById('btn-add-stop').addEventListener('click', () => {
      const insertIdx = Math.max(1, state.waypoints.length - 1);
      state.waypoints.splice(insertIdx, 0, { id: uid(), label: '', lat: null, lon: null });
      renderWaypointsList();
    });

    document.getElementById('btn-roundtrip').addEventListener('click', () => {
      const valid = getValidWaypoints();
      if (valid.length < 2) {
        showToast('Zadej nejprve alespoň start a jeden cílový bod.');
        return;
      }
      const start = valid[0];
      state.waypoints.push({ id: uid(), label: start.label, lat: start.lat, lon: start.lon });
      renderWaypointsList();
      renderMarkers();
      triggerRouteCalculation();
      showToast('Přidán návrat do startu (okružní výlet)');
    });

    document.getElementById('btn-reverse').addEventListener('click', () => {
      state.waypoints.reverse();
      renderWaypointsList();
      renderMarkers();
      triggerRouteCalculation();
    });

    document.getElementById('btn-clear').addEventListener('click', () => {
      state.waypoints = [
        { id: uid(), label: '', lat: null, lon: null },
        { id: uid(), label: '', lat: null, lon: null }
      ];
      state.pois = [];
      poiLayer.clearLayers();
      clearParkingResults();
      clearFuelResults();
      clearBreakResults();
      document.getElementById('poi-status').classList.add('hidden');
      renderWaypointsList();
      renderMarkers();
      triggerRouteCalculation();
    });

    document.getElementById('btn-locate-start').addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('Prohlížeč nepodporuje zjištění polohy.');
        return;
      }
      showToast('Zjišťuji tvoji polohu...');
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const { latitude, longitude } = pos.coords;
          await setWaypointCoords(0, latitude, longitude);
          map.setView([latitude, longitude], 12);
        },
        () => showToast('Polohu se nepodařilo získat (zkontroluj oprávnění).'),
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });

    // Rychlý export z přehledu trasy
    document.getElementById('quick-mapy-btn').addEventListener('click', () => {
      const links = getExportLinks();
      if (links) window.open(links.mapyUrl, '_blank', 'noopener');
    });
    document.getElementById('quick-waze-btn').addEventListener('click', () => {
      const links = getExportLinks();
      if (links) window.open(links.wazeUrl, '_blank', 'noopener');
    });
    document.getElementById('quick-sygic-gpx-btn').addEventListener('click', handleDownloadGpx);
    document.getElementById('quick-qr-btn').addEventListener('click', () => {
      updateExportPanel();
      document.getElementById('qr-modal').classList.remove('hidden');
    });

    // QR Modal
    document.getElementById('btn-close-modal').addEventListener('click', () => {
      document.getElementById('qr-modal').classList.add('hidden');
    });
    document.getElementById('qr-modal').addEventListener('click', (ev) => {
      if (ev.target.id === 'qr-modal') ev.target.classList.add('hidden');
    });
    document.getElementById('modal-btn-gpx').addEventListener('click', handleDownloadGpx);

    // Parkoviště v cíli
    document.getElementById('btn-find-parking').addEventListener('click', handleFindParkingAtDestination);
    document.getElementById('btn-clear-parking').addEventListener('click', clearParkingResults);
    document.getElementById('parking-free-only').addEventListener('change', () => renderParkingResults(false));
    document.getElementById('parking-radius').addEventListener('change', () => {
      if (state.parkingOrigin) handleFindParkingAtDestination();
    });

    // Čerpací stanice po trase
    document.getElementById('btn-find-fuel').addEventListener('click', handleFindFuelAlongRoute);
    document.getElementById('btn-clear-fuel').addEventListener('click', clearFuelResults);
    document.getElementById('fuel-max-dist').addEventListener('change', () => {
      if (state.fuelStations.length > 0) handleFindFuelAlongRoute();
    });
    document.querySelectorAll('#fuel-filter-chips .f-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.fuelFilter = chip.dataset.fuel;
        document.querySelectorAll('#fuel-filter-chips .f-chip').forEach((c) => {
          c.classList.toggle('active', c === chip);
        });
        renderFuelResults();
      });
    });

    // Přestávky na kávu (McDonald's / odpočívadla / kavárny)
    document.getElementById('btn-find-breaks').addEventListener('click', handleFindBreaksAlongRoute);
    document.getElementById('btn-clear-breaks').addEventListener('click', clearBreakResults);
    document.getElementById('btn-auto-add-breaks').addEventListener('click', handleAutoAddRecommendedBreaks);
    document.getElementById('break-recommended-only').addEventListener('change', renderBreakResults);
    document.getElementById('break-interval').addEventListener('change', () => {
      if (state.breakStops.length > 0) handleFindBreaksAlongRoute();
    });
    document.querySelectorAll('#break-type-chips .b-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        state.breakType = chip.dataset.btype;
        document.querySelectorAll('#break-type-chips .b-chip').forEach((c) => {
          c.classList.toggle('active', c === chip);
        });
        if (state.breakStops.length > 0) handleFindBreaksAlongRoute();
      });
    });

    // POI
    document.getElementById('btn-find-poi').addEventListener('click', handleFindPoi);

    // Kalkulačka paliva
    document.getElementById('input-consumption').addEventListener('input', (e) => {
      state.fuelConsumption = Math.max(0.1, parseFloat(e.target.value) || 6.8);
      updateFuelStat();
    });
    document.getElementById('input-fuel-price').addEventListener('input', (e) => {
      state.fuelPrice = Math.max(1, parseFloat(e.target.value) || 37.5);
      updateFuelStat();
    });

    // Další omezení — segmentované volby
    document.querySelectorAll('.segmented').forEach((seg) => {
      seg.querySelectorAll('button').forEach((btn) => {
        btn.addEventListener('click', () => {
          const setting = seg.dataset.setting;
          state.avoid[setting] = btn.dataset.val;
          persistAvoidSettings();
          syncAvoidControlsFromState();
          triggerRouteCalculation();
        });
      });
    });

    // Další omezení — přepínače
    const boolMap = {
      'opt-unpaved': 'unpaved',
      'opt-ferries': 'ferries',
      'opt-tunnels': 'tunnels',
      'opt-bridges': 'bridges',
      'opt-borders': 'borders'
    };
    Object.entries(boolMap).forEach(([id, key]) => {
      document.getElementById(id).addEventListener('change', (e) => {
        state.avoid[key] = e.target.checked;
        persistAvoidSettings();
        updateAvoidBadge();
        triggerRouteCalculation();
      });
    });

    // Zakázané zóny
    document.getElementById('btn-add-zone').addEventListener('click', () => {
      setZoneDrawingMode(!state.drawingZone);
    });
    document.getElementById('btn-cancel-zone').addEventListener('click', () => {
      setZoneDrawingMode(false);
    });
    document.getElementById('zone-radius').addEventListener('input', (e) => {
      state.zoneRadiusKm = parseFloat(e.target.value);
      const txt = `${state.zoneRadiusKm.toFixed(1).replace('.', ',')} km`;
      document.getElementById('zone-radius-label').textContent = txt;
      document.getElementById('banner-radius').textContent = txt;
    });
    document.getElementById('btn-clear-zones').addEventListener('click', () => {
      state.avoidZones = [];
      renderAvoidZones();
      updateAvoidBadge();
      triggerRouteCalculation();
    });

    // Export nastavení
    document.querySelectorAll('input[name="export-mode"]').forEach((radio) => {
      radio.addEventListener('change', (e) => {
        state.exportMode = e.target.value;
        document.getElementById('shaping-count-row').classList.toggle('hidden', state.exportMode !== 'exact');
        updateExportPanel();
      });
    });
    document.getElementById('input-shaping-count').addEventListener('input', (e) => {
      state.shapingCount = parseInt(e.target.value, 10);
      document.getElementById('shaping-count-label').textContent = String(state.shapingCount);
      updateExportPanel();
    });
    document.getElementById('mapy-mapset').addEventListener('change', updateExportPanel);
    document.getElementById('mapy-traffic').addEventListener('change', updateExportPanel);
    document.getElementById('mapy-autonav').addEventListener('change', updateExportPanel);
    document.getElementById('btn-download-gpx').addEventListener('click', handleDownloadGpx);

    document.getElementById('btn-copy-mapy').addEventListener('click', async () => {
      const links = getExportLinks();
      if (!links) return;
      await navigator.clipboard.writeText(links.mapyUrl);
      showToast('Odkaz pro Mapy.com zkopírován do schránky');
    });
    document.getElementById('btn-copy-waze').addEventListener('click', async () => {
      const links = getExportLinks();
      if (!links) return;
      await navigator.clipboard.writeText(links.wazeUrl);
      showToast('Odkaz pro Waze zkopírován do schránky');
    });

    // Uložené a ukázkové výlety
    document.getElementById('btn-save-trip').addEventListener('click', handleSaveCurrentTrip);
    document.querySelectorAll('.sample-trip-btn').forEach((btn) => {
      btn.addEventListener('click', () => loadSampleTrip(btn.dataset.sample));
    });

    // Volitelný Mapy.com API klíč
    document.getElementById('btn-save-mapy-key').addEventListener('click', () => {
      const key = document.getElementById('input-mapy-key').value.trim();
      if (!key) {
        localStorage.removeItem(STORAGE_MAPY_KEY);
        document.getElementById('btn-layer-mapy').classList.add('hidden');
        switchBaseLayer('osm');
        showToast('Mapy.com klíč odstraněn');
        return;
      }
      localStorage.setItem(STORAGE_MAPY_KEY, key);
      enableMapyTileLayer(key);
      switchBaseLayer('mapy-basic');
      showToast('Podkladová vrstva Mapy.com aktivována');
    });

    // Přepínač vrstev mapy
    document.querySelectorAll('.layer-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchBaseLayer(btn.dataset.layer));
    });

    // Mobilní sidebar
    document.getElementById('btn-toggle-sidebar').addEventListener('click', () => {
      document.getElementById('sidebar').classList.add('collapsed');
    });
    document.getElementById('btn-open-sidebar').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('collapsed');
    });
  }

  // ========== START ==========
  document.addEventListener('DOMContentLoaded', () => {
    initMap();
    bindEvents();
    syncAvoidControlsFromState();
    renderWaypointsList();
    renderSavedTrips();
  });
})();
