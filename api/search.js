"use strict";

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

const CATEGORY_FILTERS = {
  all: "",
  restaurant: '["amenity"~"restaurant|cafe|fast_food|bar"]',
  shop: '["shop"]',
  beauty: '["shop"~"beauty"]',
  construction: '["craft"~"builder|electrician|plumber|painter"]',
  automotive: '["shop"~"car|car_repair|car_parts"]',
  health: '["amenity"~"doctors|dentist|clinic|pharmacy"]',
  services: '["office"]',
  hotel: '["tourism"~"hotel|guest_house"]'
};

function clean(value, max = 120) {
  return String(value || "").trim().slice(0, max);
}

function getCategory(tags = {}) {
  return (
    tags.shop ||
    tags.amenity ||
    tags.office ||
    tags.craft ||
    tags.tourism ||
    tags.leisure ||
    "Firma"
  );
}

function getAddress(tags = {}) {
  const street = tags["addr:street"];
  const number = tags["addr:housenumber"];
  const postcode = tags["addr:postcode"];
  const city = tags["addr:city"];

  const first = [street, number].filter(Boolean).join(" ");

  return [first, postcode, city].filter(Boolean).join(", ");
}

function getEmail(tags = {}) {
  return clean(tags.email || tags["contact:email"], 200);
}

function getWebsite(tags = {}) {
  return clean(tags.website || tags["contact:website"], 300);
}

function getPhone(tags = {}) {
  return clean(tags.phone || tags["contact:phone"], 80);
}

function normalizeCompany(element) {
  const tags = element.tags || {};

  const name = clean(tags.name || tags.brand || tags.operator, 150);

  if (!name) return null;

  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;

  return {
    id: `${element.type}-${element.id}`,
    name,
    address: getAddress(tags),
    category: getCategory(tags),
    email: getEmail(tags),
    phone: getPhone(tags),
    website: getWebsite(tags),
    coordinates: lat != null && lon != null
      ? { lat, lon }
      : null,
    source: "OpenStreetMap"
  };
}

async function findLocation(city) {
  const url = new URL(NOMINATIM_URL);

  url.searchParams.set("q", city);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("countrycodes", "pl");

  const response = await fetch(url, {
    headers: {
      "User-Agent": "LeadFinderPRO/1.0"
    }
  });

  if (!response.ok) {
    throw new Error("Nie udało się znaleźć miejscowości.");
  }

  const data = await response.json();

  if (!data.length) {
    throw new Error("Nie znaleziono takiej miejscowości.");
  }

  return {
    lat: Number(data[0].lat),
    lon: Number(data[0].lon),
    name: data[0].display_name
  };
}

async function searchOverpass(location, category) {
  const filter = CATEGORY_FILTERS[category] ?? "";

  const around = 12000;

  const query = `
[out:json][timeout:35];
(
  node["name"]${filter}(around:${around},${location.lat},${location.lon});
  way["name"]${filter}(around:${around},${location.lat},${location.lon});
  relation["name"]${filter}(around:${around},${location.lat},${location.lon});
);
out center tags 250;
`;

  const response = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": "LeadFinderPRO/1.0"
    },
    body: new URLSearchParams({ data: query })
  });

  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "Serwer danych jest chwilowo przeciążony. Spróbuj później."
        : "Nie udało się pobrać danych OpenStreetMap."
    );
  }

  const data = await response.json();

  return (data.elements || [])
    .map(normalizeCompany)
    .filter(Boolean);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Dozwolona jest tylko metoda POST."
    });
  }

  try {
    const body = typeof req.body === "string"
      ? JSON.parse(req.body)
      : req.body || {};

    const city = clean(body.city, 100);
    const category = clean(body.category || "all", 40);
    const emailOnly = Boolean(body.emailOnly);

    if (!city) {
      return res.status(400).json({
        error: "Podaj miasto lub miejscowość."
      });
    }

    if (!Object.prototype.hasOwnProperty.call(
      CATEGORY_FILTERS,
      category
    )) {
      return res.status(400).json({
        error: "Nieprawidłowa kategoria."
      });
    }

    const location = await findLocation(city);

    let results = await searchOverpass(location, category);

    // Zostawiamy firmy bez wpisanej strony WWW w OSM.
    results = results.filter(company => !company.website);

    if (emailOnly) {
      results = results.filter(company => company.email);
    }

    const unique = new Map();

    for (const company of results) {
      unique.set(company.id, company);
    }

    return res.status(200).json({
      success: true,
      location: location.name,
      count: unique.size,
      results: [...unique.values()]
    });

  } catch (error) {
    console.error("LeadFinder API:", error);

    return res.status(500).json({
      error: error.message || "Wewnętrzny błąd serwera."
    });
  }
};
