
const OVERPASS_URL = "https://overpass-api.de/api/interpreter";
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

const CATEGORY_FILTERS = {
  all: '["name"]',
  restaurant: '["amenity"~"restaurant|cafe|fast_food|bar"]',
  beauty: '["shop"~"beauty|hairdresser"]',
  construction: '["craft"~"builder|electrician|plumber|painter"]',
  automotive: '["shop"~"car_repair|car"]',
  health: '["amenity"~"clinic|dentist|pharmacy"]',
  hotel: '["tourism"~"hotel|guest_house|hostel"]',
  shop: '["shop"]',
  services: '["office"]'
};

function escapeQuery(value) {
  return String(value || "").replace(/["\\]/g, "");
}

async function geocode(city, region) {
  const location = region
    ? `${city}, województwo ${region}, Polska`
    : `${city}, Polska`;

  const url = new URL(NOMINATIM_URL);
  url.searchParams.set("q", location);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "pl");

  const response = await fetch(url, {
    headers: {
      "User-Agent": "LeadFinderPRO/3.0"
    }
  });

  if (!response.ok) {
    throw new Error("Nie udało się znaleźć podanej miejscowości.");
  }

  const data = await response.json();

  if (!data.length) {
    throw new Error("Nie znaleziono miejscowości. Sprawdź nazwę i województwo.");
  }

  return {
    lat: Number(data[0].lat),
    lon: Number(data[0].lon)
  };
}

function buildOverpassQuery(lat, lon, category) {
  const filter = CATEGORY_FILTERS[category] || CATEGORY_FILTERS.all;

  return `
[out:json][timeout:35];
(
  node(around:8000,${lat},${lon})${filter};
  way(around:8000,${lat},${lon})${filter};
  relation(around:8000,${lat},${lon})${filter};
);
out center tags;
`;
}

function extractEmail(tags) {
  return (
    tags.email ||
    tags["contact:email"] ||
    tags["contact:mail"] ||
    ""
  ).trim();
}

function extractPhone(tags) {
  return (
    tags.phone ||
    tags["contact:phone"] ||
    ""
  ).trim();
}

function extractWebsite(tags) {
  return (
    tags.website ||
    tags["contact:website"] ||
    tags.url ||
    ""
  ).trim();
}

function getAddress(tags) {
  const parts = [
    tags["addr:street"],
    tags["addr:housenumber"],
    tags["addr:postcode"],
    tags["addr:city"] || tags["addr:place"]
  ].filter(Boolean);

  return parts.join(" ") || "Brak adresu w OpenStreetMap";
}

function normalizeElement(element) {
  const tags = element.tags || {};

  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;

  return {
    id: `osm-${element.type}-${element.id}`,
    name: tags.name || "Firma bez nazwy",
    category:
      tags.amenity ||
      tags.shop ||
      tags.office ||
      tags.craft ||
      tags.tourism ||
      "Inna",
    address: getAddress(tags),
    city: tags["addr:city"] || "",
    email: extractEmail(tags),
    phone: extractPhone(tags),
    website: extractWebsite(tags),
    lat: lat ?? null,
    lon: lon ?? null,
    source: "OpenStreetMap"
  };
}

async function searchOverpass(query) {
  const response = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: `data=${encodeURIComponent(query)}`
  });

  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "Serwer wyszukiwania jest przeciążony. Spróbuj za chwilę."
        : "Błąd połączenia z OpenStreetMap."
    );
  }

  const data = await response.json();
  return data.elements || [];
}

export default async function handler(req, res) {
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
    const {
      city,
      region = "",
      category = "all",
      emailOnly = false
    } = req.body || {};

    if (!city || typeof city !== "string" || city.trim().length < 2) {
      return res.status(400).json({
        error: "Podaj prawidłową nazwę miasta."
      });
    }

    if (city.length > 100 || region.length > 100) {
      return res.status(400).json({
        error: "Podane dane są za długie."
      });
    }

    const coordinates = await geocode(
      escapeQuery(city.trim()),
      escapeQuery(region)
    );

    const query = buildOverpassQuery(
      coordinates.lat,
      coordinates.lon,
      category
    );

    const elements = await searchOverpass(query);

    let results = elements
      .map(normalizeElement)
      .filter(lead => lead.name !== "Firma bez nazwy");

    const unique = new Map();

    for (const lead of results) {
      unique.set(lead.id, lead);
    }

    results = [...unique.values()];

    if (emailOnly) {
      results = results.filter(lead => lead.email);
    }

    results.sort((a, b) => {
      if (a.email && !b.email) return -1;
      if (!a.email && b.email) return 1;
      return a.name.localeCompare(b.name, "pl");
    });

    return res.status(200).json({
      success: true,
      count: results.length,
      city,
      region,
      results
    });

  } catch (error) {
    console.error("LeadFinder search error:", error);

    return res.status(500).json({
      error: error.message || "Wystąpił nieoczekiwany błąd."
    });
  }
}
