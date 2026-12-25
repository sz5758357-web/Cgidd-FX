const OVERPASS_URL =
  "https://overpass.private.coffee/api/interpreter";

const NOMINATIM_URL =
  "https://nominatim.openstreetmap.org/search";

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

// Cache działa w obrębie jednej ciepłej instancji funkcji Vercel.
const cache = new Map();

const GEOCODE_TTL = 60 * 60 * 1000;
const RESULTS_TTL = 15 * 60 * 1000;
const MAX_CACHE_ITEMS = 100;

let lastNominatimRequest = 0;
let nominatimQueue = Promise.resolve();
let overpassBusy = false;

const inFlightSearches = new Map();

function clean(value) {
  return String(value || "")
    .replace(/["\\]/g, "")
    .trim();
}

function getCache(key) {
  const item = cache.get(key);

  if (!item) return null;

  if (Date.now() > item.expiresAt) {
    cache.delete(key);
    return null;
  }

  return item.value;
}

function setCache(key, value, ttl) {
  if (cache.size >= MAX_CACHE_ITEMS) {
    const firstKey = cache.keys().next().value;

    if (firstKey) {
      cache.delete(firstKey);
    }
  }

  cache.set(key, {
    value,
    expiresAt: Date.now() + ttl
  });
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function timedFetch(url, options = {}, timeout = 20000) {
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

// Nominatim: maksymalnie jedno zapytanie na sekundę
// w obrębie tej samej instancji funkcji.
function withNominatimLimit(task) {
  const run = nominatimQueue.then(async () => {
    const elapsed = Date.now() - lastNominatimRequest;
    const wait = Math.max(0, 1000 - elapsed);

    if (wait > 0) {
      await sleep(wait);
    }

    lastNominatimRequest = Date.now();

    return task();
  });

  nominatimQueue = run.catch(() => {});

  return run;
}

async function geocode(city, region) {
  const query = region
    ? `${city}, województwo ${region}, Polska`
    : `${city}, Polska`;

  const cacheKey = `geo:${query.toLowerCase()}`;

  const cached = getCache(cacheKey);

  if (cached) {
    return cached;
  }

  return withNominatimLimit(async () => {
    // Sprawdzenie ponownie po wejściu do kolejki.
    const secondCacheCheck = getCache(cacheKey);

    if (secondCacheCheck) {
      return secondCacheCheck;
    }

    const url = new URL(NOMINATIM_URL);

    url.searchParams.set("q", query);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("limit", "1");
    url.searchParams.set("countrycodes", "pl");

    let response;

    try {
      response = await timedFetch(
        url,
        {
          headers: {
            "User-Agent": "LeadFinderPRO/3.3 (OpenStreetMap data client)",
            "Accept": "application/json",
            "Accept-Language": "pl"
          }
        },
        12000
      );
    } catch (error) {
      if (error.name === "AbortError") {
        throw new Error("Geokoder nie odpowiedział na czas.");
      }

      throw new Error("Nie udało się połączyć z geokoderem.");
    }

    if (!response.ok) {
      const error = new Error(
        `Geokoder zwrócił błąd HTTP ${response.status}.`
      );

      error.statusCode = response.status === 429 ? 429 : 502;

      throw error;
    }

    const data = await response.json();

    if (!Array.isArray(data) || !data.length) {
      throw new Error(
        "Nie znaleziono miejscowości. Sprawdź nazwę i województwo."
      );
    }

    const coordinates = {
      lat: Number(data[0].lat),
      lon: Number(data[0].lon)
    };

    if (
      !Number.isFinite(coordinates.lat) ||
      !Number.isFinite(coordinates.lon)
    ) {
      throw new Error("Geokoder zwrócił nieprawidłowe współrzędne.");
    }

    setCache(cacheKey, coordinates, GEOCODE_TTL);

    return coordinates;
  });
}

function buildQuery(lat, lon, category) {
  const filter = CATEGORY_FILTERS[category];

  return `
[out:json][timeout:15];
(
  node(around:5000,${lat},${lon})${filter};
  way(around:5000,${lat},${lon})${filter};
);
out center tags;
`;
}

async function searchOverpass(query) {
  const cacheKey = `overpass:${query}`;
  const cached = getCache(cacheKey);

  if (cached) {
    return cached;
  }

  // Identyczne zapytania korzystają z jednego trwającego pobierania.
  if (inFlightSearches.has(cacheKey)) {
    return inFlightSearches.get(cacheKey);
  }

  // Nie uruchamiamy wielu różnych zapytań naraz
  // w tej samej instancji.
  if (overpassBusy) {
    const error = new Error(
      "Inne wyszukiwanie już trwa. Poczekaj chwilę i spróbuj ponownie."
    );

    error.statusCode = 503;
    throw error;
  }

  const task = (async () => {
    overpassBusy = true;

    try {
      let response;

      try {
        response = await timedFetch(
          OVERPASS_URL,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              "Accept": "application/json",
              "User-Agent": "LeadFinderPRO/3.3"
            },
            body: new URLSearchParams({ data: query }).toString()
          },
          25000
        );
      } catch (error) {
        if (error.name === "AbortError") {
          const timeoutError = new Error(
            "Serwer OpenStreetMap nie odpowiedział na czas. Spróbuj później."
          );

          timeoutError.statusCode = 504;
          throw timeoutError;
        }

        throw new Error("Nie udało się połączyć z serwerem OpenStreetMap.");
      }

      if (response.status === 429) {
        const retryAfter = response.headers.get("Retry-After");

        const error = new Error(
          retryAfter
            ? `Serwer ograniczył liczbę zapytań. Spróbuj ponownie za ${retryAfter} sekund.`
            : "Serwer ograniczył liczbę zapytań. Odczekaj co najmniej 30 sekund."
        );

        error.statusCode = 429;
        throw error;
      }

      if (response.status === 406) {
        const error = new Error(
          "Serwer odrzucił żądanie. Spróbuj ponownie później."
        );

        error.statusCode = 502;
        throw error;
      }

      if (response.status === 504) {
        const error = new Error(
          "Serwer jest przeciążony. Spróbuj ponownie później."
        );

        error.statusCode = 503;
        throw error;
      }

      if (!response.ok) {
        const error = new Error(
          `Serwer OpenStreetMap zwrócił HTTP ${response.status}.`
        );

        error.statusCode = 502;
        throw error;
      }

      const data = await response.json();

      if (!Array.isArray(data.elements)) {
        throw new Error("Serwer zwrócił nieprawidłowe dane.");
      }

      if (data.remark) {
        throw new Error(
          "Serwer nie ukończył wyszukiwania. Spróbuj później."
        );
      }

      setCache(cacheKey, data.elements, RESULTS_TTL);

      return data.elements;
    } finally {
      overpassBusy = false;
    }
  })();

  inFlightSearches.set(cacheKey, task);

  try {
    return await task;
  } finally {
    inFlightSearches.delete(cacheKey);
  }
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
  res.setHeader("Cache-Control", "no-store");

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

    if (!Object.prototype.hasOwnProperty.call(
      CATEGORY_FILTERS,
      category
    )) {
      return res.status(400).json({
        error: "Nieprawidłowa kategoria wyszukiwania."
      });
    }

    if (typeof emailOnly !== "boolean") {
      return res.status(400).json({
        error: "Nieprawidłowa wartość filtra e-mail."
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
      results,
      source: "OpenStreetMap",
      attribution: "© OpenStreetMap contributors"
    });

  } catch (error) {
    console.error("LeadFinder API error:", error);

    return res.status(error.statusCode || 502).json({
      error: error.message || "Nie udało się wykonać wyszukiwania."
    });
  }
}
