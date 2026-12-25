
const OVERPASS_SERVERS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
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

async function timedFetch(url, options = {}, timeout = 10000) {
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
  const query = region
    ? `${city}, województwo ${region}, Polska`
    : `${city}, Polska`;

  const url = new URL(NOMINATIM_URL);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  url.searchParams.set("countrycodes", "pl");

  const response = await timedFetch(url, {
    headers: {
      "User-Agent": "LeadFinderPRO/3.2 (website search application)"
    }
  }, 10000);

  if (!response.ok) {
    throw new Error(`Geokoder zwrócił błąd HTTP ${response.status}.`);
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
[out:json][timeout:10][maxsize:134217728];
(
  node(around:5000,${lat},${lon})${filter};
  way(around:5000,${lat},${lon})${filter};
);
out center tags;
`;
}

async function searchOverpass(query) {
  const errors = [];

  for (const server of OVERPASS_SERVERS) {
    try {
      const response = await timedFetch(server, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Accept": "application/json"
        },
        body: `data=${encodeURIComponent(query)}`
      }, 12000);

      if (!response.ok) {
        errors.push(`${new URL(server).hostname}: HTTP ${response.status}`);
        continue;
      }

      const data = await response.json();

      if (!Array.isArray(data.elements)) {
        errors.push(`${new URL(server).hostname}: nieprawidłowa odpowiedź`);
        continue;
      }

      return data.elements;

    } catch (error) {
      errors.push(
        `${new URL(server).hostname}: ${
          error.name === "AbortError" ? "timeout" : error.message
        }`
      );
    }
  }

  console.error("Overpass errors:", errors);

  throw new Error(
    "Nie udało się połączyć z żadnym serwerem. Szczegóły znajdują się w logach Vercel."
  );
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
    address: [
      tags["addr:street"],
      tags["addr:housenumber"],
      tags["addr:postcode"],
      tags["addr:city"] || tags["addr:place"]
    ].filter(Boolean).join(" ") || "Brak adresu w OpenStreetMap",
    city: tags["addr:city"] || "",
    email: (
      tags.email ||
      tags["contact:email"] ||
      tags["contact:mail"] ||
      ""
    ).trim(),
    phone: (
      tags.phone ||
      tags["contact:phone"] ||
      ""
    ).trim(),
    website: (
      tags.website ||
      tags["contact:website"] ||
      tags.url ||
      ""
    ).trim(),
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
    const query = buildQuery(coordinates.lat, coordinates.lon, category);

    let results = (await searchOverpass(query))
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
    console.error("LeadFinder API error:", error);

    return res.status(502).json({
      error: error.message || "Nie udało się wykonać wyszukiwania."
    });
  }
}
