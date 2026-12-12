# Institution Finder

**Discover institutions in any city and build your own directory.**

Institution Finder is a 100% static, client-side web application built with HTML5, CSS3, and Vanilla JavaScript (ES6+). It uses OpenStreetMap's public Nominatim and Overpass APIs to discover schools, colleges, coaching centres, preschools, water parks, sports academies, and other educational institutions in any city worldwide, and exports the results directly in the browser to **CSV**, **Excel (.xlsx)**, and **PDF**.

## Features

- **Zero Backend / Zero API Keys:** Runs entirely in the browser and deploys directly on GitHub Pages.
- **Global Location Geocoding:** Resolves City, State/Region, and Country via OpenStreetMap Nominatim (defaulting to India, with full international support).
- **10 Institution Categories:** Schools, Colleges & Universities, Coaching Centres, Preschools & Kindergartens, Water Parks, Sports Academies & Sports Centres, Dance & Music Academies, Training Institutes, Libraries, and Other Educational Institutions.
- **Flexible Scope:** Search the entire city bounding box or a custom radius (2 km to 25 km).
- **Resilient Overpass Queries:** Automatic fallback across multiple public Overpass API mirrors with progress indicators, cancellation, and retry support.
- **Interactive Dashboard:** Summary statistics cards, category-wise tabs with counts, real-time text search, category & contact-availability filters, and sortable columns.
- **Client-Side Exports:**
  - **CSV:** UTF-8 with BOM (supports Unicode and Indian scripts) and RFC 4180 escaping.
  - **Excel (.xlsx):** Multi-sheet workbook via SheetJS (`All Results`, category-specific sheets, `Summary`, and `Read Me`).
  - **PDF:** Landscape multi-page report via jsPDF + AutoTable with category sections and page numbers.

## Project Structure

```text
institution-finder/
├── index.html
├── css/
│   └── style.css
├── js/
│   ├── app.js
│   ├── categories.js
│   ├── location.js
│   ├── osm-search.js
│   ├── results.js
│   └── exports.js
├── assets/
│   └── logo.svg
├── .github/
│   └── workflows/
│       └── pages.yml
├── .nojekyll
├── .gitignore
└── README.md
```

## Deploying to GitHub Pages

### Option 1: Automatic Deployment via GitHub Actions (Included)
1. Create a new repository on GitHub (e.g., `institution-finder`).
2. Upload all files from this folder to the `main` branch.
3. Go to **Settings → Pages → Build and deployment → Source** and select **GitHub Actions**.
4. Every push to `main` triggers `.github/workflows/pages.yml` and publishes the site to `https://<username>.github.io/<repo-name>/`.

### Option 2: Branch Deployment
1. Go to **Settings → Pages → Build and deployment → Source** and select **Deploy from a branch**.
2. Choose `main` and `/ (root)`, then click **Save**.

## Data Attribution & Limitations

- **Source:** Data is retrieved live from [OpenStreetMap](https://www.openstreetmap.org/) via Nominatim and Overpass API under the Open Database License (ODbL).
- **Contact Information:** Phone numbers, emails, and websites are shown only when publicly mapped in OpenStreetMap. Missing fields are marked `Not available` and are never fabricated.
- **Browser CORS Limitation:** Because this is a pure client-side application with no backend proxy, fetching or scraping external institution websites directly from the browser is blocked by standard browser Cross-Origin Resource Sharing (CORS) policies.

## Local Development

Because the app uses ES6 modules (`type="module"`), serve the directory over a local static server rather than opening `index.html` via `file://`:

```bash
python3 -m http.server 8080
# Open http://localhost:8080
```
