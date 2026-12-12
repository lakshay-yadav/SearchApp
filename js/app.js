/**
 * app.js
 * Main application controller: manages UI state, category checkboxes,
 * search orchestration, progress updates, error/retry handling, and exports.
 */
(function (global) {
  const { CATEGORIES } = global.IFModules.categories;
  const { geocodeLocation } = global.IFModules.location;
  const { fetchInstitutionsBatched, normalizeAndDeduplicate } = global.IFModules.osmSearch;
  const {
    computeStatistics,
    computeTabCounts,
    filterAndSortRecords,
    renderStatistics,
    renderCategoryTabs,
    renderResultsTable,
    escapeHtml
  } = global.IFModules.results;
  const { exportToCSV, exportToExcel, exportToPDF } = global.IFModules.exports;

  const state = {
    isSearching: false,
    abortController: null,
    allRecords: [],
    searchMeta: null,
    activeTab: 'all',
    searchQuery: '',
    categoryFilter: 'all',
    contactFilter: 'all',
    sortKey: 'name',
    sortDir: 'asc'
  };

  const els = {
    form: document.getElementById('searchForm'),
    cityInput: document.getElementById('cityInput'),
    stateInput: document.getElementById('stateInput'),
    countryInput: document.getElementById('countryInput'),
    radiusSelect: document.getElementById('radiusSelect'),
    categoryGrid: document.getElementById('categoryGrid'),
    selectAllBtn: document.getElementById('selectAllBtn'),
    clearAllBtn: document.getElementById('clearAllBtn'),
    findBtn: document.getElementById('findBtn'),
    largeSearchWarning: document.getElementById('largeSearchWarning'),
    progressBanner: document.getElementById('progressBanner'),
    progressText: document.getElementById('progressText'),
    cancelSearchBtn: document.getElementById('cancelSearchBtn'),
    errorBanner: document.getElementById('errorBanner'),
    errorText: document.getElementById('errorText'),
    retryBtn: document.getElementById('retryBtn'),
    partialWarningBanner: document.getElementById('partialWarningBanner'),
    partialWarningText: document.getElementById('partialWarningText'),
    dashboardSection: document.getElementById('dashboardSection'),
    locationBadge: document.getElementById('locationBadge'),
    statsGrid: document.getElementById('statsGrid'),
    tabsContainer: document.getElementById('tabsContainer'),
    tableSearchInput: document.getElementById('tableSearchInput'),
    categoryFilterSelect: document.getElementById('categoryFilterSelect'),
    contactFilterSelect: document.getElementById('contactFilterSelect'),
    resultsTableBody: document.getElementById('resultsTableBody'),
    emptyState: document.getElementById('emptyState'),
    visibleCountText: document.getElementById('visibleCountText'),
    exportCsvBtn: document.getElementById('exportCsvBtn'),
    exportExcelBtn: document.getElementById('exportExcelBtn'),
    exportPdfBtn: document.getElementById('exportPdfBtn'),
    exportStatus: document.getElementById('exportStatus'),
    sortableHeaders: document.querySelectorAll('th[data-sort-key]')
  };

  function refreshIcons() {
    if (global.lucide && typeof global.lucide.createIcons === 'function') {
      global.lucide.createIcons();
    }
  }

  function initCategoryCheckboxes() {
    els.categoryGrid.innerHTML = CATEGORIES.map(
      (cat) => `
        <label class="category-chip">
          <input
            type="checkbox"
            name="category"
            value="${escapeHtml(cat.id)}"
            ${cat.defaultChecked ? 'checked' : ''}
          />
          <span class="category-chip__box">
            <i data-lucide="${cat.icon}" class="category-chip__icon"></i>
            <span class="category-chip__label">${escapeHtml(cat.label)}</span>
          </span>
        </label>
      `
    ).join('');

    els.categoryGrid.addEventListener('change', updateLargeSearchWarning);
    refreshIcons();
  }

  function getSelectedCategoryIds() {
    return Array.from(els.categoryGrid.querySelectorAll('input[name="category"]:checked')).map(
      (input) => input.value
    );
  }

  function updateLargeSearchWarning() {
    const selectedCount = getSelectedCategoryIds().length;
    const isEntireCity = els.radiusSelect.value === 'city';
    const shouldWarn = isEntireCity && selectedCount >= 7;
    els.largeSearchWarning.hidden = !shouldWarn;
  }

  function setSearchingUI(isSearching, progressMsg = '') {
    state.isSearching = isSearching;
    els.findBtn.disabled = isSearching;
    els.findBtn.innerHTML = isSearching
      ? '<span class="spinner"></span> Searching...'
      : '<i data-lucide="search" class="icon-sm"></i> Find Institutions';

    els.progressBanner.hidden = !isSearching;
    if (progressMsg) {
      els.progressText.textContent = progressMsg;
    }

    if (isSearching) {
      els.errorBanner.hidden = true;
    }
    refreshIcons();
  }

  function showError(message) {
    els.errorText.textContent = message;
    els.errorBanner.hidden = false;
    refreshIcons();
  }

  function populateCategoryFilterDropdown() {
    const options = ['<option value="all">All Categories</option>'];
    const presentCategories = new Map();
    for (const r of state.allRecords) {
      if (!presentCategories.has(r.categoryId)) {
        presentCategories.set(r.categoryId, r.category);
      }
    }
    for (const [id, label] of presentCategories.entries()) {
      options.push(`<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`);
    }
    els.categoryFilterSelect.innerHTML = options.join('');
  }

  function updateDashboard() {
    const stats = computeStatistics(state.allRecords);
    const tabCounts = computeTabCounts(state.allRecords);

    renderStatistics(els.statsGrid, stats);
    renderCategoryTabs(els.tabsContainer, tabCounts, state.activeTab);

    const filtered = filterAndSortRecords(state.allRecords, {
      activeTab: state.activeTab,
      searchQuery: state.searchQuery,
      categoryFilter: state.categoryFilter,
      contactFilter: state.contactFilter,
      sortKey: state.sortKey,
      sortDir: state.sortDir
    });

    renderResultsTable(els.resultsTableBody, els.emptyState, filtered);
    els.visibleCountText.textContent = `Showing ${filtered.length} of ${state.allRecords.length} institutions`;

    const hasRecords = state.allRecords.length > 0;
    els.exportCsvBtn.disabled = !hasRecords;
    els.exportExcelBtn.disabled = !hasRecords;
    els.exportPdfBtn.disabled = !hasRecords;

    refreshIcons();
  }

  async function runSearch() {
    if (state.isSearching) return;

    const city = els.cityInput.value.trim();
    const stateRegion = els.stateInput.value.trim();
    const country = els.countryInput.value.trim();
    const radiusKm = els.radiusSelect.value;
    const selectedCategoryIds = getSelectedCategoryIds();

    if (!city || !stateRegion || !country) {
      showError('Please enter City, State/Region, and Country.');
      return;
    }

    if (selectedCategoryIds.length === 0) {
      showError('Please select at least one institution category.');
      return;
    }

    state.abortController = new AbortController();
    const { signal } = state.abortController;

    setSearchingUI(true, `Resolving "${city}, ${stateRegion}, ${country}" via OpenStreetMap Nominatim...`);

    try {
      const location = await geocodeLocation({ city, state: stateRegion, country }, signal);

      if (radiusKm === 'city' && location.areaKm2 > 1500) {
        els.progressText.textContent = `Large area detected (~${location.areaKm2.toLocaleString()} km²). Querying OpenStreetMap Overpass API...`;
      } else {
        els.progressText.textContent = `Found ${location.displayName.split(',')[0]}. Querying Overpass API...`;
      }

      const { elements, batchResults } = await fetchInstitutionsBatched({
        location,
        selectedCategoryIds,
        radiusKm,
        signal,
        onProgress: (msg) => {
          els.progressText.textContent = msg;
        }
      });

      const failedBatches = batchResults.filter((b) => !b.success);
      const batchSummary = batchResults.map((b) => `${b.name}: ${b.success ? `${b.elementCount} elements via ${b.endpoint}` : 'FAILED'}`).join(' | ');
      console.info('[Institution Finder] Search diagnostics', {
        requestedLocation: `${city}, ${stateRegion}, ${country}`,
        resolvedLocation: location.displayName,
        osmType: location.osmType,
        osmId: location.osmId,
        overpassAreaId: location.areaId,
        boundingBox: location.boundingBox,
        boundingBoxAreaKm2: location.areaKm2,
        requestedScope: radiusKm === 'city' ? 'Entire City bounding box' : `${radiusKm} km radius`,
        selectedCategoryIds,
        rawElementCount: elements.length,
        batches: batchResults
      });

      if (failedBatches.length > 0) {
        els.partialWarningText.textContent = `INCOMPLETE SEARCH: ${failedBatches.length} of ${batchResults.length} batches failed. ${batchSummary}`;
        els.partialWarningBanner.hidden = false;
      } else {
        els.partialWarningText.textContent = '';
        els.partialWarningBanner.hidden = true;
      }

      els.progressText.textContent = `Processing and deduplicating ${elements.length} raw OpenStreetMap elements...`;
      const records = normalizeAndDeduplicate(elements, location, selectedCategoryIds);
      console.info(`[Institution Finder] Normalized ${records.length} unique institution records from ${elements.length} raw OSM elements.`);
      console.table(batchResults.map((b) => ({ batch: b.name, success: b.success, rawElements: b.elementCount, endpoint: b.endpoint || '—', error: b.error || '' })));
      console.info('[Institution Finder] Selected categories:', selectedCategoryIds.join(', '));
      if (records.length === 0) {
        console.warn('[Institution Finder] No records survived classification/coordinate validation. Check the batch element counts, selected categories, and OSM tags.');
        if (elements.length > 0) {
          els.partialWarningText.textContent = `The API returned ${elements.length} raw elements, but none matched the selected institution categories or had usable coordinates. Check the browser console for batch diagnostics.`;
          els.partialWarningBanner.hidden = false;
        } else if (failedBatches.length === 0) {
          els.partialWarningText.textContent = 'The Overpass API returned zero elements for this location and search scope. Try the 12 km radius or another nearby location.';
          els.partialWarningBanner.hidden = false;
        }
      }

      state.allRecords = records;
      state.searchMeta = {
        city: location.city,
        state: location.state,
        country: location.country,
        displayName: location.displayName,
        radiusKm
      };
      state.activeTab = 'all';
      state.searchQuery = '';
      state.categoryFilter = 'all';
      state.contactFilter = 'all';
      els.tableSearchInput.value = '';
      els.contactFilterSelect.value = 'all';

      populateCategoryFilterDropdown();
      els.locationBadge.textContent = `${location.city}, ${location.state}, ${location.country} (${
        radiusKm === 'city' ? (location.areaId ? 'OSM administrative boundary' : 'Nominatim bounding box') : `${radiusKm} km radius`
      })`;
      els.dashboardSection.hidden = false;
      updateDashboard();

      els.dashboardSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      if (err.name === 'AbortError') {
        showError('Search was cancelled.');
      } else {
        showError(err.message || 'An unexpected error occurred while searching.');
      }
    } finally {
      setSearchingUI(false);
      state.abortController = null;
    }
  }

  function handleExport(type) {
    els.exportStatus.textContent = '';
    try {
      let filename = '';
      if (type === 'csv') {
        filename = exportToCSV(state.allRecords, state.searchMeta);
      } else if (type === 'excel') {
        filename = exportToExcel(state.allRecords, state.searchMeta);
      } else if (type === 'pdf') {
        filename = exportToPDF(state.allRecords, state.searchMeta);
      }
      els.exportStatus.textContent = `Downloaded ${filename}`;
    } catch (err) {
      showError(err.message || 'Export failed.');
    }
  }

  function initEventListeners() {
    els.form.addEventListener('submit', (e) => {
      e.preventDefault();
      runSearch();
    });

    els.selectAllBtn.addEventListener('click', () => {
      els.categoryGrid.querySelectorAll('input[name="category"]').forEach((cb) => {
        cb.checked = true;
      });
      updateLargeSearchWarning();
    });

    els.clearAllBtn.addEventListener('click', () => {
      els.categoryGrid.querySelectorAll('input[name="category"]').forEach((cb) => {
        cb.checked = false;
      });
      updateLargeSearchWarning();
    });

    els.radiusSelect.addEventListener('change', updateLargeSearchWarning);

    els.cancelSearchBtn.addEventListener('click', () => {
      if (state.abortController) {
        state.abortController.abort();
      }
    });

    els.retryBtn.addEventListener('click', () => {
      runSearch();
    });

    els.tabsContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab-btn');
      if (!btn) return;
      state.activeTab = btn.dataset.tabId;
      updateDashboard();
    });

    els.tableSearchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      updateDashboard();
    });

    els.categoryFilterSelect.addEventListener('change', (e) => {
      state.categoryFilter = e.target.value;
      updateDashboard();
    });

    els.contactFilterSelect.addEventListener('change', (e) => {
      state.contactFilter = e.target.value;
      updateDashboard();
    });

    els.sortableHeaders.forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sortKey;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          state.sortKey = key;
          state.sortDir = 'asc';
        }
        els.sortableHeaders.forEach((h) => h.classList.remove('is-sorted-asc', 'is-sorted-desc'));
        th.classList.add(state.sortDir === 'asc' ? 'is-sorted-asc' : 'is-sorted-desc');
        updateDashboard();
      });
    });

    els.exportCsvBtn.addEventListener('click', () => handleExport('csv'));
    els.exportExcelBtn.addEventListener('click', () => handleExport('excel'));
    els.exportPdfBtn.addEventListener('click', () => handleExport('pdf'));
  }

  initCategoryCheckboxes();
  initEventListeners();
  updateLargeSearchWarning();
  refreshIcons();
})(typeof window !== 'undefined' ? window : globalThis);
