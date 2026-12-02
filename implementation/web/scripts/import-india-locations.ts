import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { City, LocationType } from "@nightlifez/shared";

interface RawUlbRow {
  stateCode: string;
  stateName: string;
  lgdCode: string;
  version: string;
  nameEn: string;
  nameLocal: string;
  typeCode: string;
  censusCode: string;
}

export interface LocationImportReport {
  sourceDataset: string;
  sourceTimestamp: string;
  inputUlbRows: number;
  coverageRows: number;
  rejectedBlankRows: number;
  duplicateLgdMerged: number;
  duplicateSlugDisambiguated: number;
  acceptedTotal: number;
  countsByType: Record<LocationType, number>;
  statesCovered: number;
  popularCount: number;
  sampleRecords: City[];
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

function readCsvFile(filePath: string): Record<string, string>[] {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const headers = parseCsvLine(lines[0]!).map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]!);
    const rec: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      rec[headers[j]!] = (cols[j] ?? "").trim();
    }
    rows.push(rec);
  }
  return rows;
}

function toTitleCase(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w) => {
      if (!w) return "";
      const lower = w.toLowerCase();
      if (["and", "of", "the", "in"].includes(lower)) return lower;
      if (/^[ivxlcdm]+$/i.test(w) && w.length <= 4) return w.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cleanDisplayName(rawName: string): string {
  let clean = rawName
    .replace(/\s*\(gba\)\s*/gi, "")
    .replace(/\s*(greater\s+municipal\s+corporation|municipal\s+corporation|city\s+corporation|nct\s+municipal\s+council|municipal\s+council|city\s+municipal\s+council|town\s+municipal\s+council|town\s+panchayat|notified\s+area\s+council|cantonment\s+board|nagar\s+palika|nagar\s+parishad|nagar\s+panchayat)$/i, "")
    .replace(/^city\s+corporation\s+/i, "")
    .replace(/^greater\s+/i, "")
    .trim();
  if (!clean) clean = rawName.trim();
  if (clean === clean.toUpperCase() || clean === clean.toLowerCase()) {
    clean = toTitleCase(clean);
  }
  return clean.replace(/\s+/g, " ").trim();
}

const CANONICAL_METRO_OVERRIDES: Record<
  string,
  {
    slug: string;
    name: string;
    aliases: string[];
    isPopular: boolean;
    lat: number;
    lng: number;
    localityHint?: string;
    parentSlug?: string | null;
  }
> = {
  // Primary Mumbai (LGD 251488 Greater Mumbai)
  "251488": {
    slug: "mumbai",
    name: "Mumbai",
    aliases: ["Greater Mumbai", "Bombay", "MCGM", "BMC"],
    isPopular: true,
    lat: 19.076,
    lng: 72.8777,
    localityHint: "Bandra · Lower Parel"
  },
  // Bengaluru Central GBA (mapped via canonical Bengaluru entry too)
  "305851": {
    slug: "bengaluru-central",
    name: "Bengaluru Central",
    aliases: ["BBMP Central", "Bengaluru Central GBA"],
    isPopular: false,
    lat: 12.9716,
    lng: 77.5946,
    parentSlug: "bengaluru"
  },
  "305850": {
    slug: "bengaluru-east",
    name: "Bengaluru East",
    aliases: ["Indiranagar East", "Whitefield Zone"],
    isPopular: false,
    lat: 12.9784,
    lng: 77.6408,
    parentSlug: "bengaluru"
  },
  "305853": {
    slug: "bengaluru-north",
    name: "Bengaluru North",
    aliases: ["Yelahanka Zone", "Hebbal"],
    isPopular: false,
    lat: 13.0623,
    lng: 77.5871,
    parentSlug: "bengaluru"
  },
  "305852": {
    slug: "bengaluru-south",
    name: "Bengaluru South",
    aliases: ["Koramangala Zone", "Jayanagar"],
    isPopular: false,
    lat: 12.9279,
    lng: 77.6271,
    parentSlug: "bengaluru"
  },
  // Coimbatore (252653)
  "252653": {
    slug: "coimbatore",
    name: "Coimbatore",
    aliases: ["Kovai"],
    isPopular: true,
    lat: 11.0168,
    lng: 76.9558,
    localityHint: "RS Puram · Peelamedu"
  },
  // Chennai (252294 Greater Chennai Corporation)
  "252294": {
    slug: "chennai",
    name: "Chennai",
    aliases: ["Greater Chennai Corporation", "Madras", "GCC"],
    isPopular: true,
    lat: 13.0827,
    lng: 80.2707,
    localityHint: "Adyar · Nungambakkam"
  },
  // Hyderabad (251664 Telangana)
  "251664": {
    slug: "hyderabad",
    name: "Hyderabad",
    aliases: ["Cyberabad", "GHMC", "Secunderabad"],
    isPopular: true,
    lat: 17.385,
    lng: 78.4867,
    localityHint: "Jubilee Hills · Gachibowli"
  },
  // Panaji -> resolves to Goa event market
  "252071": {
    slug: "panaji",
    name: "Panaji",
    aliases: ["Panjim", "Goa Capital"],
    isPopular: false,
    lat: 15.4909,
    lng: 73.8278,
    parentSlug: "goa"
  },
  // New Delhi (276447)
  "276447": {
    slug: "new-delhi",
    name: "Delhi NCR",
    aliases: ["New Delhi", "Delhi", "NDMC", "National Capital Territory"],
    isPopular: true,
    lat: 28.6139,
    lng: 77.209,
    localityHint: "Connaught Place · Hauz Khas"
  },
  "276400": { slug: "east-delhi", name: "East Delhi", aliases: ["EDMC"], isPopular: false, lat: 28.65, lng: 77.3, parentSlug: "new-delhi" },
  "276401": { slug: "north-delhi", name: "North Delhi", aliases: ["NDMC North"], isPopular: false, lat: 28.7, lng: 77.2, parentSlug: "new-delhi" },
  "276402": { slug: "south-delhi", name: "South Delhi", aliases: ["SDMC"], isPopular: false, lat: 28.53, lng: 77.22, parentSlug: "new-delhi" },
  // Ahmedabad (251096 Ahmadabad)
  "251096": {
    slug: "ahmedabad",
    name: "Ahmedabad",
    aliases: ["Ahmadabad", "Amdavad", "AMC"],
    isPopular: true,
    lat: 23.0225,
    lng: 72.5714,
    localityHint: "SG Highway · Sindhu Bhavan"
  },
  "251530": {
    slug: "pune",
    name: "Pune",
    aliases: ["Poona", "PMC"],
    isPopular: true,
    lat: 18.5204,
    lng: 73.8567,
    localityHint: "Koregaon Park · Baner"
  },
  "250299": {
    slug: "kolkata",
    name: "Kolkata",
    aliases: ["Calcutta", "KMC"],
    isPopular: true,
    lat: 22.5726,
    lng: 88.3639,
    localityHint: "Park Street · Salt Lake"
  },
  "303088": {
    slug: "jaipur",
    name: "Jaipur",
    aliases: ["Pink City", "JMC"],
    isPopular: true,
    lat: 26.9124,
    lng: 75.7873,
    localityHint: "C-Scheme · MI Road"
  },
  "276386": {
    slug: "chandigarh",
    name: "Chandigarh",
    aliases: ["Tricity"],
    isPopular: true,
    lat: 30.7333,
    lng: 76.7794,
    localityHint: "Sector 17 · Sector 26"
  },
  "252220": {
    slug: "kochi",
    name: "Kochi",
    aliases: ["Cochin", "Ernakulam"],
    isPopular: true,
    lat: 9.9312,
    lng: 76.2673,
    localityHint: "Fort Kochi · Marine Drive"
  },
  "248576": {
    slug: "gurugram",
    name: "Gurugram",
    aliases: ["Gurgaon", "Cyber Hub"],
    isPopular: true,
    lat: 28.4595,
    lng: 77.0266,
    parentSlug: "new-delhi"
  },
  "301210": {
    slug: "noida",
    name: "Noida",
    aliases: ["New Okhla", "Gautam Buddha Nagar"],
    isPopular: false,
    lat: 28.5355,
    lng: 77.391,
    parentSlug: "new-delhi"
  }
};

const KNOWN_CITY_COORDS: Record<string, [number, number, boolean?, string[]?]> = {
  lucknow: [26.8467, 80.9462, false, ["LKO"]],
  indore: [22.7196, 75.8577, false, []],
  surat: [21.1702, 72.8311, false, []],
  nagpur: [21.1458, 79.0882, false, []],
  bhopal: [23.2599, 77.4126, false, []],
  visakhapatnam: [17.6868, 83.2185, false, ["Vizag"]],
  patna: [25.5941, 85.1376, false, []],
  bhubaneswar: [20.2961, 85.8245, false, ["BBSR"]],
  thiruvananthapuram: [8.5241, 76.9366, false, ["Trivandrum"]],
  guwahati: [26.1445, 91.7362, false, []],
  vadodara: [22.3072, 73.1812, false, ["Baroda"]],
  mysuru: [12.2958, 76.6394, false, ["Mysore"]],
  mysore: [12.2958, 76.6394, false, ["Mysuru"]],
  nashik: [19.9975, 73.7898, false, ["Nasik"]],
  udaipur: [24.5854, 73.7125, false, []],
  varanasi: [25.3176, 82.9739, false, ["Banaras", "Kashi"]],
  prayagraj: [25.4358, 81.8463, false, ["Allahabad"]],
  dehradun: [30.3165, 78.0322, false, ["Doon"]],
  shillong: [25.5788, 91.8933, false, []],
  mangaluru: [12.9141, 74.856, false, ["Mangalore"]],
  mangalore: [12.9141, 74.856, false, ["Mangaluru"]],
  madurai: [9.9252, 78.1198, false, []],
  tiruchirappalli: [10.7905, 78.7047, false, ["Trichy"]],
  vijayawada: [16.5062, 80.648, false, []],
  agra: [27.1767, 78.0081, false, []],
  kanpur: [26.4499, 80.3319, false, []],
  ludhiana: [30.901, 75.8573, false, []],
  amritsar: [31.634, 74.8723, false, []],
  ranchi: [23.3441, 85.3096, false, []],
  raipur: [21.2514, 81.6296, false, []],
  jodhpur: [26.2389, 73.0243, false, []],
  thane: [19.2183, 72.9781, false, []],
  "navi-mumbai": [19.033, 73.0297, false, ["Vashi", "Belapur"]],
  gangtok: [27.3314, 88.6138, false, []],
  puducherry: [11.9416, 79.8083, false, ["Pondicherry", "Pondy"]],
  shimla: [31.1048, 77.1734, false, []],
  jammu: [32.7266, 74.857, false, []],
  srinagar: [34.0837, 74.7973, false, []],
  imphal: [24.817, 93.9368, false, []],
  kohima: [25.6751, 94.1086, false, []],
  aizawl: [23.7271, 92.7176, false, []],
  agartala: [23.8315, 91.2868, false, []],
  itanagar: [27.0844, 93.6053, false, []],
  "port-blair": [11.6234, 92.7265, false, ["Sri Vijaya Puram"]]
};

// Curated major event-market hubs + urban localities that MUST resolve to their parent event market
const CURATED_EVENT_HUBS_AND_LOCALITIES: Array<Omit<City, "isActive" | "source" | "importedAt">> = [
  {
    id: "loc_market_bengaluru",
    slug: "bengaluru",
    name: "Bengaluru",
    localName: "ಬೆಂಗಳೂರು",
    aliases: ["Bangalore", "BBMP", "GBA", "Silicon Valley of India"],
    countryCode: "IN",
    state: "Karnataka",
    district: "Bengaluru Urban",
    parentSlug: null,
    locationType: "CITY",
    lgdCode: "305851",
    censusCode: "803162",
    latitude: 12.9716,
    longitude: 77.5946,
    locality: "Indiranagar · Koramangala",
    isPopular: true
  },
  {
    id: "loc_market_goa",
    slug: "goa",
    name: "Goa",
    localName: "गोवा",
    aliases: ["North Goa", "South Goa", "Panaji", "Vagator"],
    countryCode: "IN",
    state: "Goa",
    district: "North Goa",
    parentSlug: null,
    locationType: "CITY",
    lgdCode: "252071",
    censusCode: "803243",
    latitude: 15.4909,
    longitude: 73.8278,
    locality: "Vagator · Assagao",
    isPopular: true
  },
  // Bengaluru localities -> parentSlug bengaluru
  { id: "loc_indiranagar", slug: "indiranagar-bengaluru", name: "Indiranagar", aliases: ["100 Feet Road", "CMH Road"], countryCode: "IN", state: "Karnataka", district: "Bengaluru Urban", parentSlug: "bengaluru", locationType: "LOCALITY", latitude: 12.9784, longitude: 77.6408, locality: "Bengaluru", isPopular: false },
  { id: "loc_koramangala", slug: "koramangala-bengaluru", name: "Koramangala", aliases: ["Koramangala 4th Block", "Sony Signal"], countryCode: "IN", state: "Karnataka", district: "Bengaluru Urban", parentSlug: "bengaluru", locationType: "LOCALITY", latitude: 12.9352, longitude: 77.6245, locality: "Bengaluru", isPopular: false },
  { id: "loc_hsr_layout", slug: "hsr-layout-bengaluru", name: "HSR Layout", aliases: ["27th Main HSR"], countryCode: "IN", state: "Karnataka", district: "Bengaluru Urban", parentSlug: "bengaluru", locationType: "LOCALITY", latitude: 12.9116, longitude: 77.6389, locality: "Bengaluru", isPopular: false },
  { id: "loc_whitefield", slug: "whitefield-bengaluru", name: "Whitefield", aliases: ["ITPL", "Phoenix Marketcity"], countryCode: "IN", state: "Karnataka", district: "Bengaluru Urban", parentSlug: "bengaluru", locationType: "LOCALITY", latitude: 12.9698, longitude: 77.75, locality: "Bengaluru", isPopular: false },
  { id: "loc_mg_road_blr", slug: "mg-road-bengaluru", name: "MG Road & Church Street", aliases: ["Church Street", "Brigade Road"], countryCode: "IN", state: "Karnataka", district: "Bengaluru Urban", parentSlug: "bengaluru", locationType: "LOCALITY", latitude: 12.9756, longitude: 77.6066, locality: "Bengaluru", isPopular: false },
  // Mumbai localities -> parentSlug mumbai
  { id: "loc_bandra", slug: "bandra-mumbai", name: "Bandra West", aliases: ["Pali Hill", "Carter Road"], countryCode: "IN", state: "Maharashtra", district: "Mumbai Suburban", parentSlug: "mumbai", locationType: "LOCALITY", latitude: 19.0596, longitude: 72.8295, locality: "Mumbai", isPopular: false },
  { id: "loc_lower_parel", slug: "lower-parel-mumbai", name: "Lower Parel", aliases: ["Kamala Mills", "Todi Mills"], countryCode: "IN", state: "Maharashtra", district: "Mumbai", parentSlug: "mumbai", locationType: "LOCALITY", latitude: 18.9977, longitude: 72.8303, locality: "Mumbai", isPopular: false },
  { id: "loc_andheri", slug: "andheri-west-mumbai", name: "Andheri West", aliases: ["Lokhandwala", "Versova"], countryCode: "IN", state: "Maharashtra", district: "Mumbai Suburban", parentSlug: "mumbai", locationType: "LOCALITY", latitude: 19.1364, longitude: 72.8296, locality: "Mumbai", isPopular: false },
  { id: "loc_colaba", slug: "colaba-mumbai", name: "Colaba & Fort", aliases: ["South Bombay", "SoBo", "Kala Ghoda"], countryCode: "IN", state: "Maharashtra", district: "Mumbai", parentSlug: "mumbai", locationType: "LOCALITY", latitude: 18.9067, longitude: 72.8147, locality: "Mumbai", isPopular: false },
  // Goa nightlife pockets -> parentSlug goa
  { id: "loc_vagator", slug: "vagator-goa", name: "Vagator", aliases: ["Ozran", "Chapora"], countryCode: "IN", state: "Goa", district: "North Goa", parentSlug: "goa", locationType: "LOCALITY", latitude: 15.5979, longitude: 73.7448, locality: "Goa", isPopular: false },
  { id: "loc_assagao", slug: "assagao-goa", name: "Assagao", aliases: ["Anjuna Assagao"], countryCode: "IN", state: "Goa", district: "North Goa", parentSlug: "goa", locationType: "LOCALITY", latitude: 15.5944, longitude: 73.7679, locality: "Goa", isPopular: false },
  { id: "loc_anjuna", slug: "anjuna-goa", name: "Anjuna", aliases: ["Curlies", "Arpora"], countryCode: "IN", state: "Goa", district: "North Goa", parentSlug: "goa", locationType: "LOCALITY", latitude: 15.5736, longitude: 73.7407, locality: "Goa", isPopular: false },
  // Hyderabad localities -> parentSlug hyderabad
  { id: "loc_jubilee_hills", slug: "jubilee-hills-hyderabad", name: "Jubilee Hills", aliases: ["Road No 36", "Road No 45"], countryCode: "IN", state: "Telangana", district: "Hyderabad", parentSlug: "hyderabad", locationType: "LOCALITY", latitude: 17.4326, longitude: 78.4071, locality: "Hyderabad", isPopular: false },
  { id: "loc_gachibowli", slug: "gachibowli-hyderabad", name: "Gachibowli & HITEC City", aliases: ["HITEC City", "Financial District"], countryCode: "IN", state: "Telangana", district: "Rangareddy", parentSlug: "hyderabad", locationType: "LOCALITY", latitude: 17.4401, longitude: 78.3489, locality: "Hyderabad", isPopular: false },
  // Chennai localities -> parentSlug chennai
  { id: "loc_adyar", slug: "adyar-chennai", name: "Adyar & Besant Nagar", aliases: ["Besant Nagar", "Bessy"], countryCode: "IN", state: "Tamil Nadu", district: "Chennai", parentSlug: "chennai", locationType: "LOCALITY", latitude: 13.0012, longitude: 80.2565, locality: "Chennai", isPopular: false },
  { id: "loc_nungambakkam", slug: "nungambakkam-chennai", name: "Nungambakkam", aliases: ["Khader Nawaz Khan Road", "Alwarpet"], countryCode: "IN", state: "Tamil Nadu", district: "Chennai", parentSlug: "chennai", locationType: "LOCALITY", latitude: 13.0569, longitude: 80.2425, locality: "Chennai", isPopular: false },
  // Coimbatore localities -> parentSlug coimbatore
  { id: "loc_rs_puram", slug: "rs-puram-coimbatore", name: "RS Puram", aliases: ["Race Course Road"], countryCode: "IN", state: "Tamil Nadu", district: "Coimbatore", parentSlug: "coimbatore", locationType: "LOCALITY", latitude: 11.0081, longitude: 76.9506, locality: "Coimbatore", isPopular: false },
  { id: "loc_peelamedu", slug: "peelamedu-coimbatore", name: "Peelamedu & Saravanampatti", aliases: ["Avinashi Road"], countryCode: "IN", state: "Tamil Nadu", district: "Coimbatore", parentSlug: "coimbatore", locationType: "LOCALITY", latitude: 11.0283, longitude: 77.0273, locality: "Coimbatore", isPopular: false },
  // Delhi localities -> parentSlug new-delhi
  { id: "loc_hauz_khas", slug: "hauz-khas-delhi", name: "Hauz Khas & Saket", aliases: ["HKV", "Select Citywalk"], countryCode: "IN", state: "Delhi", district: "South Delhi", parentSlug: "new-delhi", locationType: "LOCALITY", latitude: 28.5494, longitude: 77.2001, locality: "Delhi NCR", isPopular: false },
  // Pune & Kolkata localities
  { id: "loc_koregaon_park", slug: "koregaon-park-pune", name: "Koregaon Park", aliases: ["KP Pune", "Kalyani Nagar"], countryCode: "IN", state: "Maharashtra", district: "Pune", parentSlug: "pune", locationType: "LOCALITY", latitude: 18.5362, longitude: 73.894, locality: "Pune", isPopular: false },
  { id: "loc_park_street", slug: "park-street-kolkata", name: "Park Street & Salt Lake", aliases: ["Sector V", "Camac Street"], countryCode: "IN", state: "West Bengal", district: "Kolkata", parentSlug: "kolkata", locationType: "LOCALITY", latitude: 22.5513, longitude: 88.352, locality: "Kolkata", isPopular: false }
];

export function buildLocationsFromLgd(inputDir: string): { items: City[]; report: LocationImportReport } {
  const ulbPath = path.join(inputDir, "urban_local_bodies.01Dec2026.csv");
  const covPath = path.join(inputDir, "statewise_ulbs_coverage.01Dec2026.csv");
  if (!fs.existsSync(ulbPath)) {
    throw new Error(`LGD dataset not found at ${ulbPath}`);
  }

  const ulbRaw = readCsvFile(ulbPath);
  const covRaw = fs.existsSync(covPath) ? readCsvFile(covPath) : [];

  const districtByLgd = new Map<string, string>();
  for (const r of covRaw) {
    const code = r["Local Body Code"] ?? "";
    const dist = r["District Name (In English)"] ?? "";
    if (code && dist && !districtByLgd.has(code)) {
      districtByLgd.set(code, toTitleCase(dist));
    }
  }

  const nowIso = "2026-12-01T13:15:00.000Z";
  const seenLgd = new Set<string>();
  const usedSlugs = new Map<string, number>();
  let rejectedBlankRows = 0;
  let duplicateLgdMerged = 0;
  let duplicateSlugDisambiguated = 0;

  const items: City[] = [];
  for (const hub of CURATED_EVENT_HUBS_AND_LOCALITIES) {
    usedSlugs.set(hub.slug, 1);
    items.push({
      ...hub,
      isActive: true,
      source: hub.locationType === "LOCALITY" ? "CURATED_LOCALITY" : "LGD_2026_12_01",
      importedAt: nowIso
    });
  }

  for (const r of ulbRaw) {
    const lgdCode = (r["Local Body Code"] ?? "").trim();
    const rawName = (r["Local Body Name (In English)"] ?? "").trim();
    const rawState = (r["State Name"] ?? "").trim();
    const typeCode = (r["Localbody Type Code"] ?? "").trim();
    const rawLocalName = (r["Local Body Name (In Local)"] ?? "").trim();
    const censusRaw = (r["Census 2011 Code"] ?? "").trim();

    if (!lgdCode || !rawName || !rawState) {
      rejectedBlankRows++;
      continue;
    }
    if (seenLgd.has(lgdCode)) {
      duplicateLgdMerged++;
      continue;
    }
    seenLgd.add(lgdCode);

    const state = toTitleCase(rawState);
    const district = districtByLgd.get(lgdCode) ?? null;
    const override = CANONICAL_METRO_OVERRIDES[lgdCode];

    const displayName = override?.name ?? cleanDisplayName(rawName);
    let slug = override?.slug ?? slugify(displayName);
    if (!slug) {
      slug = `lgd-${lgdCode}`;
    }

    // Disambiguate colliding slugs across Indian states (e.g., Hyderabad UP vs Hyderabad Telangana)
    if (usedSlugs.has(slug)) {
      duplicateSlugDisambiguated++;
      const stateSlug = `${slug}-${slugify(state)}`;
      if (!usedSlugs.has(stateSlug)) {
        slug = stateSlug;
      } else {
        slug = `${stateSlug}-${lgdCode}`;
      }
    }
    usedSlugs.set(slug, (usedSlugs.get(slug) ?? 0) + 1);

    const locationType: LocationType =
      override?.parentSlug ? "LOCALITY" : typeCode === "4" || typeCode === "21" ? "CITY" : "TOWN";

    const knownCoord = KNOWN_CITY_COORDS[slug];
    const aliasesSet = new Set<string>(override?.aliases ?? []);
    if (rawName.toLowerCase() !== displayName.toLowerCase()) {
      aliasesSet.add(rawName);
    }
    if (knownCoord?.[3]) {
      for (const a of knownCoord[3]) aliasesSet.add(a);
    }

    const localName =
      rawLocalName && rawLocalName.toLowerCase() !== rawName.toLowerCase() && rawLocalName.toLowerCase() !== displayName.toLowerCase()
        ? rawLocalName
        : null;

    items.push({
      id: `loc_lgd_${lgdCode}`,
      slug,
      name: displayName,
      localName,
      aliases: [...aliasesSet],
      countryCode: "IN",
      state,
      district,
      parentSlug: override?.parentSlug ?? (district ? null : null),
      locationType,
      lgdCode,
      censusCode: censusRaw && censusRaw !== "0" ? censusRaw : null,
      latitude: override?.lat ?? knownCoord?.[0] ?? null,
      longitude: override?.lng ?? knownCoord?.[1] ?? null,
      locality: override?.localityHint ?? (district ? `${district} · ${state}` : state),
      isActive: true,
      isPopular: Boolean(override?.isPopular || knownCoord?.[2]),
      source: censusRaw && censusRaw !== "0" ? "LGD_2026_12_01+CENSUS_2011" : "LGD_2026_12_01",
      importedAt: nowIso
    });
  }

  // Deterministic alphabetical sort with Popular Hubs easy to retrieve
  items.sort((a, b) => a.name.localeCompare(b.name, "en-IN"));

  const countsByType: Record<LocationType, number> = { CITY: 0, TOWN: 0, LOCALITY: 0 };
  for (const item of items) {
    const t = item.locationType ?? "TOWN";
    countsByType[t]++;
  }

  const report: LocationImportReport = {
    sourceDataset: "Government of India LGD Urban Local Bodies (01 Dec 2026) + Census 2011 PLCN + District Coverage",
    sourceTimestamp: nowIso,
    inputUlbRows: ulbRaw.length,
    coverageRows: covRaw.length,
    rejectedBlankRows,
    duplicateLgdMerged,
    duplicateSlugDisambiguated,
    acceptedTotal: items.length,
    countsByType,
    statesCovered: new Set(items.map((i) => i.state)).size,
    popularCount: items.filter((i) => i.isPopular).length,
    sampleRecords: [
      items.find((i) => i.slug === "bengaluru")!,
      items.find((i) => i.slug === "mumbai")!,
      items.find((i) => i.slug === "new-delhi")!,
      items.find((i) => i.slug === "indiranagar-bengaluru")!,
      items.find((i) => i.slug === "coimbatore")!,
      items.find((i) => i.slug === "panaji")!
    ].filter(Boolean)
  };

  return { items, report };
}

function writeSharedCatalogModule(items: City[], report: LocationImportReport, outPath: string) {
  // Store compact tuples so bundle size & parse speed remain tiny across Next.js & React Native
  // Tuple: [id, slug, name, localName, aliasesPipe, state, district, parentSlug, typeCode, lgdCode, censusCode, lat, lng, locality, popularNum]
  const packed = items.map((c) => [
    c.id ?? c.slug,
    c.slug,
    c.name,
    c.localName ?? "",
    (c.aliases ?? []).join("|"),
    c.state,
    c.district ?? "",
    c.parentSlug ?? "",
    c.locationType === "CITY" ? "C" : c.locationType === "LOCALITY" ? "L" : "T",
    c.lgdCode ?? "",
    c.censusCode ?? "",
    c.latitude ?? null,
    c.longitude ?? null,
    c.locality ?? "",
    c.isPopular ? 1 : 0
  ]);

  const tsSource = `/* Auto-generated by scripts/import-india-locations.ts from LGD 2026-12-01 + Census 2011. Do not edit manually. */
import type { City } from "./types.ts";

export const INDIA_LOCATION_IMPORT_META = ${JSON.stringify(
    {
      sourceDataset: report.sourceDataset,
      sourceTimestamp: report.sourceTimestamp,
      acceptedTotal: report.acceptedTotal,
      countsByType: report.countsByType,
      statesCovered: report.statesCovered,
      popularCount: report.popularCount
    },
    null,
    2
  )} as const;

type PackedLocationTuple = [
  string, string, string, string, string, string, string, string,
  "C" | "T" | "L", string, string, number | null, number | null, string, 0 | 1
];

const PACKED_INDIA_LOCATIONS: PackedLocationTuple[] = ${JSON.stringify(packed)};

export const INDIA_LOCATIONS_CATALOG: City[] = PACKED_INDIA_LOCATIONS.map((t) => ({
  id: t[0],
  slug: t[1],
  name: t[2],
  localName: t[3] || null,
  aliases: t[4] ? t[4].split("|") : [],
  countryCode: "IN",
  state: t[5],
  district: t[6] || null,
  parentSlug: t[7] || null,
  locationType: t[8] === "C" ? "CITY" : t[8] === "L" ? "LOCALITY" : "TOWN",
  lgdCode: t[9] || null,
  censusCode: t[10] || null,
  latitude: t[11],
  longitude: t[12],
  locality: t[13] || undefined,
  isActive: true,
  isPopular: t[14] === 1,
  source: t[10] ? "LGD_2026_12_01+CENSUS_2011" : t[9] ? "LGD_2026_12_01" : "CURATED_LOCALITY",
  importedAt: ${JSON.stringify(report.sourceTimestamp)}
}));
`;
  fs.writeFileSync(outPath, tsSource, "utf8");
}

async function commitToPostgres(items: City[], report: LocationImportReport, dbUrl: string) {
  const host = new URL(dbUrl).hostname;
  if (!["127.0.0.1", "localhost"].includes(host) && process.env.ALLOW_REMOTE_LOCATION_IMPORT !== "true") {
    throw new Error(`Refusing remote DB write without ALLOW_REMOTE_LOCATION_IMPORT=true (host: ${host})`);
  }
  const pool = new pg.Pool({ connectionString: dbUrl });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const chunkSize = 500;
    for (let i = 0; i < items.length; i += chunkSize) {
      const slice = items.slice(i, i + chunkSize);
      const values: unknown[] = [];
      const placeholders: string[] = [];
      slice.forEach((c, idx) => {
        const off = idx * 17;
        placeholders.push(
          `($${off + 1},$${off + 2},$${off + 3},$${off + 4},$${off + 5}::jsonb,$${off + 6},$${off + 7},$${off + 8},$${off + 9},$${off + 10},$${off + 11},$${off + 12},$${off + 13},$${off + 14},$${off + 15},$${off + 16},$${off + 17})`
        );
        values.push(
          c.id ?? c.slug,
          c.slug,
          c.name,
          c.localName ?? null,
          JSON.stringify(c.aliases ?? []),
          c.countryCode ?? "IN",
          c.state,
          c.district ?? null,
          c.parentSlug ?? null,
          c.locationType ?? "TOWN",
          c.lgdCode ?? null,
          c.censusCode ?? null,
          c.latitude ?? null,
          c.longitude ?? null,
          c.locality ?? null,
          c.isPopular,
          c.source ?? "LGD_2026_12_01"
        );
      });
      await client.query(
        `INSERT INTO cities (
           id, slug, name, local_name, aliases_json, country_code, state, district,
           parent_slug, location_type, lgd_code, census_code, latitude, longitude,
           locality, is_popular, source
         ) VALUES ${placeholders.join(",")}
         ON CONFLICT (slug) DO UPDATE SET
           id = EXCLUDED.id,
           name = EXCLUDED.name,
           local_name = COALESCE(EXCLUDED.local_name, cities.local_name),
           aliases_json = EXCLUDED.aliases_json,
           state = EXCLUDED.state,
           district = COALESCE(EXCLUDED.district, cities.district),
           parent_slug = COALESCE(EXCLUDED.parent_slug, cities.parent_slug),
           location_type = EXCLUDED.location_type,
           lgd_code = COALESCE(EXCLUDED.lgd_code, cities.lgd_code),
           census_code = COALESCE(EXCLUDED.census_code, cities.census_code),
           latitude = COALESCE(EXCLUDED.latitude, cities.latitude),
           longitude = COALESCE(EXCLUDED.longitude, cities.longitude),
           locality = COALESCE(EXCLUDED.locality, cities.locality),
           is_popular = EXCLUDED.is_popular,
           source = EXCLUDED.source,
           is_active = TRUE,
           imported_at = NOW()`,
        values
      );
    }
    await client.query(
      `INSERT INTO audit_logs (id, actor_user_id, actor_email, actor_role, action, target_type, target_id, after_json)
       VALUES ($1, 'system', 'system@nightlifez.local', 'system', 'INDIA_LOCATIONS_IMPORT', 'cities', 'bulk', $2::jsonb)`,
      [`aud_${crypto.randomUUID().slice(0, 12)}`, JSON.stringify({ ...report, sampleRecords: undefined })]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const args = process.argv.slice(2);
  const inputIdx = args.indexOf("--input");
  const inputDir = inputIdx >= 0 && args[inputIdx + 1] ? args[inputIdx + 1]! : "/tmp/lgd_2026_12_01";
  const writeCatalog = args.includes("--write-catalog");
  const commit = args.includes("--commit");

  const { items, report } = buildLocationsFromLgd(inputDir);
  console.log("=== INDIA LOCATION IMPORT DRY-RUN REPORT ===");
  console.log(JSON.stringify(report, null, 2));

  if (writeCatalog) {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const sharedOut = path.resolve(here, "../../shared/src/india-locations-data.ts");
    writeSharedCatalogModule(items, report, sharedOut);
    console.log(`Generated ${sharedOut} (${items.length} normalized Indian locations).`);
  }

  if (commit) {
    const dbUrl = process.env.DATABASE_URL?.trim();
    if (!dbUrl) throw new Error("DATABASE_URL is required with --commit");
    await commitToPostgres(items, report, dbUrl);
    console.log(`Upserted ${items.length} Indian locations into PostgreSQL cleanly.`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
