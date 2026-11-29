import { expect, test } from 'bun:test';
import { zoneFluxLabel } from '../src/shared/zone-flux.js';

test('flux countdown follows authoritative microsecond expiry and never goes negative', () => {
  const zone = { in_flux: true, flux_expires_at: { __timestamp_micros_since_unix_epoch__: '61000000' } };
  expect(zoneFluxLabel(zone, 0)).toBe('Flux · 1:01 remaining');
  expect(zoneFluxLabel(zone, 60500)).toBe('Flux · 0:01 remaining');
  expect(zoneFluxLabel(zone, 61000)).toBe('Flux expired · awaiting server update');
  expect(zoneFluxLabel(zone, 80000)).toBe('Flux expired · awaiting server update');
  expect(zoneFluxLabel({ ...zone, in_flux: false }, 0)).toBe('');
});

test('SDK timestamps and missing expiry retain explicit states', () => {
  expect(zoneFluxLabel({ inFlux: true, fluxExpiresAt: { microsSinceUnixEpoch: 60000000n } }, 0)).toBe('Flux · 1:00 remaining');
  expect(zoneFluxLabel({ inFlux: true }, 0)).toBe('Flux · expiry unavailable');
  expect(zoneFluxLabel({ inFlux: true, fluxExpiresAt: 'bad' }, 0)).toBe('Flux · expiry unavailable');
});
