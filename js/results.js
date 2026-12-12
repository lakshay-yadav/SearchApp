/**
 * results.js
 * Computes dashboard statistics, manages tab counts, filters/sorts records,
 * and renders the statistics cards, category tabs, and results table.
 */
(function (global) {
  const IFModules = (global.IFModules = global.IFModules || {});

  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function computeStatistics(records = []) {
    const stats = {
      total: records.length,
      schools: 0,
      colleges: 0,
      coaching: 0,
      withPhone: 0,
      withEmail: 0,
      withWebsite: 0,
      withAnyContact: 0
    };

    for (const r of records) {
      if (r.categoryId === 'schools') stats.schools++;
      if (r.categoryId === 'colleges') stats.colleges++;
      if (r.categoryId === 'coaching') stats.coaching++;
      if (r.hasPhone) stats.withPhone++;
      if (r.hasEmail) stats.withEmail++;
      if (r.hasWebsite) stats.withWebsite++;
      if (r.hasPhone || r.hasEmail || r.hasWebsite) stats.withAnyContact++;
    }

    return stats;
  }

  function computeTabCounts(records = []) {
    const { TAB_GROUPS } = IFModules.categories;
    const counts = {};
    for (const tab of TAB_GROUPS) {
      counts[tab.id] = 0;
    }
    counts.all = records.length;

    for (const r of records) {
      if (counts[r.tabGroup] !== undefined) {
        counts[r.tabGroup]++;
      } else {
        counts['Other Institutions']++;
      }
    }

    return counts;
  }

  function filterAndSortRecords(records = [], options = {}) {
    const {
      activeTab = 'all',
      searchQuery = '',
      categoryFilter = 'all',
      contactFilter = 'all',
      sortKey = 'name',
      sortDir = 'asc'
    } = options;

    const q = searchQuery.trim().toLowerCase();

    const filtered = records.filter((item) => {
      if (activeTab !== 'all' && item.tabGroup !== activeTab) {
        return false;
      }

      if (categoryFilter !== 'all' && item.categoryId !== categoryFilter) {
        return false;
      }

      if (contactFilter === 'phone' && !item.hasPhone) return false;
      if (contactFilter === 'email' && !item.hasEmail) return false;
      if (contactFilter === 'website' && !item.hasWebsite) return false;
      if (contactFilter === 'any' && !item.hasPhone && !item.hasEmail && !item.hasWebsite) return false;
      if (contactFilter === 'none' && (item.hasPhone || item.hasEmail || item.hasWebsite)) return false;

      if (q) {
        const haystack = `${item.name} ${item.category} ${item.address} ${item.postalCode}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    const dir = sortDir === 'desc' ? -1 : 1;
    filtered.sort((a, b) => {
      if (sortKey === 'contact') {
        const scoreA = (a.hasPhone ? 1 : 0) + (a.hasEmail ? 1 : 0) + (a.hasWebsite ? 1 : 0);
        const scoreB = (b.hasPhone ? 1 : 0) + (b.hasEmail ? 1 : 0) + (b.hasWebsite ? 1 : 0);
        return (scoreA - scoreB) * dir;
      }

      const valA = (a[sortKey] || '').toString().toLowerCase();
      const valB = (b[sortKey] || '').toString().toLowerCase();
      return valA.localeCompare(valB) * dir;
    });

    return filtered;
  }

  function renderStatistics(container, stats) {
    if (!container) return;
    const cards = [
      { label: 'Total Found', value: stats.total, icon: 'building-2', accent: 'primary' },
      { label: 'Schools', value: stats.schools, icon: 'graduation-cap', accent: 'neutral' },
      { label: 'Colleges', value: stats.colleges, icon: 'landmark', accent: 'neutral' },
      { label: 'Coaching Centres', value: stats.coaching, icon: 'book-open-check', accent: 'neutral' },
      { label: 'With Phone', value: stats.withPhone, icon: 'phone', accent: 'emerald' },
      { label: 'With Email', value: stats.withEmail, icon: 'mail', accent: 'emerald' },
      { label: 'With Website', value: stats.withWebsite, icon: 'globe', accent: 'emerald' }
    ];

    container.innerHTML = cards
      .map(
        (c) => `
        <div class="stat-card stat-card--${c.accent}">
          <div class="stat-card__header">
            <span class="stat-card__label">${escapeHtml(c.label)}</span>
            <i data-lucide="${c.icon}" class="stat-card__icon"></i>
          </div>
          <div class="stat-card__value">${c.value.toLocaleString()}</div>
        </div>
      `
      )
      .join('');
  }

  function renderCategoryTabs(container, tabCounts, activeTab) {
    if (!container) return;
    const { TAB_GROUPS } = IFModules.categories;
    container.innerHTML = TAB_GROUPS.map((tab) => {
      const count = tabCounts[tab.id] || 0;
      const isActive = tab.id === activeTab;
      return `
        <button
          type="button"
          class="tab-btn ${isActive ? 'is-active' : ''}"
          data-tab-id="${escapeHtml(tab.id)}"
          role="tab"
          aria-selected="${isActive}"
        >
          <span>${escapeHtml(tab.label)}</span>
          <span class="tab-btn__badge">${count}</span>
        </button>
      `;
    }).join('');
  }

  function renderResultsTable(tbody, emptyStateEl, records = []) {
    if (!tbody) return;

    if (records.length === 0) {
      tbody.innerHTML = '';
      if (emptyStateEl) emptyStateEl.hidden = false;
      return;
    }

    if (emptyStateEl) emptyStateEl.hidden = true;

    tbody.innerHTML = records
      .map((item) => {
        const phoneCell = item.hasPhone
          ? `<a href="tel:${escapeHtml(item.phone.replace(/\s+/g, ''))}" class="cell-link">${escapeHtml(item.phone)}</a>`
          : '<span class="cell-missing">Not available</span>';

        const emailCell = item.hasEmail
          ? `<a href="mailto:${escapeHtml(item.email)}" class="cell-link">${escapeHtml(item.email)}</a>`
          : '<span class="cell-missing">Not available</span>';

        const websiteCell = item.hasWebsite
          ? `<a href="${escapeHtml(item.website)}" target="_blank" rel="noopener noreferrer" class="cell-link cell-link--external">Visit Site <i data-lucide="external-link" class="icon-xs"></i></a>`
          : '<span class="cell-missing">Not available</span>';

        const badges = [];
        if (item.hasPhone) badges.push('<span class="badge badge--green">Phone</span>');
        if (item.hasEmail) badges.push('<span class="badge badge--green">Email</span>');
        if (item.hasWebsite) badges.push('<span class="badge badge--green">Website</span>');
        if (badges.length === 0) {
          badges.push('<span class="badge badge--muted">No contact info</span>');
        }

        const addressText = item.address || `${item.city}, ${item.state}`;

        return `
          <tr>
            <td>
              <div class="inst-name">${escapeHtml(item.name)}</div>
              <div class="inst-meta">OSM: ${escapeHtml(item.osmId)}</div>
            </td>
            <td><span class="category-pill">${escapeHtml(item.category)}</span></td>
            <td class="cell-address">${escapeHtml(addressText)}</td>
            <td>${phoneCell}</td>
            <td>${emailCell}</td>
            <td>${websiteCell}</td>
            <td>
              <a href="${escapeHtml(item.mapLink)}" target="_blank" rel="noopener noreferrer" class="map-btn" title="View on OpenStreetMap">
                <i data-lucide="map-pin" class="icon-xs"></i> Map
              </a>
            </td>
            <td>
              <div class="badge-group">${badges.join('')}</div>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  IFModules.results = {
    escapeHtml,
    computeStatistics,
    computeTabCounts,
    filterAndSortRecords,
    renderStatistics,
    renderCategoryTabs,
    renderResultsTable
  };
})(typeof window !== 'undefined' ? window : globalThis);
