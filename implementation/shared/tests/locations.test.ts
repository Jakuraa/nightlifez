import assert from "node:assert/strict";
import test from "node:test";
import {
  findLocationBySlug,
  findNearestLocation,
  INDIA_LOCATION_IMPORT_META,
  INDIA_LOCATIONS_CATALOG,
  queryLocationDirectory,
  resolveLocationMarketSlug
} from "../src/index.ts";

test("India LGD canonical location catalog contains verified records, unique slugs, and state coverage", () => {
  assert.equal(INDIA_LOCATIONS_CATALOG.length, INDIA_LOCATION_IMPORT_META.acceptedTotal);
  assert.equal(INDIA_LOCATION_IMPORT_META.acceptedTotal, 5073);
  assert.equal(INDIA_LOCATION_IMPORT_META.statesCovered, 35);
  assert.equal(INDIA_LOCATION_IMPORT_META.popularCount, 14);

  const slugs = new Set(INDIA_LOCATIONS_CATALOG.map((c) => c.slug));
  assert.equal(slugs.size, INDIA_LOCATIONS_CATALOG.length, "All canonical location slugs must be unique");

  const states = new Set(INDIA_LOCATIONS_CATALOG.map((c) => c.state));
  assert.equal(states.size, 35);
});

test("Location directory search, A-Z filtering, pagination, and alias matching work across cities, towns, and localities", () => {
  const coimbatore = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Coimbatore" });
  assert.ok(coimbatore.items.some((i) => i.slug === "coimbatore"));

  const indiranagar = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Indiranagar" });
  const indItem = indiranagar.items.find((i) => i.slug === "indiranagar-bengaluru");
  assert.ok(indItem);
  assert.equal(indItem.parentSlug, "bengaluru");
  assert.equal(indItem.state, "Karnataka");
  assert.equal(indItem.district, "Bengaluru Urban");

  const bombayAlias = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Bombay" });
  assert.ok(bombayAlias.items.some((i) => i.slug === "mumbai"));

  const letterM = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { letter: "M", limit: 25, offset: 0 });
  assert.ok(letterM.totalCount > 25);
  assert.equal(letterM.items.length, 25);
  assert.ok(letterM.items.every((i) => i.name.toUpperCase().startsWith("M")));

  const page2 = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { letter: "M", limit: 25, offset: 25 });
  assert.equal(page2.items.length, 25);
  assert.notEqual(page2.items[0]?.slug, letterM.items[0]?.slug);
});

test("Parent-city resolution and GPS nearest-location resolution map localities to canonical event markets", () => {
  assert.equal(resolveLocationMarketSlug("indiranagar-bengaluru"), "bengaluru");
  assert.equal(resolveLocationMarketSlug("bandra-mumbai"), "mumbai");
  assert.equal(resolveLocationMarketSlug("panaji"), "goa");
  assert.equal(resolveLocationMarketSlug("hauz-khas-delhi"), "new-delhi");
  assert.equal(resolveLocationMarketSlug("all"), "all");

  const panaji = findLocationBySlug("panaji");
  assert.ok(panaji);
  assert.equal(panaji.parentSlug, "goa");

  // Coordinates in Indiranagar, Bengaluru -> resolves to Indiranagar (whose parentSlug is bengaluru)
  const nearBlr = findNearestLocation(12.9784, 77.6408);
  assert.ok(nearBlr);
  assert.equal(nearBlr.location.parentSlug ?? nearBlr.location.slug, "bengaluru");

  // Coordinates in Bandra, Mumbai -> resolves to Mumbai market
  const nearBom = findNearestLocation(19.0596, 72.8295);
  assert.ok(nearBom);
  assert.equal(nearBom.location.parentSlug ?? nearBom.location.slug, "mumbai");
});
