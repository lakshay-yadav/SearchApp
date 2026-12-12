/**
 * osm-search.js
 * Integrates the 3-batch Overpass strategy, 90s timeout, 2-attempt retry per endpoint,
 * strict JSON/remark parsing, and partial-batch resilience into the browser UI.
 */
(function (global) {
  const IFModules = (global.IFModules = global.IFModules || {});

  // Use mirrors that have returned valid Overpass JSON in the user's CLI tests.
  // Avoid private.coffee (its OSM database socket was unavailable) and kumi
  // (returned an HTML page instead of JSON in the user's tests).
  const OVERPASS_ENDPOINTS = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
  ];

  const REQUEST_TIMEOUT_MS = 90000;
  const MAX_ATTEMPTS_PER_ENDPOINT = 2;
  const BASE_RETRY_DELAY_MS = 2000;
  const MAX_BBOX_SPAN_DEG = 0.25;

  const BATCHES = [
    {
      name: 'Schools',
      categoryIds: ['schools']
    },
    {
      name: 'Colleges and preschools',
      categoryIds: ['colleges', 'preschools']
    },
    {
      name: 'Coaching, training and libraries',
      categoryIds: ['coaching', 'dance_music', 'training', 'libraries', 'other_edu']
    },
    {
      name: 'Sports and water parks',
      categoryIds: ['sports', 'water_parks']
    }
  ];

  function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(resolve, ms);
      if (signal) {
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      }
    });
  }

  function normalizeWebsite(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return '';
  }

  function buildAddress(tags = {}) {
    if (tags['addr:full']) {
      return String(tags['addr:full']).trim();
    }

    const streetPart = [tags['addr:housenumber'], tags['addr:street']]
      .filter(Boolean)
      .join(' ')
      .trim();

    const parts = [
      tags['addr:housename'],
      streetPart,
      tags['addr:neighbourhood'] || tags['addr:suburb'] || tags['addr:quarter'],
      tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
      tags['addr:state'],
      tags['addr:postcode']
    ]
      .map((p) => (p ? String(p).trim() : ''))
      .filter(Boolean);

    const uniqueParts = parts.filter((part, idx) => idx === 0 || part.toLowerCase() !== parts[idx - 1].toLowerCase());
    return uniqueParts.join(', ');
  }

  function getSafeBoundingBox(location) {
    const [south, north, west, east] = location.boundingBox;
    const latSpan = Math.abs(north - south);
    const lonSpan = Math.abs(east - west);

    if (latSpan <= MAX_BBOX_SPAN_DEG && lonSpan <= MAX_BBOX_SPAN_DEG) {
      return [south, north, west, east];
    }

    const half = MAX_BBOX_SPAN_DEG / 2;
    return [
      Number((location.lat - half).toFixed(5)),
      Number((location.lat + half).toFixed(5)),
      Number((location.lon - half).toFixed(5)),
      Number((location.lon + half).toFixed(5))
    ];
  }

  /**
   * Builds an Overpass QL query for a batch of category IDs.
   */
  function buildOverpassQuery({ location, selectedCategoryIds, radiusKm = 'city' }) {
    const { getCategoryById } = IFModules.categories;
    const uniqueSelectors = new Set();

    for (const catId of selectedCategoryIds || []) {
      const cat = getCategoryById(catId);
      if (cat && Array.isArray(cat.osmSelectors)) cat.osmSelectors.forEach((sel) => uniqueSelectors.add(sel));
    }
    if (uniqueSelectors.size === 0) throw new Error('Please select at least one institution category.');

    let scopeFilter = '';
    if (radiusKm === 'city' || !radiusKm) {
      // Use Nominatim's returned bounding box. Overpass area IDs are not
      // consistently available/ready on every mirror, which caused valid
      // searches to return zero results. A bbox is directly supported by all
      // Overpass instances and avoids that dependency.
      if (Array.isArray(location.boundingBox) && location.boundingBox.length === 4) {
        const [south, north, west, east] = location.boundingBox;
        scopeFilter = `(${south},${west},${north},${east})`;
      } else {
        throw new Error('The selected location has no usable bounding box.');
      }
    } else {
      const radiusMeters = Math.round(Number(radiusKm) * 1000);
      if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) throw new Error('Invalid search radius.');
      scopeFilter = `(around:${radiusMeters},${location.lat},${location.lon})`;
    }

    const lines = Array.from(uniqueSelectors).map((sel) => `  nwr${sel}${scopeFilter};`);
    return `[out:json][timeout:80];\n(\n${lines.join('\n')}\n);\nout center tags;`;
  }

  async function fetchWithTimeout(url, options, parentSignal, timeoutMs) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(new Error('Request timed out')), timeoutMs);

    const onParentAbort = () => controller.abort(parentSignal.reason);
    if (parentSignal) {
      if (parentSignal.aborted) {
        clearTimeout(timeoutId);
        throw new DOMException('Aborted', 'AbortError');
      }
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timeoutId);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }
  }

  function parseJsonResponse(status, rawText, serviceName) {
    const text = (rawText || '').trim();

    if (status < 200 || status >= 300) {
      throw new Error(`${serviceName} returned HTTP ${status}: ${text.substring(0, 180)}`);
    }

    if (!text || (text.charAt(0) !== '{' && text.charAt(0) !== '[')) {
      throw new Error(`${serviceName} returned non-JSON content (HTTP ${status}).`);
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new Error(`${serviceName} returned invalid JSON: ${err.message}`);
    }

    if (data && data.remark) {
      throw new Error(`${serviceName} reported: ${data.remark}`);
    }

    if (!data || !Array.isArray(data.elements)) {
      throw new Error(`${serviceName} response does not contain an elements array.`);
    }

    return data;
  }

  async function queryOverpass(query, { signal, onProgress, batchLabel = '' } = {}) {
    const body = `data=${encodeURIComponent(query)}`;
    const errors = [];

    for (let endpointIndex = 0; endpointIndex < OVERPASS_ENDPOINTS.length; endpointIndex++) {
      const endpoint = OVERPASS_ENDPOINTS[endpointIndex];
      const host = new URL(endpoint).hostname;

      for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_ENDPOINT; attempt++) {
        if (onProgress) {
          onProgress(`${batchLabel}: Trying ${host} (attempt ${attempt + 1}/${MAX_ATTEMPTS_PER_ENDPOINT})...`);
        }

        try {
          const response = await fetchWithTimeout(
            endpoint,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                Accept: 'application/json'
              },
              body
            },
            signal,
            REQUEST_TIMEOUT_MS
          );

          const rawText = await response.text();
          const data = parseJsonResponse(response.status, rawText, host);

          return {
            success: true,
            elements: data.elements,
            endpoint: host,
            error: null
          };
        } catch (err) {
          if (signal && signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const message = err.message || String(err);
          errors.push(`${host}: ${message}`);

          if (attempt + 1 < MAX_ATTEMPTS_PER_ENDPOINT) {
            await sleep(BASE_RETRY_DELAY_MS * (attempt + 1), signal);
          }
        }
      }

      if (endpointIndex + 1 < OVERPASS_ENDPOINTS.length) {
        await sleep(1500, signal);
      }
    }

    return {
      success: false,
      elements: [],
      endpoint: null,
      error: errors.join(' | ')
    };
  }

  /**
   * Executes the 3-batch Overpass search filtered to the user's selected categories.
   * Returns { elements, batchResults } so partial successes are preserved.
   */
  async function fetchInstitutionsBatched({ location, selectedCategoryIds, radiusKm, signal, onProgress }) {
    const selectedSet = new Set(selectedCategoryIds);
    const activeBatches = BATCHES.map((b) => ({
      name: b.name,
      categoryIds: b.categoryIds.filter((id) => selectedSet.has(id))
    })).filter((b) => b.categoryIds.length > 0);

    const allElementsMap = new Map();
    const batchResults = [];

    for (let i = 0; i < activeBatches.length; i++) {
      const batch = activeBatches[i];
      const batchLabel = `Batch ${i + 1}/${activeBatches.length} (${batch.name})`;

      const query = buildOverpassQuery({
        location,
        selectedCategoryIds: batch.categoryIds,
        radiusKm
      });

      const result = await queryOverpass(query, { signal, onProgress, batchLabel });

      batchResults.push({
        name: batch.name,
        success: result.success,
        endpoint: result.endpoint,
        elementCount: result.elements.length,
        error: result.error
      });

      if (result.success) {
        for (const el of result.elements) {
          const id = `${el.type}/${el.id}`;
          if (!allElementsMap.has(id)) {
            allElementsMap.set(id, el);
          }
        }
      }

      if (i + 1 < activeBatches.length) {
        await sleep(2000, signal);
      }
    }

    const failedBatches = batchResults.filter((b) => !b.success);
    if (failedBatches.length === batchResults.length) {
      throw new Error(
        `All Overpass servers failed for all batches. Last error: ${failedBatches[0]?.error || 'Server busy'}`
      );
    }

    return {
      elements: Array.from(allElementsMap.values()),
      batchResults
    };
  }

  function metadataRichnessScore(record) {
    let score = 0;
    if (record.hasPhone) score += 2;
    if (record.hasEmail) score += 2;
    if (record.hasWebsite) score += 2;
    if (record.address) score += 1;
    if (record.postalCode) score += 1;
    if (record.osmId.startsWith('way/') || record.osmId.startsWith('relation/')) score += 0.5;
    return score;
  }

  function normalizeAndDeduplicate(elements = [], location, selectedCategoryIds = []) {
    const { classifyElement } = IFModules.categories;
    const seenOsmIds = new Set();
    const records = [];

    for (const el of elements) {
      if (!el || !el.type || el.id == null) continue;
      const osmId = `${el.type}/${el.id}`;
      if (seenOsmIds.has(osmId)) continue;
      seenOsmIds.add(osmId);

      const tags = el.tags || {};
      const category = classifyElement(tags, selectedCategoryIds);
      if (!category) continue;

      const lat = el.lat ?? el.center?.lat ?? null;
      const lon = el.lon ?? el.center?.lon ?? null;
      if (lat == null || lon == null) continue;

      const rawName = (tags.name || tags['name:en'] || tags.official_name || tags.operator || '').trim();
      const name = rawName || `Unnamed ${category.label.replace(/s$/, '')}`;

      const phone = (tags.phone || tags['contact:phone'] || tags['contact:mobile'] || tags.mobile || '').trim();
      const email = (tags.email || tags['contact:email'] || '').trim();
      const website = normalizeWebsite(tags.website || tags['contact:website'] || tags.url || tags['contact:url'] || '');
      const address = buildAddress(tags);

      const hasPhone = Boolean(phone);
      const hasEmail = Boolean(email);
      const hasWebsite = Boolean(website);

      const availabilityList = [];
      if (hasPhone) availabilityList.push('Phone available');
      if (hasEmail) availabilityList.push('Email available');
      if (hasWebsite) availabilityList.push('Website available');
      const contactAvailability =
        availabilityList.length > 0 ? availabilityList.join(', ') : 'No contact information found';

      records.push({
        osmId,
        name,
        hasMappedName: Boolean(rawName),
        categoryId: category.id,
        category: category.label,
        tabGroup: category.tabGroup,
        address,
        city: (tags['addr:city'] || location.city || '').trim(),
        state: (tags['addr:state'] || location.state || '').trim(),
        country: (tags['addr:country'] || location.country || '').trim(),
        postalCode: (tags['addr:postcode'] || '').trim(),
        phone,
        email,
        website,
        lat: Number(lat.toFixed(6)),
        lon: Number(lon.toFixed(6)),
        mapLink: `https://www.openstreetmap.org/${osmId}`,
        source: 'OpenStreetMap',
        hasPhone,
        hasEmail,
        hasWebsite,
        contactAvailability
      });
    }

    const deduped = [];
    for (const item of records) {
      if (!item.hasMappedName) {
        deduped.push(item);
        continue;
      }

      const normName = item.name.toLowerCase().replace(/\s+/g, ' ');
      const duplicateIdx = deduped.findIndex((existing) => {
        if (!existing.hasMappedName) return false;
        const existingNorm = existing.name.toLowerCase().replace(/\s+/g, ' ');
        if (existingNorm !== normName || existing.categoryId !== item.categoryId) return false;
        const dLat = Math.abs(existing.lat - item.lat);
        const dLon = Math.abs(existing.lon - item.lon);
        return dLat < 0.0006 && dLon < 0.0006;
      });

      if (duplicateIdx === -1) {
        deduped.push(item);
      } else if (metadataRichnessScore(item) > metadataRichnessScore(deduped[duplicateIdx])) {
        deduped[duplicateIdx] = item;
      }
    }

    deduped.sort((a, b) => a.name.localeCompare(b.name));
    return deduped;
  }

  IFModules.osmSearch = {
    OVERPASS_ENDPOINTS,
    BATCHES,
    buildOverpassQuery,
    queryOverpass,
    fetchInstitutionsBatched,
    normalizeAndDeduplicate
  };
})(typeof window !== 'undefined' ? window : globalThis);
