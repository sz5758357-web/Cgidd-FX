"use strict";

/* =========================================
   LEADFINDER PRO — MAIN APPLICATION
========================================= */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const STORAGE = {
  leads: "leadfinder_leads_v2",
  history: "leadfinder_history_v2",
  theme: "leadfinder_theme_v2"
};

const state = {
  results: [],
  leads: load(STORAGE.leads, []),
  history: load(STORAGE.history, []),
  loading: false
};

function load(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function save(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function toast(message) {
  let region = $(".toast-region");

  if (!region) {
    region = document.createElement("div");
    region.className = "toast-region";
    document.body.appendChild(region);
  }

  const item = document.createElement("div");
  item.className = "toast";
  item.textContent = message;
  region.appendChild(item);

  setTimeout(() => item.remove(), 3200);
}

/* =========================================
   THEME
========================================= */

function setTheme(theme) {
  document.documentElement.classList.toggle("light", theme === "light");
  localStorage.setItem(STORAGE.theme, theme);

  const button = $("#themeToggle");
  if (button) button.textContent = theme === "light" ? "☾" : "☀";
}

setTheme(localStorage.getItem(STORAGE.theme) || "dark");

$("#themeToggle")?.addEventListener("click", () => {
  const next = document.documentElement.classList.contains("light")
    ? "dark"
    : "light";

  setTheme(next);
});

/* =========================================
   NAVIGATION
========================================= */

function showPage(pageName) {
  $$(".page").forEach(page => {
    page.classList.toggle("active", page.id === `page-${pageName}`);
  });

  $$(".nav-link, .mobile-nav button").forEach(button => {
    button.classList.toggle("active", button.dataset.page === pageName);
  });

  const titles = {
    dashboard: "Wyszukiwarka",
    leads: "Twoi klienci",
    history: "Historia wyszukiwania"
  };

  const title = $("#currentPageTitle");
  if (title) title.textContent = titles[pageName] || "LeadFinder PRO";
}

$$("[data-page]").forEach(button => {
  button.addEventListener("click", () => {
    showPage(button.dataset.page);
  });
});

/* =========================================
   SEARCH
========================================= */

const searchForm = $("#searchForm");

searchForm?.addEventListener("submit", async event => {
  event.preventDefault();

  if (state.loading) return;

  const city = $("#city")?.value.trim();
  const region = $("#region")?.value || "";
  const category = $("#category")?.value || "all";
  const emailOnly = $("#emailOnly")?.checked || false;

  if (!city) {
    toast("Wpisz miasto lub miejscowość.");
    return;
  }

  await searchCompanies({
    city,
    region,
    category,
    emailOnly
  });
});

async function searchCompanies(filters) {
  state.loading = true;

  const button = $("#searchButton");
  const status = $("#searchStatus");

  if (button) {
    button.disabled = true;
    button.textContent = "Wyszukiwanie...";
  }

  if (status) {
    status.innerHTML = '<span class="status-dot loading"></span> Szukam firm...';
  }

  renderEmpty("Wyszukiwanie", "Trwa pobieranie dostępnych danych.");

  try {
    const response = await fetch("/api/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(filters)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Nie udało się pobrać danych.");
    }

    state.results = Array.isArray(data.results) ? data.results : [];

    state.history.unshift({
      city: filters.city,
      category: filters.category,
      count: state.results.length,
      date: new Date().toISOString()
    });

    state.history = state.history.slice(0, 50);

    save(STORAGE.history, state.history);

    renderResults();
    renderHistory();
    updateStats();

    if (status) {
      status.innerHTML =
        '<span class="status-dot"></span> Wyszukiwanie zakończone';
    }

    toast(`Znaleziono ${state.results.length} firm.`);
  } catch (error) {
    console.error(error);

    renderEmpty(
      "Wyszukiwanie nie powiodło się",
      error.message || "Sprawdź połączenie i spróbuj ponownie."
    );

    if (status) {
      status.textContent = "Wystąpił błąd wyszukiwania.";
    }

    toast("Błąd: " + error.message);
  } finally {
    state.loading = false;

    if (button) {
      button.disabled = false;
      button.innerHTML = 'Szukaj firm <b>→</b>';
    }
  }
}

/* =========================================
   RESULTS
========================================= */

function renderEmpty(title, description) {
  const container = $("#resultsList");
  if (!container) return;

  container.innerHTML = `
    <div class="empty-state">
      <div class="empty-visual">⌕</div>
      <b>${escapeHTML(title)}</b>
      <p>${escapeHTML(description)}</p>
    </div>
  `;
}

function renderResults() {
  const container = $("#resultsList");
  if (!container) return;

  const query = ($("#resultsSearch")?.value || "").toLowerCase();
  const sort = $("#resultsSort")?.value || "default";

  let results = state.results.filter(company => {
    const text = [
      company.name,
      company.address,
      company.email,
      company.category
    ].join(" ").toLowerCase();

    return text.includes(query);
  });

  if (sort === "name") {
    results.sort((a, b) => a.name.localeCompare(b.name));
  }

  if (sort === "email") {
    results.sort((a, b) => Number(Boolean(b.email)) - Number(Boolean(a.email)));
  }

  const count = $("#resultsCount");
  if (count) count.textContent = results.length;

  if (!results.length) {
    renderEmpty(
      "Brak wyników",
      "Zmień filtry lub wyszukaj inną miejscowość."
    );
    return;
  }

  container.innerHTML = results.map(company => {
    const saved = state.leads.some(item => item.id === company.id);

    return `
      <article class="lead-row">
        <div class="lead-main">
          <div class="lead-title">
            ${escapeHTML(company.name || "Nieznana firma")}
            <span class="tag">Firma</span>
            ${company.email ? '<span class="tag green">E-mail</span>' : ""}
          </div>

          <div class="lead-meta">
            📍 ${escapeHTML(company.address || "Brak adresu")}<br>
            ${company.category ? "🏷️ " + escapeHTML(company.category) + "<br>" : ""}
            ${
              company.email
                ? `✉️ <a href="mailto:${escapeHTML(company.email)}">${escapeHTML(company.email)}</a><br>`
                : "✉️ Brak publicznego e-maila<br>"
            }
            ${
              company.website
                ? `🌐 <a href="${safeURL(company.website)}" target="_blank" rel="noopener noreferrer">Strona internetowa</a>`
                : "🌐 Brak strony w danych OpenStreetMap"
            }
          </div>
        </div>

        <div class="lead-actions">
          <button class="mini-button" data-action="details" data-id="${escapeHTML(company.id)}">
            Szczegóły
          </button>

          <button class="mini-button" data-action="save" data-id="${escapeHTML(company.id)}">
            ${saved ? "Zapisano ✓" : "+ Zapisz"}
          </button>
        </div>
      </article>
    `;
  }).join("");
}

function safeURL(value) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return "#";
    return escapeHTML(url.href);
  } catch {
    return "#";
  }
}

$("#resultsSearch")?.addEventListener("input", renderResults);
$("#resultsSort")?.addEventListener("change", renderResults);

/* =========================================
   RESULT BUTTONS
========================================= */

$("#resultsList")?.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  if (!button) return;

  const company = state.results.find(
    item => item.id === button.dataset.id
  );

  if (!company) return;

  if (button.dataset.action === "save") {
    saveLead(company);
  }

  if (button.dataset.action === "details") {
    showDetails(company);
  }
});

/* =========================================
   CLIENT DATABASE
========================================= */

function saveLead(company) {
  const exists = state.leads.some(item => item.id === company.id);

  if (exists) {
    toast("Ta firma jest już w bazie.");
    return;
  }

  state.leads.unshift({
    ...company,
    savedAt: new Date().toISOString(),
    leadStatus: "Nowy"
  });

  save(STORAGE.leads, state.leads);

  renderResults();
  renderLeads();
  updateStats();

  toast("Firma została zapisana.");
}

function renderLeads() {
  const container = $("#leadsList");
  if (!container) return;

  const search = ($("#leadsSearch")?.value || "").toLowerCase();

  const leads = state.leads.filter(company =>
    [
      company.name,
      company.address,
      company.email
    ].join(" ").toLowerCase().includes(search)
  );

  if (!leads.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-visual">♙</div>
        <b>Twoja baza jest pusta</b>
        <p>Wyszukaj firmy i zapisuj interesujące Cię kontakty.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = leads.map(company => `
    <article class="lead-row">
      <div class="lead-main">
        <div class="lead-title">
          ${escapeHTML(company.name)}
          <span class="tag green">${escapeHTML(company.leadStatus || "Nowy")}</span>
        </div>

        <div class="lead-meta">
          📍 ${escapeHTML(company.address || "Brak adresu")}<br>
          ✉️ ${
            company.email
              ? `<a href="mailto:${escapeHTML(company.email)}">${escapeHTML(company.email)}</a>`
              : "Brak e-maila"
          }
        </div>
      </div>

      <div class="lead-actions">
        <select class="control compact-control" data-status="${escapeHTML(company.id)}">
          ${["Nowy", "Do kontaktu", "Skontaktowano", "Zainteresowany", "Zakończony"].map(status => `
            <option value="${status}" ${company.leadStatus === status ? "selected" : ""}>
              ${status}
            </option>
          `).join("")}
        </select>

        <button class="mini-button" data-delete="${escapeHTML(company.id)}">
          Usuń
        </button>
      </div>
    </article>
  `).join("");
}

$("#leadsSearch")?.addEventListener("input", renderLeads);

$("#leadsList")?.addEventListener("change", event => {
  const id = event.target.dataset.status;
  if (!id) return;

  const lead = state.leads.find(item => item.id === id);
  if (!lead) return;

  lead.leadStatus = event.target.value;

  save(STORAGE.leads, state.leads);
  renderLeads();
  updateStats();

  toast("Zmieniono status firmy.");
});

$("#leadsList")?.addEventListener("click", event => {
  const button = event.target.closest("[data-delete]");
  if (!button) return;

  const id = button.dataset.delete;

  state.leads = state.leads.filter(item => item.id !== id);

  save(STORAGE.leads, state.leads);

  renderLeads();
  renderResults();
  updateStats();

  toast("Usunięto firmę z bazy.");
});

/* =========================================
   DETAILS DIALOG
========================================= */

function showDetails(company) {
  const dialog = $("#leadDialog");
  const content = $("#leadDetails");

  if (!dialog || !content) {
    toast("Nie znaleziono okna szczegółów.");
    return;
  }

  content.innerHTML = `
    <div class="detail-grid">
      <div class="detail-item">
        <small>Nazwa firmy</small>
        <b>${escapeHTML(company.name || "Brak danych")}</b>
      </div>

      <div class="detail-item">
        <small>Kategoria</small>
        <b>${escapeHTML(company.category || "Brak danych")}</b>
      </div>

      <div class="detail-item">
        <small>Adres</small>
        <b>${escapeHTML(company.address || "Brak danych")}</b>
      </div>

      <div class="detail-item">
        <small>E-mail</small>
        <b>${escapeHTML(company.email || "Brak danych")}</b>
      </div>

      <div class="detail-item">
        <small>Telefon</small>
        <b>${escapeHTML(company.phone || "Brak danych")}</b>
      </div>

      <div class="detail-item">
        <small>Strona WWW</small>
        <b>${company.website ? `<a href="${safeURL(company.website)}" target="_blank" rel="noopener noreferrer">Otwórz stronę</a>` : "Brak w danych OSM"}</b>
      </div>
    </div>

    <div class="dialog-actions">
      ${
        company.email
          ? `<a class="button button-primary" href="mailto:${escapeHTML(company.email)}">Napisz e-mail</a>`
          : ""
      }

      <button class="button button-secondary" id="closeDetails">
        Zamknij
      </button>
    </div>
  `;

  dialog.showModal();

  $("#closeDetails")?.addEventListener("click", () => dialog.close());
}

$("#closeDialog")?.addEventListener("click", () => {
  $("#leadDialog")?.close();
});

/* =========================================
   HISTORY
========================================= */

function renderHistory() {
  const container = $("#historyList");
  if (!container) return;

  if (!state.history.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-visual">◷</div>
        <b>Brak historii</b>
        <p>Twoje wyszukiwania pojawią się tutaj.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = state.history.map(item => `
    <div class="history-row">
      <div>
        <b>${escapeHTML(item.city)}</b>
        <p>
          ${escapeHTML(item.category || "Wszystkie branże")}
          · ${item.count} wyników
          · ${new Date(item.date).toLocaleString("pl-PL")}
        </p>
      </div>

      <span class="tag">${item.count} firm</span>
    </div>
  `).join("");
}

/* =========================================
   STATISTICS
========================================= */

function updateStats() {
  const total = state.leads.length;
  const emails = state.leads.filter(item => item.email).length;
  const newLeads = state.leads.filter(item =>
    !item.leadStatus || item.leadStatus === "Nowy"
  ).length;

  if ($("#statTotal")) $("#statTotal").textContent = total;
  if ($("#statEmails")) $("#statEmails").textContent = emails;
  if ($("#statNew")) $("#statNew").textContent = newLeads;
  if ($("#statSearches")) $("#statSearches").textContent = state.history.length;

  if ($("#leadsCount")) $("#leadsCount").textContent = total;
}

/* =========================================
   CSV EXPORT
========================================= */

function exportCSV() {
  if (!state.leads.length) {
    toast("Nie masz jeszcze firm do eksportu.");
    return;
  }

  const columns = [
    "Nazwa",
    "Adres",
    "Kategoria",
    "Email",
    "Telefon",
    "Strona",
    "Status"
  ];

  const rows = state.leads.map(company => [
    company.name,
    company.address,
    company.category,
    company.email,
    company.phone,
    company.website,
    company.leadStatus || "Nowy"
  ]);

  const csv = [
    columns,
    ...rows
  ].map(row =>
    row.map(value =>
      `"${String(value || "").replace(/"/g, '""')}"`
    ).join(";")
  ).join("\n");

  const blob = new Blob(
    ["\uFEFF" + csv],
    { type: "text/csv;charset=utf-8;" }
  );

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "leadfinder-firmy.csv";
  link.click();

  URL.revokeObjectURL(url);

  toast("Pobrano plik CSV.");
}

$("#exportCSV")?.addEventListener("click", exportCSV);

/* =========================================
   CLEAR HISTORY
========================================= */

$("#clearHistory")?.addEventListener("click", () => {
  if (!confirm("Czy na pewno wyczyścić historię wyszukiwania?")) {
    return;
  }

  state.history = [];
  save(STORAGE.history, state.history);

  renderHistory();
  updateStats();

  toast("Historia została wyczyszczona.");
});

/* =========================================
   INIT
========================================= */

function init() {
  renderLeads();
  renderHistory();
  updateStats();
  renderEmpty(
    "Gotowy do wyszukiwania",
    "Wybierz miejscowość i branżę, a następnie kliknij przycisk wyszukiwania."
  );
}

init();
