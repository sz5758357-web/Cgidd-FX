
const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter"
];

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

function clean(value) {
  return String(value || "").replace(/["\\]/g, "").trim();
}

async function fetchWithTimeout(url, options = {}, timeout = 25000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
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

  const response = await fetchWithTimeout(url, {
    headers: {
      "User-Agent": "LeadFinderPRO/3.1"
    }
  }, 15000);

  if (!response.ok) {
    throw new Error("Nie udało się połączyć z geokoderem OpenStreetMap.");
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

function buildQuery(lat, lon, category) {
  const filter = CATEGORY_FILTERS[category] || CATEGORY_FILTERS.all;

  return `
[out:json][timeout:30];
(
  node(around:8000,${lat},${lon})${filter};
  way(around:8000,${lat},${lon})${filter};
  relation(around:8000,${lat},${lon})${filter};
);
out center tags;
`;
}

async function searchOverpass(query) {
  let lastError = null;

  for (const server of OVERPASS_SERVERS) {
    try {
      const response = await fetchWithTimeout(server, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: `data=${encodeURIComponent(query)}`
      }, 40000);

      if (!response.ok) {
        lastError = new Error(
          `Serwer ${server} zwrócił kod ${response.status}.`
        );
        continue;
      }

      const data = await response.json();

      if (!Array.isArray(data.elements)) {
        lastError = new Error("Serwer zwrócił nieprawidłowe dane.");
        continue;
      }

      return data.elements;

    } catch (error) {
      lastError = error;
    }
  }

  console.error("Wszystkie serwery Overpass zawiodły:", lastError);

  throw new Error(
    "Wszystkie serwery wyszukiwania są chwilowo niedostępne. Spróbuj ponownie za kilka minut."
  );
}

function getEmail(tags) {
  return (
    tags.email ||
    tags["contact:email"] ||
    tags["contact:mail"] ||
    ""
  ).trim();
}

function getPhone(tags) {
  return (
    tags.phone ||
    tags["contact:phone"] ||
    ""
  ).trim();
}

function getWebsite(tags) {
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
    email: getEmail(tags),
    phone: getPhone(tags),
    website: getWebsite(tags),
    lat: element.lat ?? element.center?.lat ?? null,
    lon: element.lon ?? element.center?.lon ?? null,
    source: "OpenStreetMap"
  };
}

export default async function handler(req, res) {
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

    if (
      typeof city !== "string" ||
      city.trim().length < 2 ||
      city.length > 100
    ) {
      return res.status(400).json({
        error: "Podaj prawidłową nazwę miasta."
      });
    }

    if (typeof region !== "string" || region.length > 100) {
      return res.status(400).json({
        error: "Nieprawidłowe województwo."
      });
    }

    const safeCity = clean(city);
    const safeRegion = clean(region);

    const coordinates = await geocode(safeCity, safeRegion);

    const query = buildQuery(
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
      city: safeCity,
      region: safeRegion,
      results
    });

  } catch (error) {
    console.error("LeadFinder API:", error);

    return res.status(502).json({
      error: error.message || "Nie udało się wykonać wyszukiwania."
    });
  }
}
