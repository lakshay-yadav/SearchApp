/**
 * exports.js
 * Client-side export generators for CSV (UTF-8 BOM), Excel (SheetJS multi-sheet),
 * and PDF (jsPDF + jsPDF-AutoTable landscape report with page numbers).
 */
(function (global) {
  const IFModules = (global.IFModules = global.IFModules || {});

  function buildFileSlug(city) {
    const cleaned = (city || 'results')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\u0900-\u097F]+/gi, '-')
      .replace(/^-+|-+$/g, '');
    return cleaned || 'results';
  }

  function escapeCsvValue(value) {
    let text = String(value == null ? '' : value);
    if (/^[\s]*[=+\-@]/.test(text)) {
      text = "'" + text;
    }
    return `"${text.replace(/"/g, '""')}"`;
  }

  function buildCsvContent(records = []) {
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

    const rows = records.map((r) => [
      r.name,
      r.category,
      r.address || 'Not available',
      r.city,
      r.state,
      r.country,
      r.postalCode || 'Not available',
      r.phone || 'Not available',
      r.email || 'Not available',
      r.website || 'Not available',
      r.lat,
      r.lon,
      r.mapLink,
      r.source,
      r.osmId,
      r.contactAvailability
    ]);

    const lines = [
      headers.map(escapeCsvValue).join(','),
      ...rows.map((row) => row.map(escapeCsvValue).join(','))
    ];

    return '\uFEFF' + lines.join('\r\n');
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportToCSV(records, searchMeta) {
    if (!records || records.length === 0) {
      throw new Error('No institution records available to export.');
    }
    const csvContent = buildCsvContent(records);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const filename = `institutions-${buildFileSlug(searchMeta.city)}.csv`;
    triggerDownload(blob, filename);
    return filename;
  }

  function mapRecordsForExcel(records) {
    return records.map((r) => ({
      'Institution Name': r.name,
      Category: r.category,
      Address: r.address || 'Not available',
      City: r.city,
      State: r.state,
      Country: r.country,
      'PIN / Postal Code': r.postalCode || 'Not available',
      'Phone Number': r.phone || 'Not available',
      Email: r.email || 'Not available',
      Website: r.website || 'Not available',
      Latitude: r.lat,
      Longitude: r.lon,
      'Map Link': r.mapLink,
      Source: r.source,
      'OSM ID': r.osmId,
      'Contact Availability': r.contactAvailability
    }));
  }

  function applyColumnWidths(ws, widths) {
    ws['!cols'] = widths.map((wch) => ({ wch }));
  }

  const STANDARD_EXCEL_WIDTHS = [34, 24, 42, 16, 16, 14, 14, 18, 26, 32, 12, 12, 36, 15, 18, 30];

  function exportToExcel(records, searchMeta) {
    if (!global.XLSX) {
      throw new Error('Excel export library (SheetJS) failed to load. Please refresh and try again.');
    }
    if (!records || records.length === 0) {
      throw new Error('No institution records available to export.');
    }

    const { TAB_GROUPS } = IFModules.categories;
    const { computeStatistics } = IFModules.results;
    const XLSX = global.XLSX;
    const wb = XLSX.utils.book_new();

    const allSheet = XLSX.utils.json_to_sheet(mapRecordsForExcel(records));
    applyColumnWidths(allSheet, STANDARD_EXCEL_WIDTHS);
    XLSX.utils.book_append_sheet(wb, allSheet, 'All Results');

    for (const tab of TAB_GROUPS) {
      if (tab.id === 'all') continue;
      const subset = records.filter((r) => r.tabGroup === tab.id);
      if (subset.length > 0) {
        const ws = XLSX.utils.json_to_sheet(mapRecordsForExcel(subset));
        applyColumnWidths(ws, STANDARD_EXCEL_WIDTHS);
        XLSX.utils.book_append_sheet(wb, ws, tab.sheetName.slice(0, 31));
      }
    }

    const stats = computeStatistics(records);
    const categoryBreakdown = TAB_GROUPS.filter((t) => t.id !== 'all').map((tab) => {
      const subset = records.filter((r) => r.tabGroup === tab.id);
      return {
        'Category Group': tab.label,
        'Total Institutions': subset.length,
        'With Phone': subset.filter((r) => r.hasPhone).length,
        'With Email': subset.filter((r) => r.hasEmail).length,
        'With Website': subset.filter((r) => r.hasWebsite).length,
        'No Contact Info': subset.filter((r) => !r.hasPhone && !r.hasEmail && !r.hasWebsite).length
      };
    });
    categoryBreakdown.push({
      'Category Group': 'TOTAL',
      'Total Institutions': stats.total,
      'With Phone': stats.withPhone,
      'With Email': stats.withEmail,
      'With Website': stats.withWebsite,
      'No Contact Info': stats.total - stats.withAnyContact
    });

    const summarySheet = XLSX.utils.json_to_sheet(categoryBreakdown);
    applyColumnWidths(summarySheet, [28, 18, 14, 14, 16, 18]);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

    const readMeRows = [
      ['Institution Finder - Directory Export'],
      ['Generated On', new Date().toLocaleString()],
      ['Search Location', `${searchMeta.city}, ${searchMeta.state}, ${searchMeta.country}`],
      ['Search Scope', searchMeta.radiusKm === 'city' ? 'Entire City' : `${searchMeta.radiusKm} km radius`],
      ['Total Records', records.length],
      [],
      ['Data Source & Attribution'],
      ['Primary Source', 'OpenStreetMap (https://www.openstreetmap.org) via Nominatim and Overpass API'],
      ['License', 'OpenStreetMap data is available under the Open Database License (ODbL).'],
      [],
      ['Limitations & Notes'],
      ['1. Completeness', 'Results depend on what has been publicly mapped by contributors in OpenStreetMap.'],
      ['2. Contact Details', 'Phone numbers, emails, and websites are included only when explicitly mapped in OSM. Missing fields are marked "Not available" and are never fabricated.'],
      ['3. Website Enrichment', 'Because this is a 100% static client-side web app running in your browser, automated scraping of external institution websites is restricted by browser CORS policies and website terms.']
    ];
    const readMeSheet = XLSX.utils.aoa_to_sheet(readMeRows);
    applyColumnWidths(readMeSheet, [24, 95]);
    XLSX.utils.book_append_sheet(wb, readMeSheet, 'Read Me');

    const filename = `institutions-${buildFileSlug(searchMeta.city)}.xlsx`;
    XLSX.writeFile(wb, filename);
    return filename;
  }

  function exportToPDF(records, searchMeta) {
    if (!global.jspdf || !global.jspdf.jsPDF) {
      throw new Error('PDF export library (jsPDF) failed to load. Please refresh and try again.');
    }
    if (!records || records.length === 0) {
      throw new Error('No institution records available to export.');
    }

    const { TAB_GROUPS } = IFModules.categories;
    const { jsPDF } = global.jspdf;
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4'
    });

    if (typeof doc.autoTable !== 'function') {
      throw new Error('jsPDF-AutoTable plugin failed to load. Please refresh and try again.');
    }

    const pageWidth = doc.internal.pageSize.getWidth();
    const generatedDate = new Date().toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric'
    });

    doc.setFillColor(6, 78, 59);
    doc.rect(0, 0, pageWidth, 26, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text('Institution Finder Directory Report', 14, 12);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    const locationLine = `Location: ${searchMeta.city}, ${searchMeta.state}, ${searchMeta.country}   |   Generated: ${generatedDate}   |   Total Institutions: ${records.length}`;
    doc.text(locationLine, 14, 20);

    let currentY = 34;

    for (const tab of TAB_GROUPS) {
      if (tab.id === 'all') continue;
      const subset = records.filter((r) => r.tabGroup === tab.id);
      if (subset.length === 0) continue;

      if (currentY > 175) {
        doc.addPage();
        currentY = 18;
      }

      doc.setTextColor(6, 78, 59);
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.text(`${tab.label} (${subset.length})`, 14, currentY);
      currentY += 3;

      const bodyRows = subset.map((r) => [
        r.name,
        r.address || `${r.city}, ${r.state}`,
        r.phone || 'Not available',
        r.email || 'Not available',
        r.website || 'Not available'
      ]);

      doc.autoTable({
        startY: currentY,
        head: [['Institution Name', 'Address', 'Phone', 'Email', 'Website']],
        body: bodyRows,
        theme: 'grid',
        margin: { left: 14, right: 14, bottom: 16 },
        styles: {
          fontSize: 8.5,
          cellPadding: 2.5,
          overflow: 'linebreak',
          textColor: [30, 41, 59]
        },
        headStyles: {
          fillColor: [6, 95, 70],
          textColor: [255, 255, 255],
          fontStyle: 'bold'
        },
        alternateRowStyles: {
          fillColor: [240, 253, 244]
        },
        columnStyles: {
          0: { cellWidth: 58, fontStyle: 'bold' },
          1: { cellWidth: 74 },
          2: { cellWidth: 36 },
          3: { cellWidth: 48 },
          4: { cellWidth: 53 }
        }
      });

      currentY = doc.lastAutoTable.finalY + 10;
    }

    const totalPages = doc.internal.getNumberOfPages();
    const pageHeight = doc.internal.pageSize.getHeight();

    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text('Source: OpenStreetMap (Nominatim & Overpass API) — Institution Finder', 14, pageHeight - 8);
      doc.text(`Page ${i} of ${totalPages}`, pageWidth - 14, pageHeight - 8, { align: 'right' });
    }

    const filename = `institutions-${buildFileSlug(searchMeta.city)}.pdf`;
    doc.save(filename);
    return filename;
  }

  IFModules.exports = {
    buildFileSlug,
    escapeCsvValue,
    buildCsvContent,
    exportToCSV,
    exportToExcel,
    exportToPDF
  };
})(typeof window !== 'undefined' ? window : globalThis);
