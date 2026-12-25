
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const STORAGE = {
  leads: "leadfinder_v3_leads",
  history: "leadfinder_v3_history",
  theme: "leadfinder_v3_theme"
};

let results = [];
let currentPage = "dashboard";

let leads = load(STORAGE.leads, []);
let history = load(STORAGE.history, []);

function load(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function saveStorage() {
  localStorage.setItem(STORAGE.leads, JSON.stringify(leads));
  localStorage.setItem(STORAGE.history, JSON.stringify(history));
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

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function getEmail(lead) {
  return lead.email || lead.contact?.email || "";
}

function getWebsite(lead) {
  return lead.website || lead.url || "";
}

function getSaved(id) {
  return leads.some(lead => String(lead.id) === String(id));
}

function formatDate(value) {
  if (!value) return "Brak daty";
  return new Date(value).toLocaleString("pl-PL");
}

/* NAWIGACJA */

function navigate(page) {
  currentPage = page;

  $$(".page").forEach(element => {
    element.classList.toggle("active", element.id === `page-${page}`);
  });

  $$("[data-page]").forEach(button => {
    button.classList.toggle("active", button.dataset.page === page);
  });

  const titles = {
    dashboard: "Dashboard",
    leads: "Baza firm",
    history: "Historia wyszukiwań"
  };

  const title = $("#currentPageTitle");
  if (title) title.textContent = titles[page] || "LeadFinder";

  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$("[data-page]").forEach(button => {
  button.addEventListener("click", () => {
    navigate(button.dataset.page);
  });
});

/* MOTYW */

function setTheme(theme) {
  document.documentElement.classList.toggle("light", theme === "light");
  localStorage.setItem(STORAGE.theme, theme);

  const button = $("#themeToggle");
  if (button) {
    button.textContent = theme === "light" ? "☀️" : "🌙";
  }
}

setTheme(localStorage.getItem(STORAGE.theme) || "dark");

$("#themeToggle")?.addEventListener("click", () => {
  const isLight = document.documentElement.classList.contains("light");
  setTheme(isLight ? "dark" : "light");
});

/* STATYSTYKI */

function updateStats() {
  const emailCount = leads.filter(lead => getEmail(lead)).length;
  const newCount = leads.filter(lead => (lead.status || "new") === "new").length;

  if ($("#statTotal")) $("#statTotal").textContent = leads.length;
  if ($("#statEmails")) $("#statEmails").textContent = emailCount;
  if ($("#statNew")) $("#statNew").textContent = newCount;
  if ($("#statSearches")) $("#statSearches").textContent = history.length;

  if ($("#pipelineTotal")) $("#pipelineTotal").textContent = leads.length;
  if ($("#pipelineNew")) $("#pipelineNew").textContent = leads.filter(x => x.status === "new").length;
  if ($("#pipelineContact")) $("#pipelineContact").textContent = leads.filter(x => x.status === "contacted").length;
  if ($("#pipelineInterested")) $("#pipelineInterested").textContent = leads.filter(x => x.status === "interested").length;

  if ($("#leadsCount")) $("#leadsCount").textContent = leads.length;
}

/* WYSZUKIWANIE */

$("#searchForm")?.addEventListener("submit", async event => {
  event.preventDefault();

  const city = $("#city")?.value.trim();
  const region = $("#region")?.value || "";
  const category = $("#category")?.value || "";
  const emailOnly = $("#emailOnly")?.checked || false;

  if (!city) {
    setStatus("Wpisz miasto lub miejscowość.", true);
    return;
  }

  const button = $("#searchButton");
  const originalText = button?.textContent || "Szukaj";

  if (button) {
    button.disabled = true;
    button.textContent = "Wyszukiwanie...";
  }

  setStatus("Szukam firm. To może chwilę potrwać...");

  try {
    const response = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ city, region, category, emailOnly })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Nie udało się wykonać wyszukiwania.");
    }

    results = Array.isArray(data.results) ? data.results : [];

    history.unshift({
      id: crypto.randomUUID(),
      city,
      region,
      category,
      emailOnly,
      count: results.length,
      date: new Date().toISOString()
    });

    history = history.slice(0, 50);
    saveStorage();

    renderResults();
    renderHistory();
    updateStats();

    setStatus(`Znaleziono ${results.length} firm.`);
    navigate("dashboard");
  } catch (error) {
    setStatus(error.message || "Wystąpił błąd wyszukiwania.", true);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
  }
});

function setStatus(message, error = false) {
  const element = $("#searchStatus");
  if (!element) return;

  element.textContent = message;
  element.classList.toggle("error", error);
}

/* WYNIKI */

function renderResults() {
  const container = $("#resultsList");
  if (!container) return;

  const query = ($("#resultsSearch")?.value || "").toLowerCase();
  const sort = $("#resultsSort")?.value || "default";

  let filtered = results.filter(lead => {
    const text = [
      lead.name,
      lead.address,
      lead.city,
      lead.email,
      lead.category
    ].join(" ").toLowerCase();

    return text.includes(query);
  });

  if (sort === "email") {
    filtered.sort((a, b) => Number(!!getEmail(b)) - Number(!!getEmail(a)));
  } else if (sort === "name") {
    filtered.sort((a, b) => (a.name || "").localeCompare(b.name || "", "pl"));
  }

  if ($("#resultsCount")) {
    $("#resultsCount").textContent = filtered.length;
  }

  if (!filtered.length) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>Brak wyników</h3>
        <p>Spróbuj zmienić miasto, branżę lub filtr.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(lead => {
    const email = getEmail(lead);
    const saved = getSaved(lead.id);

    return `
      <article class="result-card">
        <div class="result-info">
          <h3>${escapeHTML(lead.name || "Firma bez nazwy")}</h3>
          <p>${escapeHTML(lead.category || "Nieznana branża")}</p>
          <p>${escapeHTML(lead.address || lead.city || "Brak adresu")}</p>
          <p>
            ${email
              ? `<a href="mailto:${escapeHTML(email)}">${escapeHTML(email)}</a>`
              : "Brak e-maila w danych"}
          </p>
          <small>Brak strony WWW w danych OpenStreetMap nie oznacza, że firma na pewno jej nie posiada.</small>
        </div>

        <div class="result-actions">
          <button class="btn-secondary" data-details="${escapeHTML(lead.id)}">
            Szczegóły
          </button>
          <button class="btn-primary" data-save="${escapeHTML(lead.id)}" ${saved ? "disabled" : ""}>
            ${saved ? "Zapisano" : "Zapisz firmę"}
          </button>
        </div>
      </article>
    `;
  }).join("");

  $$("[data-save]", container).forEach(button => {
    button.addEventListener("click", () => {
      saveLead(button.dataset.save);
    });
  });

  $$("[data-details]", container).forEach(button => {
    button.addEventListener("click", () => {
      showDetails(button.dataset.details, results);
    });
  });
}

$("#resultsSearch")?.addEventListener("input", renderResults);
$("#resultsSort")?.addEventListener("change", renderResults);

/* ZAPISYWANIE FIRM */

function saveLead(id) {
  const lead = results.find(item => String(item.id) === String(id));
  if (!lead || getSaved(id)) return;

  leads.unshift({
    ...lead,
    status: "new",
    savedAt: new Date().toISOString()
  });

  saveStorage();
  renderResults();
  renderLeads();
  updateStats();
}

/* BAZA FIRM */

function renderLeads() {
  const container = $("#leadsList");
  if (!container) return;

  const query = ($("#leadsSearch")?.value || "").toLowerCase();

  const filtered = leads.filter(lead => {
    const text = [
      lead.name,
      lead.address,
      lead.email,
      lead.category
    ].join(" ").toLowerCase();

    return text.includes(query);
  });

  if (!filtered.length) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>Brak zapisanych firm</h3>
        <p>Wyszukaj firmy i zapisz te, które Cię interesują.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(lead => `
    <article class="lead-card">
      <div>
        <h3>${escapeHTML(lead.name || "Firma bez nazwy")}</h3>
        <p>${escapeHTML(lead.address || "Brak adresu")}</p>
        <p>${escapeHTML(getEmail(lead) || "Brak e-maila")}</p>
      </div>

      <div class="lead-controls">
        <select data-status="${escapeHTML(lead.id)}">
          <option value="new" ${lead.status === "new" ? "selected" : ""}>Nowa</option>
          <option value="contacted" ${lead.status === "contacted" ? "selected" : ""}>Skontaktowano</option>
          <option value="interested" ${lead.status === "interested" ? "selected" : ""}>Zainteresowana</option>
        </select>

        <button class="btn-secondary" data-lead-details="${escapeHTML(lead.id)}">
          Szczegóły
        </button>

        <button class="btn-danger" data-delete="${escapeHTML(lead.id)}">
          Usuń
        </button>
      </div>
    </article>
  `).join("");

  $$("[data-status]", container).forEach(select => {
    select.addEventListener("change", () => {
      const lead = leads.find(item => String(item.id) === select.dataset.status);
      if (!lead) return;

      lead.status = select.value;
      saveStorage();
      updateStats();
    });
  });

  $$("[data-delete]", container).forEach(button => {
    button.addEventListener("click", () => {
      if (!confirm("Usunąć tę firmę z zapisanych?")) return;

      leads = leads.filter(item => String(item.id) !== button.dataset.delete);
      saveStorage();
      renderLeads();
      renderResults();
      updateStats();
    });
  });

  $$("[data-lead-details]", container).forEach(button => {
    button.addEventListener("click", () => {
      showDetails(button.dataset.leadDetails, leads);
    });
  });
}

$("#leadsSearch")?.addEventListener("input", renderLeads);

/* SZCZEGÓŁY FIRMY */

function showDetails(id, source) {
  const lead = source.find(item => String(item.id) === String(id));
  if (!lead) return;

  const email = getEmail(lead);
  const website = getWebsite(lead);

  const details = $("#leadDetails");
  if (!details) return;

  details.innerHTML = `
    <h2>${escapeHTML(lead.name || "Firma bez nazwy")}</h2>
    <p><strong>Branża:</strong> ${escapeHTML(lead.category || "Brak danych")}</p>
    <p><strong>Adres:</strong> ${escapeHTML(lead.address || "Brak danych")}</p>
    <p><strong>E-mail:</strong> ${
      email
        ? `<a href="mailto:${escapeHTML(email)}">${escapeHTML(email)}</a>`
        : "Brak danych"
    }</p>
    <p><strong>Telefon:</strong> ${escapeHTML(lead.phone || "Brak danych")}</p>
    <p><strong>Strona WWW:</strong> ${
      website
        ? `<a href="${escapeHTML(website)}" target="_blank" rel="noopener noreferrer">${escapeHTML(website)}</a>`
        : "Brak strony w danych OpenStreetMap"
    }</p>
    <p><strong>Źródło:</strong> OpenStreetMap</p>
  `;

  const dialog = $("#leadDialog");
  if (dialog?.showModal) dialog.showModal();
}

$("#closeDialog")?.addEventListener("click", () => {
  $("#leadDialog")?.close();
});

$("#leadDialog")?.addEventListener("click", event => {
  if (event.target === $("#leadDialog")) {
    $("#leadDialog").close();
  }
});

/* HISTORIA */

function renderHistory() {
  const container = $("#historyList");
  if (!container) return;

  if (!history.length) {
    container.innerHTML = `
      <div class="empty-state">
        <h3>Brak historii</h3>
        <p>Twoje wyszukiwania pojawią się tutaj.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = history.map(item => `
    <article class="history-card">
      <div>
        <h3>${escapeHTML(item.city)}</h3>
        <p>${escapeHTML(item.region || "Województwo niepodane")} · ${escapeHTML(item.category || "Wszystkie branże")}</p>
        <small>${escapeHTML(formatDate(item.date))}</small>
      </div>
      <span>${Number(item.count) || 0} firm</span>
      <button class="btn-secondary" data-repeat="${escapeHTML(item.id)}">
        Powtórz
      </button>
    </article>
  `).join("");

  $$("[data-repeat]", container).forEach(button => {
    button.addEventListener("click", () => {
      const item = history.find(x => x.id === button.dataset.repeat);
      if (!item) return;

      if ($("#city")) $("#city").value = item.city;
      if ($("#region")) $("#region").value = item.region || "";
      if ($("#category")) $("#category").value = item.category || "";
      if ($("#emailOnly")) $("#emailOnly").checked = !!item.emailOnly;

      navigate("dashboard");
      $("#searchForm")?.requestSubmit();
    });
  });
}

$("#clearHistory")?.addEventListener("click", () => {
  if (!history.length) return;
  if (!confirm("Wyczyścić całą historię wyszukiwań?")) return;

  history = [];
  saveStorage();
  renderHistory();
  updateStats();
});

/* EKSPORT CSV */

function exportCSV() {
  if (!leads.length) {
    alert("Nie masz jeszcze zapisanych firm.");
    return;
  }

  const headers = [
    "Nazwa",
    "Branża",
    "Adres",
    "E-mail",
    "Telefon",
    "Strona WWW",
    "Status",
    "Data zapisania"
  ];

  const rows = leads.map(lead => [
    lead.name || "",
    lead.category || "",
    lead.address || "",
    getEmail(lead),
    lead.phone || "",
    getWebsite(lead),
    lead.status || "new",
    lead.savedAt || ""
  ]);

  const csv = [headers, ...rows]
    .map(row => row.map(value =>
      `"${String(value).replace(/"/g, '""')}"`
    ).join(";"))
    .join("\r\n");

  const blob = new Blob(["\uFEFF" + csv], {
    type: "text/csv;charset=utf-8;"
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = "leadfinder-firmy.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();

  URL.revokeObjectURL(url);
}

$$('[id="exportCSV"]').forEach(button => {
  button.addEventListener("click", exportCSV);
});

/* START */

renderResults();
renderLeads();
renderHistory();
updateStats();

navigate("dashboard");
