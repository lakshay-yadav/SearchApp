/**
 * location.js
 * Resolves a requested locality to its best Nominatim result. Prefer the
 * actual administrative/place boundary so an "Entire City" search does not
 * accidentally use a nearby station, building, or tiny point bounding box.
 */
(function (global) {
  const IFModules = (global.IFModules = global.IFModules || {});
  const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';

  function estimateBoundingBoxAreaKm2(bbox) {
    if (!bbox || bbox.length !== 4) return 0;
    const [south, north, west, east] = bbox;
    const midLatRad = ((south + north) / 2) * (Math.PI / 180);
    const latKm = Math.abs(north - south) * 111.32;
    const lonKm = Math.abs(east - west) * 111.32 * Math.cos(midLatRad);
    return Math.round(latKm * lonKm);
  }

  function buildNominatimUrl({ city, state, country, structured = false }) {
    const url = new URL(NOMINATIM_ENDPOINT);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');
    url.searchParams.set('limit', '10');
    url.searchParams.set('accept-language', 'en');
    if (structured) {
      url.searchParams.set('city', city.trim());
      if (state && state.trim()) url.searchParams.set('state', state.trim());
      url.searchParams.set('country', country.trim());
    } else {
      url.searchParams.set('q', [city, state, country].map((p) => (p || '').trim()).filter(Boolean).join(', '));
    }
    return url.toString();
  }

  function normalizeText(value) {
    return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function pickBestCandidate(results, requested = {}) {
    if (!Array.isArray(results) || results.length === 0) return null;
    const wantedCity = normalizeText(requested.city);
    const wantedState = normalizeText(requested.state);
    const wantedCountry = normalizeText(requested.country);

    function score(item) {
      const address = item.address || {};
      const locality = normalizeText(address.city || address.town || address.municipality || address.village || address.county || item.name);
      const state = normalizeText(address.state || address.region || address.state_district);
      const country = normalizeText(address.country);
      const cls = String(item.class || '').toLowerCase();
      const type = String(item.type || '').toLowerCase();
      const osmType = String(item.osm_type || '').toLowerCase();
      let value = Number(item.importance || 0) * 10;

      // Strongly prefer a named city/town administrative boundary.
      if (cls === 'boundary' && type === 'administrative') value += 120;
      if (['city', 'town', 'municipality'].includes(type)) value += 70;
      else if (['village', 'borough', 'district', 'county', 'suburb'].includes(type)) value += 35;
      if (osmType === 'relation') value += 25;
      else if (osmType === 'way') value += 15;
      if (cls === 'place') value += 15;
      if (cls === 'amenity' || cls === 'railway' || cls === 'shop' || cls === 'tourism' || cls === 'building') value -= 100;

      if (wantedCity && locality === wantedCity) value += 100;
      else if (wantedCity && (locality.includes(wantedCity) || wantedCity.includes(locality))) value += 35;
      if (wantedState && state && (state === wantedState || state.includes(wantedState) || wantedState.includes(state))) value += 25;
      if (wantedCountry && country && (country === wantedCountry || country.includes(wantedCountry))) value += 20;

      // Prefer candidates with a usable extent over point-like POIs.
      if (Array.isArray(item.boundingbox) && item.boundingbox.length === 4) {
        const box = item.boundingbox.map(Number);
        const area = estimateBoundingBoxAreaKm2([box[0], box[1], box[2], box[3]]);
        if (area > 1) value += 10;
        if (area > 10) value += 10;
      }
      return value;
    }

    return [...results].sort((a, b) => score(b) - score(a))[0] || null;
  }

  function toOverpassAreaId(osmType, osmId) {
    const id = Number(osmId);
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    if (osmType === 'relation') return 3600000000 + id;
    if (osmType === 'way') return 2400000000 + id;
    return null;
  }

  async function geocodeLocation({ city, state, country }, signal) {
    if (!city || !state || !country) {
      throw new Error('City, State/Region, and Country are all required.');
    }

    const fetchNominatim = async (structured) => {
      const response = await fetch(buildNominatimUrl({ city, state, country, structured }), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal
      });
      if (response.status === 429) throw new Error('Nominatim rate limit reached. Please wait a few seconds and try again.');
      if (!response.ok) throw new Error(`Location lookup failed (HTTP ${response.status}). Please try again.`);
      return response.json();
    };

    let results = await fetchNominatim(false);
    let best = pickBestCandidate(results, { city, state, country });

    // Try structured search if the free-text result is not a meaningful locality boundary.
    const isUsefulBoundary = best && best.class === 'boundary' && best.type === 'administrative' && ['relation', 'way'].includes(best.osm_type);
    if (!isUsefulBoundary) {
      await new Promise((resolve) => setTimeout(resolve, 1100));
      const structuredResults = await fetchNominatim(true);
      const combined = [...(Array.isArray(results) ? results : []), ...(Array.isArray(structuredResults) ? structuredResults : [])];
      best = pickBestCandidate(combined, { city, state, country });
    }

    if (!best || !Array.isArray(best.boundingbox) || best.boundingbox.length !== 4) {
      throw new Error(`Could not find a usable location for "${city}, ${state}, ${country}". Try a nearby major city or check the spelling.`);
    }

    const boundingBox = best.boundingbox.map(Number);
    if (boundingBox.some((n) => !Number.isFinite(n))) throw new Error('Nominatim returned an invalid location boundary.');
    const osmType = String(best.osm_type || '').toLowerCase();
    const osmId = best.osm_id ? Number(best.osm_id) : null;
    const areaId = toOverpassAreaId(osmType, osmId);
    const address = best.address || {};

    return {
      displayName: best.display_name,
      lat: Number(best.lat),
      lon: Number(best.lon),
      osmType: osmType || null,
      osmId,
      areaId,
      boundingBox,
      areaKm2: estimateBoundingBoxAreaKm2(boundingBox),
      city: address.city || address.town || address.municipality || address.village || city.trim(),
      state: address.state || address.region || state.trim(),
      country: address.country || country.trim()
    };
  }

  IFModules.location = {
    estimateBoundingBoxAreaKm2,
    buildNominatimUrl,
    pickBestCandidate,
    toOverpassAreaId,
    geocodeLocation
  };
})(typeof window !== 'undefined' ? window : globalThis);
