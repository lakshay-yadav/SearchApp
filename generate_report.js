
'use strict';

/*
 * Institution Finder - Standalone OpenStreetMap CLI
 *
 * Usage:
 *   node generate-report.js "Gurugram" "Haryana" "India" 12
 *
 * Output:
 *   institutions-gurugram.csv
 *   institutions-gurugram-report.html
 *
 * Requirements:
 *   Node.js 12+
 *   No npm packages
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const CITY = process.argv[2] || 'Gurugram';
const STATE = process.argv[3] || 'Haryana';
const COUNTRY = process.argv[4] || 'India';
const RADIUS_KM = Number(process.argv[5]) || 12;

const USER_AGENT =
  'InstitutionFinderCLI/2.0 (OpenStreetMap data research tool)';

const REQUEST_TIMEOUT_MS = 90000;
const MAX_ATTEMPTS_PER_ENDPOINT = 2;
const BASE_RETRY_DELAY_MS = 2000;

// First endpoint was confirmed to return valid JSON in your test.
// Remaining endpoints are fallbacks and may be unavailable.
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter'
];

const CATEGORIES = [
  {
    id: 'schools',
    label: 'Schools',
    selectors: [
      ['amenity', 'school']
    ]
  },
  {
    id: 'colleges',
    label: 'Colleges and Universities',
    selectors: [
      ['amenity', 'college'],
      ['amenity', 'university']
    ]
  },
  {
    id: 'coaching',
    label: 'Coaching Centres',
    selectors: [
      ['amenity', 'prep_school'],
      ['education', 'coaching'],
      ['amenity', 'tuition']
    ]
  },
  {
    id: 'preschools',
    label: 'Preschools and Kindergartens',
    selectors: [
      ['amenity', 'kindergarten'],
      ['amenity', 'childcare']
    ]
  },
  {
    id: 'water_parks',
    label: 'Water Parks',
    selectors: [
      ['leisure', 'water_park'],
      ['tourism', 'water_park']
    ]
  },
  {
    id: 'sports',
    label: 'Sports Academies and Sports Centres',
    selectors: [
      ['leisure', 'sports_centre'],
      ['leisure', 'sports_hall'],
      ['club', 'sport']
    ]
  },
  {
    id: 'dance_music',
    label: 'Dance and Music Academies',
    selectors: [
      ['amenity', 'music_school'],
      ['amenity', 'dancing_school']
    ]
  },
  {
    id: 'training',
    label: 'Training Institutes',
    selectors: [
      ['amenity', 'training'],
      ['amenity', 'language_school'],
      ['amenity', 'driving_school']
    ]
  },
  {
    id: 'libraries',
    label: 'Libraries',
    selectors: [
      ['amenity', 'library']
    ]
  },
  {
    id: 'other_edu',
    label: 'Other Educational Institutions',
    selectors: [
      ['amenity', 'research_institute'],
      ['office', 'educational_institution']
    ]
  }
];

// Three batches reduce the number of API calls while keeping
// individual Overpass queries smaller than one enormous query.
const BATCHES = [
  {
    name: 'Schools, colleges and preschools',
    categoryIds: ['schools', 'colleges', 'preschools']
  },
  {
    name: 'Coaching, training and libraries',
    categoryIds: [
      'coaching',
      'dance_music',
      'training',
      'libraries',
      'other_edu'
    ]
  },
  {
    name: 'Sports and water parks',
    categoryIds: ['sports', 'water_parks']
  }
];

const sleep = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

function httpsRequest(urlString, options) {
  options = options || {};

  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);

    const requestOptions = {
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      method: options.method || 'GET',
      headers: options.headers || {}
    };

    const req = https.request(requestOptions, res => {
      const chunks = [];

      res.on('data', chunk => chunks.push(chunk));

      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8')
        });
      });
    });

    req.setTimeout(
      options.timeoutMs || REQUEST_TIMEOUT_MS,
      () => req.destroy(new Error('Request timed out'))
    );

    req.on('error', reject);

    if (options.body) {
      req.write(options.body);
    }

    req.end();
  });
}

function parseJsonResponse(response, serviceName) {
  const text = (response.text || '').trim();

  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      serviceName + ' returned HTTP ' + response.status +
      ': ' + text.substring(0, 250)
    );
  }

  if (!text || (text.charAt(0) !== '{' && text.charAt(0) !== '[')) {
    throw new Error(
      serviceName + ' returned non-JSON content (HTTP ' +
      response.status + '): ' + text.substring(0, 250)
    );
  }

  let data;

  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new Error(serviceName + ' returned invalid JSON: ' + err.message);
  }

  if (data && data.remark) {
    throw new Error(serviceName + ' reported: ' + data.remark);
  }

  return data;
}

async function geocodeCity(city, state, country) {
  const url = new URL('https://nominatim.openstreetmap.org/search');

  url.searchParams.set('q', city + ', ' + state + ', ' + country);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '3');
  url.searchParams.set('addressdetails', '1');

  const response = await httpsRequest(url.toString(), {
    method: 'GET',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/json'
    },
    timeoutMs: 30000
  });

  const data = parseJsonResponse(response, 'Nominatim');

  if (!Array.isArray(data) || data.length === 0) {
    throw new Error(
      'Location not found: ' + city + ', ' + state + ', ' + country
    );
  }

  const lat = Number(data[0].lat);
  const lon = Number(data[0].lon);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error('Nominatim returned invalid coordinates.');
  }

  return {
    displayName: data[0].display_name,
    lat: lat,
    lon: lon
  };
}

function getCategoryById(id) {
  return CATEGORIES.find(category => category.id === id);
}

function getBatchCategories(batch) {
  return batch.categoryIds
    .map(getCategoryById)
    .filter(Boolean);
}

function buildOverpassQuery(batch, lat, lon, radiusMeters) {
  const clauses = [];

  getBatchCategories(batch).forEach(category => {
    category.selectors.forEach(selector => {
      const key = selector[0];
      const value = selector[1];

      clauses.push(
        '  nwr["' + key + '"="' + value + '"]' +
        '(around:' + radiusMeters + ',' + lat + ',' + lon + ');'
      );
    });
  });

  return (
    '[out:json][timeout:80];\n' +
    '(\n' + clauses.join('\n') + '\n' +
    ');\n' +
    'out center tags;'
  );
}

function getRetryDelay(response, attempt) {
  const retryAfter = response &&
    response.headers &&
    response.headers['retry-after'];

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.min(seconds * 1000, 30000);
    }

    const dateDelay = Date.parse(retryAfter) - Date.now();

    if (Number.isFinite(dateDelay) && dateDelay > 0) {
      return Math.min(dateDelay, 30000);
    }
  }

  return Math.min(
    BASE_RETRY_DELAY_MS * Math.pow(2, attempt),
    15000
  );
}

async function queryOverpass(batch, lat, lon, radiusMeters) {
  const query = buildOverpassQuery(batch, lat, lon, radiusMeters);
  const body = 'data=' + encodeURIComponent(query);
  const errors = [];

  for (let endpointIndex = 0;
       endpointIndex < OVERPASS_ENDPOINTS.length;
       endpointIndex++) {

    const endpoint = OVERPASS_ENDPOINTS[endpointIndex];
    const host = new URL(endpoint).hostname;

    for (let attempt = 0;
         attempt < MAX_ATTEMPTS_PER_ENDPOINT;
         attempt++) {

      try {
        console.log(
          '  Trying ' + host +
          ' (attempt ' + (attempt + 1) + '/' +
          MAX_ATTEMPTS_PER_ENDPOINT + ')...'
        );

        const response = await httpsRequest(endpoint, {
          method: 'POST',
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type':
              'application/x-www-form-urlencoded; charset=UTF-8',
            'Content-Length': Buffer.byteLength(body),
            Accept: 'application/json'
          },
          body: body,
          timeoutMs: REQUEST_TIMEOUT_MS
        });

        const data = parseJsonResponse(response, host);

        if (!data || !Array.isArray(data.elements)) {
          throw new Error('Response does not contain an elements array.');
        }

        console.log(
          '  Success: ' + host +
          ' returned ' + data.elements.length + ' elements.'
        );

        return {
          success: true,
          elements: data.elements,
          endpoint: host,
          error: null
        };

      } catch (err) {
        const message = err.message || String(err);

        console.warn('  ' + host + ': ' + message);
        errors.push(host + ': ' + message);

        if (attempt + 1 < MAX_ATTEMPTS_PER_ENDPOINT) {
          await sleep(BASE_RETRY_DELAY_MS * (attempt + 1));
        }
      }
    }

    // Pause before switching to another public instance.
    if (endpointIndex + 1 < OVERPASS_ENDPOINTS.length) {
      await sleep(1500);
    }
  }

  return {
    success: false,
    elements: [],
    endpoint: null,
    error: errors.join('\n')
  };
}

function findCategory(tags) {
  for (let i = 0; i < CATEGORIES.length; i++) {
    const category = CATEGORIES[i];

    for (let j = 0; j < category.selectors.length; j++) {
      const selector = category.selectors[j];

      if (tags[selector[0]] === selector[1]) {
        return category;
      }
    }
  }

  return null;
}

function buildAddress(tags) {
  if (tags['addr:full']) {
    return String(tags['addr:full']).trim();
  }

  const street = [
    tags['addr:housenumber'],
    tags['addr:street']
  ].filter(Boolean).join(' ');

  return [
    tags['addr:housename'],
    street,
    tags['addr:neighbourhood'] || tags['addr:suburb'],
    tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
    tags['addr:state'],
    tags['addr:postcode']
  ]
    .filter(Boolean)
    .map(value => String(value).trim())
    .join(', ');
}

function normalizeRecords(elements) {
  const seen = new Map();
  const records = [];

  elements.forEach(element => {
    const osmId = element.type + '/' + element.id;
    const tags = element.tags || {};
    const category = findCategory(tags);

    if (!category) {
      return;
    }

    let lat = element.lat;
    let lon = element.lon;

    if (element.center) {
      if (lat == null) lat = element.center.lat;
      if (lon == null) lon = element.center.lon;
    }

    if (lat == null || lon == null) {
      return;
    }

    // If the same OSM element appears more than once, keep one record.
    if (seen.has(osmId)) {
      return;
    }

    seen.set(osmId, true);

    const name = (
      tags.name ||
      tags['name:en'] ||
      tags.official_name ||
      tags.operator ||
      ''
    ).trim() || 'Unnamed ' + category.label.replace(/s$/, '');

    const phone = (
      tags.phone ||
      tags['contact:phone'] ||
      tags['contact:mobile'] ||
      ''
    ).trim();

    const email = (
      tags.email ||
      tags['contact:email'] ||
      ''
    ).trim();

    let website = (
      tags.website ||
      tags['contact:website'] ||
      tags.url ||
      ''
    ).trim();

    if (website && !/^https?:\/\//i.test(website)) {
      website = 'https://' + website;
    }

    const contact = [];

    if (phone) contact.push('Phone available');
    if (email) contact.push('Email available');
    if (website) contact.push('Website available');

    records.push({
      name: name,
      category: category.label,
      address: buildAddress(tags) || CITY + ', ' + STATE + ', ' + COUNTRY,
      city: tags['addr:city'] || tags['addr:town'] || CITY,
      state: tags['addr:state'] || STATE,
      country: tags['addr:country'] || COUNTRY,
      postalCode: tags['addr:postcode'] || 'Not available',
      phone: phone || 'Not available',
      email: email || 'Not available',
      website: website || 'Not available',
      lat: Number(lat).toFixed(6),
      lon: Number(lon).toFixed(6),
      mapLink: 'https://www.openstreetmap.org/' + osmId,
      source: 'OpenStreetMap',
      osmId: osmId,
      contactAvailability: contact.length
        ? contact.join(', ')
        : 'No contact information found'
    });
  });

  records.sort((a, b) =>
    a.category.localeCompare(b.category) ||
    a.name.localeCompare(b.name)
  );

  return records;
}

function csvEscape(value) {
  let text = String(value == null ? '' : value);

  // Reduce the risk of spreadsheet formula injection.
  if (/^[\s]*[=+\-@]/.test(text)) {
    text = "'" + text;
  }

  return '"' + text.replace(/"/g, '""') + '"';
}

function toCsv(records) {
  const headers = [
    'Institution Name',
    'Category',
    'Address',
    'City',
    'State',
    'Country',
    'PIN / Postal Code',
    'Phone Number',
    'Email',
    'Website',
    'Latitude',
    'Longitude',
    'Map Link',
    'Source',
    'OSM ID',
    'Contact Availability'
  ];

  const rows = records.map(record => [
    record.name,
    record.category,
    record.address,
    record.city,
    record.state,
    record.country,
    record.postalCode,
    record.phone,
    record.email,
    record.website,
    record.lat,
    record.lon,
    record.mapLink,
    record.source,
    record.osmId,
    record.contactAvailability
  ]);

  return '\uFEFF' +
    [headers, ...rows]
      .map(row => row.map(csvEscape).join(','))
      .join('\r\n');
}

function htmlEscape(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toHtmlReport(records, location, batchResults) {
  const rows = records.map(record => {
    const website = record.website !== 'Not available'
      ? '<a href="' + htmlEscape(record.website) +
        '" target="_blank" rel="noopener">' +
        htmlEscape(record.website) + '</a>'
      : 'Not available';

    return '<tr>' +
      '<td><strong>' + htmlEscape(record.name) + '</strong>' +
      '<br><small>' + htmlEscape(record.osmId) + '</small></td>' +
      '<td>' + htmlEscape(record.category) + '</td>' +
      '<td>' + htmlEscape(record.address) + '</td>' +
      '<td>' + htmlEscape(record.phone) + '</td>' +
      '<td>' + htmlEscape(record.email) + '</td>' +
      '<td>' + website + '</td>' +
      '<td><a href="' + htmlEscape(record.mapLink) +
      '" target="_blank" rel="noopener">Open map</a></td>' +
      '</tr>';
  }).join('\n');

  const statusRows = batchResults.map(result => {
    const status = result.success ? 'Successful' : 'Failed';
    const detail = result.success
      ? htmlEscape(result.endpoint)
      : htmlEscape(result.error || 'No endpoint succeeded');

    return '<tr><td>' + htmlEscape(result.name) +
      '</td><td>' + status + '</td><td>' + detail + '</td></tr>';
  }).join('\n');

  const failedCount = batchResults.filter(result => !result.success).length;
  const complete = failedCount === 0;

  return '<!DOCTYPE html>' +
    '<html lang="en"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Institution Report - ' + htmlEscape(CITY) + '</title>' +
    '<style>' +
    'body{font-family:Arial,sans-serif;margin:24px;color:#172033}' +
    'h1{color:#064e3b;margin-bottom:5px}' +
    '.meta{color:#475569;margin-bottom:20px}' +
    '.warning{padding:12px;background:#fff7ed;border:1px solid #fdba74;margin:15px 0}' +
    'table{width:100%;border-collapse:collapse;font-size:12px}' +
    'th{background:#064e3b;color:white;text-align:left;padding:9px}' +
    'td{border-bottom:1px solid #ddd;padding:8px;vertical-align:top}' +
    'tr:nth-child(even){background:#f8fafc}' +
    'a{color:#0369a1;overflow-wrap:anywhere}' +
    'small{color:#64748b}' +
    '@media print{body{margin:10px;font-size:10px}a{color:inherit}}' +
    '</style></head><body>' +

    '<h1>Institution Finder Report</h1>' +
    '<div class="meta">' +
    htmlEscape(CITY) + ', ' + htmlEscape(STATE) + ', ' +
    htmlEscape(COUNTRY) + '<br>' +
    'Generated: ' + htmlEscape(new Date().toLocaleString()) + '<br>' +
    'Total unique institutions: <strong>' + records.length + '</strong><br>' +
    'Search radius: ' + RADIUS_KM + ' km<br>' +
    'Search centre: ' + location.lat.toFixed(6) + ', ' +
    location.lon.toFixed(6) +
    '</div>' +

    (!complete
      ? '<div class="warning"><strong>INCOMPLETE REPORT:</strong> ' +
        failedCount + ' of ' + batchResults.length +
        ' data batches failed. Results may be missing institutions.</div>'
      : '<p><strong>All data batches returned successfully.</strong> ' +
        'This does not guarantee that every real-world institution is mapped.</p>') +

    '<h2>API batch status</h2>' +
    '<table><thead><tr><th>Batch</th><th>Status</th><th>Details</th></tr></thead>' +
    '<tbody>' + statusRows + '</tbody></table>' +

    '<h2>Institutions (' + records.length + ')</h2>' +
    '<table><thead><tr><th>Name</th><th>Category</th><th>Address</th>' +
    '<th>Phone</th><th>Email</th><th>Website</th><th>Map</th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table>' +

    '</body></html>';
}

function printCategoryCounts(records) {
  console.log('\nCategory summary:');

  CATEGORIES.forEach(category => {
    const count = records.filter(
      record => record.category === category.label
    ).length;

    console.log('  ' + category.label + ': ' + count);
  });
}

async function main() {
  if (!Number.isFinite(RADIUS_KM) || RADIUS_KM <= 0) {
    throw new Error('Radius must be a positive number of kilometres.');
  }

  console.log('\nInstitution Finder - OpenStreetMap');
  console.log('==================================');
  console.log('Location: ' + CITY + ', ' + STATE + ', ' + COUNTRY);
  console.log('Radius: ' + RADIUS_KM + ' km\n');

  console.log('Step 1/3: Geocoding location...');

  const location = await geocodeCity(CITY, STATE, COUNTRY);

  console.log('Found: ' + location.displayName);
  console.log(
    'Coordinates: ' + location.lat + ', ' + location.lon + '\n'
  );

  console.log('Step 2/3: Fetching institutions...');

  const radiusMeters = Math.round(RADIUS_KM * 1000);
  const allElements = new Map();
  const batchResults = [];

  for (let i = 0; i < BATCHES.length; i++) {
    const batch = BATCHES[i];

    console.log(
      '\nBatch ' + (i + 1) + '/' + BATCHES.length +
      ': ' + batch.name
    );

    const result = await queryOverpass(
      batch,
      location.lat,
      location.lon,
      radiusMeters
    );

    batchResults.push({
      name: batch.name,
      success: result.success,
      endpoint: result.endpoint,
      error: result.error
    });

    if (result.success) {
      result.elements.forEach(element => {
        const id = element.type + '/' + element.id;

        if (!allElements.has(id)) {
          allElements.set(id, element);
        }
      });

      console.log(
        '  Batch returned ' + result.elements.length + ' elements.'
      );
    } else {
      console.error(
        '  WARNING: This batch failed on all configured endpoints.'
      );
    }

    // Be considerate to public Overpass instances.
    if (i + 1 < BATCHES.length) {
      await sleep(2000);
    }
  }

  console.log('\nStep 3/3: Processing and exporting...');

  const records = normalizeRecords(Array.from(allElements.values()));

  const slug = CITY.toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'results';

  const csvPath = path.resolve('institutions-' + slug + '.csv');
  const htmlPath = path.resolve(
    'institutions-' + slug + '-report.html'
  );

  fs.writeFileSync(csvPath, toCsv(records), 'utf8');

  fs.writeFileSync(
    htmlPath,
    toHtmlReport(records, location, batchResults),
    'utf8'
  );

  printCategoryCounts(records);

  const failedBatches = batchResults.filter(
    result => !result.success
  ).length;

  console.log('\n==================================');

  if (failedBatches === 0) {
    console.log('Search completed: all API batches succeeded.');
  } else {
    console.log(
      'WARNING: Partial results. ' + failedBatches +
      ' of ' + batchResults.length + ' batches failed.'
    );
  }

  console.log('Unique institutions: ' + records.length);
  console.log('CSV:  ' + csvPath);
  console.log('HTML: ' + htmlPath);
  console.log(
    'To create PDF: open the HTML report and press Ctrl+P.'
  );
  console.log('==================================\n');
}

if (require.main === module) {
  main().catch(error => {
    console.error('\nFATAL ERROR: ' + error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  geocodeCity,
  buildOverpassQuery,
  normalizeRecords,
  toCsv,
  toHtmlReport
};
