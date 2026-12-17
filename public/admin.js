const app = document.querySelector("#admin-app");
const loading = document.querySelector("#admin-loading");
const nav = document.querySelector("#admin-nav");
const content = document.querySelector("#admin-content");
const pageTitle = document.querySelector("#page-title");
const icons = ["⌂", "▣", "◇", "♙", "✧", "⚑", "★", "◈", "▤", "⚙"];
const descriptions = {
  "Bot Applications": "New bot submissions will appear here when an application service is connected.",
  "Manage Bots": "Bot listings and their moderation tools will appear here when marketplace data is connected.",
  Users: "Community account records will appear here when user data is connected.",
  Developers: "Developer profiles will appear here when marketplace data is connected.",
  Reports: "Submitted reports will appear here when a reporting service is connected.",
  "Featured Listings": "Featured bot placements will appear here when listing data is connected.",
  "Premium Management": "Premium plans and subscription records will appear here when billing is connected.",
  Announcements: "Published and draft announcements will appear here when an announcement service is connected.",
  "Website Settings": "Site configuration controls will appear here when a settings store is connected.",
};

function renderSection(section, owner) {
  pageTitle.textContent = section;
  nav.querySelectorAll("button").forEach((button) => {
    if (button.dataset.section === section) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (section === "Overview") {
    content.innerHTML = `
      <p class="overview-welcome">Welcome back, <strong>Owner</strong>. Your private control room is ready.</p>
      <section class="overview-panel">
        <div class="overview-copy"><span class="panel-kicker">OWNER CONSOLE · SECURE SESSION</span><h2>Welcome to your control room.</h2><p>Your owner session is authenticated. BotCentral is a fresh project without a connected marketplace database or service layer, so live marketplace records are not available yet.</p></div>
        <div class="panel-emblem" aria-hidden="true">B</div>
      </section>
      <div class="overview-meta">
        <div class="meta-card"><div class="meta-label">Session</div><div class="meta-value">Authenticated</div><div class="meta-note">Owner-only access is active for this browser.</div></div>
        <div class="meta-card"><div class="meta-label">Marketplace data</div><div class="meta-value">Not connected</div><div class="meta-note">No existing marketplace API or database was present in the repository.</div></div>
        <div class="meta-card"><div class="meta-label">Dashboard sections</div><div class="meta-value">${owner.sections.length} areas</div><div class="meta-note">Private navigation is available for each admin area.</div></div>
      </div>`;
    return;
  }
  const description = descriptions[section];
  content.innerHTML = `
    <p class="section-heading">ADMINISTRATION / ${section.toUpperCase()}</p>
    <section class="empty-panel">
      <div class="empty-icon" aria-hidden="true">${icons[owner.sections.indexOf(section)] || "◇"}</div>
      <h2>${section} will appear here</h2>
      <p>${description}</p>
    </section>`;
}

async function initialize() {
  try {
    const response = await fetch("/api/owner/dashboard", { cache: "no-store" });
    if (response.status === 401) {
      window.location.replace("/");
      return;
    }
    if (!response.ok) throw new Error("Unable to load the owner dashboard.");
    const owner = await response.json();
    for (const [index, section] of owner.sections.entries()) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.section = section;
      button.innerHTML = `<span class="nav-icon" aria-hidden="true">${icons[index]}</span><span>${section}</span>`;
      button.addEventListener("click", () => renderSection(section, owner));
      nav.append(button);
    }
    document.querySelector("#logout").addEventListener("click", async () => {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (response.ok) window.location.assign("/");
    });
    renderSection("Overview", owner);
    app.hidden = false;
    loading.hidden = true;
  } catch {
    loading.textContent = "The dashboard could not be loaded. Please refresh to try again.";
  }
}

initialize();
