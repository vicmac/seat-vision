/**
 * CSV and JSON export helpers for venue section availability and seat scan metrics.
 */

import type { EventSessionState, SectionAvailability } from '../../core/types';

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function triggerFileDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 150);
}

function buildSafeFilename(prefix: string, eventState: EventSessionState, ext: string): string {
  const provider = eventState.provider || 'superboletos';
  const eventId = eventState.event_id || 'event';
  const presId = eventState.presentation_id || 'session';
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return `${provider}_${prefix}_${eventId}_${presId}_${timestamp}.${ext}`;
}

export function exportSectionsToCsv(
  eventState: EventSessionState,
  sections: SectionAvailability[]
): void {
  const headers = [
    'Zone Name (nombreZonaPrecio)',
    'Section Name (nombreSeccion)',
    'Section ID (seccionId)',
    'Price Zone Section ID (zonaPrecioSeccionId)',
    'Type',
    'Scan Status',
    'Price (price)',
    'Base Price Without Fee (priceWithoutFee)',
    'Currency (currency)',
    'Initial Reported Available (lugaresDisponibles)',
    'Max Tickets Cap (maximoBoletos)',
    'Authoritative Free Seats (LIBERADO)',
    'Sold Seats (VENDIDO)',
    'Other / Blocked Seats',
    'Total Capacity',
    'Sold Percentage (%)',
  ];

  const rows = sections.map((sec) => {
    const isUnverifiedGA =
      sec.isLikelyGA && sec.freeCount === null && sec.soldCount === null;
    const isScanned = sec.scanStatus === 'done' && sec.freeCount !== null;
    const authoritativeFree = isUnverifiedGA
      ? 'N/A (GA)'
      : isScanned
      ? sec.freeCount
      : sec.lugaresDisponibles;
    const sold = isUnverifiedGA ? 'N/A (GA)' : isScanned ? sec.soldCount : null;
    const capacity = isScanned
      ? sec.totalCapacity
      : sec.totalCapacity ?? sec.aforo ?? null;
    const soldPct = isUnverifiedGA
      ? 'N/A (GA)'
      : isScanned && sec.totalCapacity && sec.totalCapacity > 0 && sec.soldCount !== null
      ? ((sec.soldCount / sec.totalCapacity) * 100).toFixed(2)
      : '';

    return [
      sec.nombreZonaPrecio,
      sec.nombreSeccion,
      sec.seccionId,
      sec.zonaPrecioSeccionId,
      sec.isLikelyGA ? 'GA / CAPPED' : 'NUMBERED',
      sec.scanStatus.toUpperCase(),
      sec.price ?? '',
      sec.priceWithoutFee ?? '',
      sec.currency ?? '',
      sec.lugaresDisponibles,
      sec.maximoBoletos,
      authoritativeFree ?? '',
      sold ?? '',
      sec.otherCount ?? '',
      capacity ?? '',
      soldPct,
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  const csvContent = [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
  const filename = buildSafeFilename('venue_seats', eventState, 'csv');
  triggerFileDownload(csvContent, filename, 'text/csv;charset=utf-8;');
}

export function exportSectionsToJson(
  eventState: EventSessionState,
  sections: SectionAvailability[]
): void {
  const normalizedSections = sections.map((sec) => {
    const isUnverifiedGA =
      sec.isLikelyGA && sec.freeCount === null && sec.soldCount === null;
    return {
      ...sec,
      freeCount: isUnverifiedGA ? null : sec.freeCount ?? null,
      soldCount: isUnverifiedGA ? null : sec.soldCount ?? null,
      totalCapacity: sec.totalCapacity ?? sec.aforo ?? null,
      price: sec.price ?? null,
      priceWithoutFee: sec.priceWithoutFee ?? null,
      currency: sec.currency ?? null,
    };
  });

  const payload = {
    exportedAt: new Date().toISOString(),
    provider: eventState.provider,
    event_id: eventState.event_id,
    presentation_id: eventState.presentation_id,
    transaction_id: eventState.transaction_id,
    presentation_name: eventState.presentation_name,
    date: eventState.date,
    sectionsCount: normalizedSections.length,
    sections: normalizedSections,
  };

  const jsonContent = JSON.stringify(payload, null, 2);
  const filename = buildSafeFilename('venue_seats', eventState, 'json');
  triggerFileDownload(jsonContent, filename, 'application/json;charset=utf-8;');
}
