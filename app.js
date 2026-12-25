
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


/* =====================================
   LEADFINDER PRO — GENERATOR AI DEMO
===================================== */

function addBusinessTools(lead) {
  const email = getEmail(lead);

  return `
    <div class="business-tools">
      <h3>Studio stron WWW</h3>
      <p>Przygotuj indywidualny projekt dla tej firmy.</p>

      <button class="btn-primary" id="generateDemo">
        ✦ Stwórz przykładową stronę
      </button>

      <button class="btn-secondary" id="generateInquiry">
        ✉ Przygotuj zapytanie e-mail
      </button>

      <p id="generatorStatus"></p>

      <div id="inquiryBox" style="display:none">
        <h3>Przykładowa wiadomość</h3>
        <textarea id="inquiryText" rows="9"></textarea>
        <button class="btn-secondary" id="copyInquiry">
          Kopiuj wiadomość
        </button>
        ${email ? `
          <a href="mailto:${escapeHTML(email)}"
             class="btn-primary"
             id="openEmail">
            Otwórz pocztę
          </a>
        ` : "<p>Firma nie ma adresu e-mail w danych.</p>"}
        <small>Przed wysłaniem sprawdź, czy masz odpowiednią podstawę prawną do kontaktu.</small>
      </div>
    </div>
  `;
}

function createInquiry(lead) {
  const name = lead.name || "Państwa firma";
  const category = lead.category || "Państwa branża";

  return `Dzień dobry,

Przygotowuję przykładowe projekty stron internetowych dla firm z branży ${category}.

Czy byliby Państwo zainteresowani zapoznaniem się z przykładową, nieoficjalną makietą strony dla ${name}?

Wiadomość ma charakter zapytania. Nie jest to oficjalna strona ani współpraca z Państwa firmą.

Pozdrawiam`;
}

function createDemoWebsite(lead) {
  const name = escapeHTML(lead.name || "Twoja firma");
  const category = escapeHTML(lead.category || "Usługi");
  const address = escapeHTML(lead.address || "Dane adresowe do uzupełnienia");
  const email = escapeHTML(getEmail(lead) || "Brak danych");
  const phone = escapeHTML(lead.phone || "Brak danych");

  const html = `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name} — projekt demonstracyjny</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f5f7fb;color:#172033;font-family:Arial,sans-serif}
.demo{background:#fff0c2;color:#684900;text-align:center;padding:12px;font-size:13px}
header{padding:25px 8%;display:flex;justify-content:space-between;align-items:center;background:white}
.logo{font-size:23px;font-weight:800}
.hero{padding:100px 8%;background:linear-gradient(120deg,#101d39,#294b78);color:white}
.hero h1{font-size:clamp(35px,6vw,65px);max-width:750px;margin:0 0 20px}
.hero p{font-size:19px;color:#dce7f8;max-width:600px;line-height:1.6}
.btn{display:inline-block;background:#75a7ff;color:#07152d;padding:15px 25px;border-radius:10px;text-decoration:none;font-weight:bold;margin-top:20px}
section{padding:65px 8%}
h2{font-size:32px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:20px}
.card{background:white;padding:25px;border-radius:16px;box-shadow:0 8px 30px #17203312}
footer{padding:35px 8%;background:#101d39;color:white;line-height:1.8}
@media(max-width:600px){header{padding:20px;flex-direction:column;gap:12px}.hero{padding:70px 7%}section{padding:45px 7%}}
</style>
</head>
<body>
<div class="demo">PROJEKT DEMONSTRACYJNY — nieoficjalna makieta, nie jest to strona firmy.</div>
<header>
<div class="logo">${name}</div>
<div>${category}</div>
</header>
<main>
<div class="hero">
<h1>Poznaj ofertę ${name}</h1>
<p>Profesjonalne rozwiązania i indywidualne podejście do klienta.</p>
<a class="btn" href="#kontakt">Dane kontaktowe</a>
</div>
<section>
<h2>O firmie</h2>
<p>W tym miejscu można umieścić zatwierdzony przez właściciela opis działalności, doświadczenia i usług firmy.</p>
</section>
<section>
<h2>Oferta</h2>
<div class="cards">
<div class="card"><h3>Usługi</h3><p>Miejsce na opis usług oferowanych przez firmę.</p></div>
<div class="card"><h3>Indywidualne podejście</h3><p>Miejsce na informacje potwierdzone przez właściciela.</p></div>
<div class="card"><h3>Kontakt</h3><p>Skontaktuj się z firmą, aby uzyskać więcej informacji.</p></div>
</div>
</section>
</main>
<footer id="kontakt">
<h2>Kontakt</h2>
<p>${name}</p>
<p>${address}</p>
<p>E-mail: ${email}</p>
<p>Telefon: ${phone}</p>
<p>Projekt demonstracyjny — dane wymagają potwierdzenia przez właściciela firmy.</p>
</footer>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const tab = window.open(url, "_blank");

  if (!tab) {
    alert("Przeglądarka zablokowała nowe okno. Zezwól na wyskakujące okna i spróbuj ponownie.");
  }

  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* PODŁĄCZENIE DO SZCZEGÓŁÓW FIRMY */

const originalShowDetails = showDetails;

showDetails = function(id, source) {
  originalShowDetails(id, source);

  const lead = source.find(item => String(item.id) === String(id));
  if (!lead) return;

  const details = $("#leadDetails");
  details.insertAdjacentHTML("beforeend", addBusinessTools(lead));

  $("#generateDemo")?.addEventListener("click", () => {
    createDemoWebsite(lead);
  });

  $("#generateInquiry")?.addEventListener("click", () => {
    $("#inquiryText").value = createInquiry(lead);
    $("#inquiryBox").style.display = "block";
    $("#generatorStatus").textContent = "Wiadomość przygotowana. Sprawdź ją przed użyciem.";
  });

  $("#copyInquiry")?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("#inquiryText").value);
      $("#generatorStatus").textContent = "Skopiowano wiadomość.";
    } catch {
      $("#inquiryText").select();
      document.execCommand("copy");
      $("#generatorStatus").textContent = "Skopiowano wiadomość.";
    }
  });
};
