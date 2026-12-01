const state = {
  deployments: [],
  prevStatuses: {},
  stats: null,
  filter: "all",
  search: "",
  activeLogId: null,
  pendingDeleteId: null,
  lastLogs: "",
};

const FW_INFO = {
  flask: {
    name: "Flask (Python)",
    cls: "c-flask",
    svg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6A2 2 0 0 0 19 18l-5-9V3"/></svg>`,
  },
  django: {
    name: "Django (Python)",
    cls: "c-django",
    svg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 10h8M8 14h5"/></svg>`,
  },
  nodejs: {
    name: "Node.js",
    cls: "c-node",
    svg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2l8.5 5v10L12 22l-8.5-5V7L12 2z"/></svg>`,
  },
  laravel: {
    name: "Laravel (PHP)",
    cls: "c-laravel",
    svg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>`,
  },
  static: {
    name: "Site statique",
    cls: "c-static",
    svg: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
  },
};

const SIZE_HUMAN = {
  small: "Léger (1 CPU · 1 Go)",
  medium: "Standard (2 CPU · 2 Go)",
  large: "Puissant (4 CPU · 4 Go)",
};

const el = (id) => document.getElementById(id);

function esc(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(msg, kind = "ok") {
  const node = document.createElement("div");
  node.className = `toast ${kind === "err" ? "err" : "ok"}`;
  node.textContent = msg;
  el("toast-box").appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

function formatDuration(sec) {
  if (sec == null) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function elapsedFor(dep) {
  if (dep.duration_seconds != null && ["en ligne", "échec"].includes(dep.status)) {
    return formatDuration(dep.duration_seconds);
  }
  if (!dep.created_at) return "0s";
  const sec = Math.max(0, Math.floor((Date.now() - Date.parse(dep.created_at)) / 1000));
  return formatDuration(sec);
}

/* THEME */
function applyTheme(dark) {
  document.body.classList.toggle("dark", dark);
  el("icon-moon").hidden = dark;
  el("icon-sun").hidden = !dark;
  localStorage.setItem("mycloud-theme", dark ? "dark" : "light");
}
el("theme-btn").addEventListener("click", () => applyTheme(!document.body.classList.contains("dark")));
applyTheme(localStorage.getItem("mycloud-theme") === "dark");

/* NAV TABS */
document.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    el(`view-${btn.dataset.view}`).classList.add("active");
  });
});

/* FILTER & SEARCH */
el("search-input").addEventListener("input", (e) => {
  state.search = e.target.value.trim().toLowerCase();
  renderApps();
});

document.querySelectorAll("#filter-tabs .f-tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll("#filter-tabs .f-tab").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    state.filter = btn.dataset.filter;
    renderApps();
  });
});

/* LIVE URL VALIDATION */
el("github_url").addEventListener("input", (e) => {
  const val = e.target.value.trim();
  const badge = el("url-badge");
  if (!val) {
    badge.textContent = "";
    return;
  }
  if (/^https:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(\.git)?$/.test(val)) {
    badge.textContent = "OK";
    badge.style.color = "var(--ok)";
  } else {
    badge.textContent = "Lien GitHub requis";
    badge.style.color = "var(--err)";
  }
});

function statusBadgeHtml(status) {
  if (status === "en ligne") return `<span class="badge-status bs-ok">● En ligne</span>`;
  if (status === "échec") return `<span class="badge-status bs-err">✕ Erreur</span>`;
  const label = status === "suppression" ? "Suppression..." : "Déploiement...";
  return `<span class="badge-status bs-warn"><span class="spinner"></span>${label}</span>`;
}

function progressPercent(dep) {
  if (dep.status === "en attente") return { pct: 18, msg: "Préparation de l'espace de travail..." };
  if (dep.status === "suppression") return { pct: 65, msg: "Suppression de la machine sur Proxmox..." };
  const sec = Math.max(0, Math.floor((Date.now() - Date.parse(dep.created_at || "")) / 1000));
  const pct = Math.min(92, 25 + Math.round(sec * 0.9));
  const msg = sec < 15
    ? "Création de l'infrastructure sur Proxmox..."
    : "Installation de l'environnement et démarrage de l'application...";
  return { pct, msg };
}

function renderApps() {
  const list = el("apps-list");
  const filtered = state.deployments.filter((d) => {
    if (state.filter === "building" && !["en attente", "en cours", "suppression"].includes(d.status)) return false;
    if (["en ligne", "échec"].includes(state.filter) && d.status !== state.filter) return false;
    if (state.search) {
      const hay = `${d.app_name} ${d.framework} ${d.ip_address} ${d.github_url}`.toLowerCase();
      if (!hay.includes(state.search)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    list.innerHTML = state.deployments.length
      ? `<div class="empty-card">Aucune application ne correspond à votre recherche.</div>`
      : `<div class="empty-card"><strong>Aucune application pour le moment</strong><br>Remplissez le formulaire à gauche pour mettre votre premier projet en ligne.</div>`;
    return;
  }

  list.innerHTML = filtered.map((d) => {
    const fw = FW_INFO[d.framework] || FW_INFO.static;
    const machineLabel = d.machine_type === "vm" ? "Machine Virtuelle" : "Conteneur LXC";
    const isOnline = d.status === "en ligne";
    const isBuilding = ["en attente", "en cours", "suppression"].includes(d.status);
    const prog = isBuilding ? progressPercent(d) : null;

    return `
      <article class="app-card">
        <div class="app-top">
          <div class="app-id-group">
            <div class="app-icon-lg ${fw.cls}">${fw.svg}</div>
            <div>
              <h3 class="app-title">${esc(d.app_name)}</h3>
              <div class="app-sub">${esc(fw.name)} · ${esc(machineLabel)} · ${esc(SIZE_HUMAN[d.size] || d.size)}</div>
            </div>
          </div>
          ${statusBadgeHtml(d.status)}
        </div>

        ${isBuilding ? `
          <div class="deploy-progress">
            <div class="prog-head">
              <span>${esc(prog.msg)}</span>
              <span data-timer="${esc(d.id)}">${elapsedFor(d)}</span>
            </div>
            <div class="prog-track"><div class="prog-fill" style="width:${prog.pct}%"></div></div>
          </div>
        ` : ""}

        ${isOnline ? `
          <div class="app-url-bar">
            <span class="app-url-text">${esc(d.url)}</span>
            <div style="display:flex;gap:0.45rem">
              <button class="btn-outline" type="button" onclick="copyUrl('${esc(d.url)}')">Copier l'adresse</button>
              <a class="btn-open" href="${esc(d.url)}" target="_blank" rel="noopener">Ouvrir le site ↗</a>
            </div>
          </div>
        ` : ""}

        ${d.error ? `<div class="alert-error" style="margin-top:0.85rem;margin-bottom:0">${esc(d.error)}</div>` : ""}

        <div class="app-bottom">
          <span class="app-meta-line">Branche <strong>${esc(d.branch)}</strong> · IP ${esc(d.ip_address)} · Durée <strong data-timer="${esc(d.id)}">${elapsedFor(d)}</strong></span>
          <div class="app-btns">
            <button class="btn-outline" type="button" onclick="openLogs('${esc(d.id)}')">Voir les détails</button>
            <button class="btn-del" type="button" onclick="askDelete('${esc(d.id)}', '${esc(d.app_name)}')">Supprimer</button>
          </div>
        </div>
      </article>
    `;
  }).join("");
}

function renderStats(s) {
  if (!s) return;
  el("st-online").textContent = s.online;
  el("st-building").textContent = s.building;
  el("st-ips").textContent = Math.max(0, s.ip_total - s.ip_used);
  el("nav-node").textContent = `Proxmox (${s.proxmox_node}) actif`;

  el("inf-node").textContent = s.proxmox_node;
  el("inf-endpoint").textContent = s.proxmox_endpoint;
  el("inf-storage").textContent = s.disk_storage;
  el("inf-vmid").textContent = s.vm_template_id ?? 9000;
  el("inf-bridge").textContent = s.bridge || "vmbr0";
  el("inf-gateway").textContent = s.gateway;
  el("inf-ip-used").textContent = s.ip_used;
  el("inf-ip-total").textContent = s.ip_total;
  el("inf-avg").textContent = s.avg_duration ? formatDuration(s.avg_duration) : "—";

  el("ip-grid").innerHTML = s.ip_pool.map((slot) => `
    <div class="ip-card ${slot.assigned ? "used" : ""}">
      <div class="ip-addr">${esc(slot.ip)}</div>
      <div class="ip-owner">${slot.assigned ? `${esc(slot.assigned.app_name)} (${esc(slot.assigned.machine_type.toUpperCase())})` : "Disponible"}</div>
    </div>
  `).join("");
}

/* LOGS MODAL */
function renderModalSteps(dep, logsText) {
  const steps = [
    { key: "ip", label: "1. IP allouée", state: "done" },
    { key: "tf", label: "2. Serveur Proxmox", state: "idle" },
    { key: "fw", label: "3. Environnement", state: "idle" },
    { key: "app", label: "4. Mise en ligne", state: "idle" },
  ];

  if (dep.status === "en ligne") {
    steps.forEach((s) => (s.state = "done"));
  } else if (dep.status === "échec") {
    if (/\[deploy_app\]/.test(logsText)) {
      steps[1].state = steps[2].state = "done";
      steps[3].state = "fail";
    } else if (/\[install_framework\]/.test(logsText)) {
      steps[1].state = "done";
      steps[2].state = "fail";
    } else {
      steps[1].state = "fail";
    }
  } else {
    if (/\[deploy_app\]/.test(logsText)) {
      steps[1].state = steps[2].state = "done";
      steps[3].state = "active";
    } else if (/\[install_framework\]/.test(logsText)) {
      steps[1].state = "done";
      steps[2].state = "active";
    } else {
      steps[1].state = "active";
    }
  }

  el("m-steps").innerHTML = steps
    .map((s) => `<div class="m-step ${s.state}">${s.state === "done" ? "✓" : s.state === "fail" ? "✕" : "•"} ${s.label}</div>`)
    .join("");
}

window.openLogs = async (id) => {
  state.activeLogId = id;
  state.lastLogs = "";
  const dep = state.deployments.find((d) => d.id === id);
  if (dep) {
    el("m-app-name").textContent = dep.app_name;
    el("m-app-status").innerHTML = statusBadgeHtml(dep.status);
    renderModalSteps(dep, "");
  }
  el("m-logs-body").textContent = "Chargement du journal...";
  el("logs-modal").hidden = false;
  await refreshActiveLogs();
};

async function refreshActiveLogs() {
  if (!state.activeLogId || el("logs-modal").hidden) return;
  const dep = state.deployments.find((d) => d.id === state.activeLogId);
  if (dep) {
    el("m-app-status").innerHTML = statusBadgeHtml(dep.status);
  }
  try {
    const res = await fetch(`/api/deployments/${state.activeLogId}/logs`);
    if (!res.ok) return;
    const data = await res.json();
    const raw = data.logs || "";
    if (raw !== state.lastLogs) {
      state.lastLogs = raw;
      const box = el("m-logs-body");
      box.textContent = raw;
      box.scrollTop = box.scrollHeight;
    }
    if (dep) renderModalSteps(dep, raw);
  } catch (err) {
    console.error(err);
  }
}

el("m-close-logs").addEventListener("click", () => {
  el("logs-modal").hidden = true;
  state.activeLogId = null;
});
el("m-copy-logs").addEventListener("click", () => copyUrl(state.lastLogs, "Journal copié !"));

/* DELETE CONFIRMATION */
window.askDelete = (id, name) => {
  state.pendingDeleteId = id;
  el("del-msg").textContent = `L'application '${name}' et son serveur sur Proxmox seront définitivement supprimés.`;
  el("delete-modal").hidden = false;
};
el("del-cancel").addEventListener("click", () => {
  el("delete-modal").hidden = true;
  state.pendingDeleteId = null;
});
el("del-confirm").addEventListener("click", async () => {
  const id = state.pendingDeleteId;
  el("delete-modal").hidden = true;
  state.pendingDeleteId = null;
  if (!id) return;
  const res = await fetch(`/api/deployments/${id}`, { method: "DELETE" });
  if (res.ok) {
    toast("Suppression lancée...", "ok");
    refreshAll();
  }
});

window.copyUrl = async (txt, msg = "Adresse copiée !") => {
  try {
    await navigator.clipboard.writeText(txt);
    toast(msg, "ok");
  } catch {
    toast("Impossible de copier automatiquement", "err");
  }
};

/* DEPLOY SUBMIT */
const form = el("deploy-form");
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  el("form-error").hidden = true;
  const btn = el("submit-btn");
  btn.disabled = true;

  const payload = Object.fromEntries(new FormData(form).entries());
  try {
    const res = await fetch("/api/deploy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      el("form-error").textContent = data.error || "Impossible de lancer le déploiement.";
      el("form-error").hidden = false;
      return;
    }
    toast(`Déploiement de '${data.app_name}' lancé !`, "ok");
    form.reset();
    el("branch").value = "main";
    el("url-badge").textContent = "";
    await refreshAll();
  } finally {
    btn.disabled = false;
  }
});

/* POLLING & 1s TIMERS */
async function refreshAll() {
  try {
    const [depRes, statsRes] = await Promise.all([fetch("/api/deployments"), fetch("/api/stats")]);
    if (depRes.ok) {
      const items = await depRes.json();
      items.forEach((d) => {
        const prev = state.prevStatuses[d.id];
        if (prev && prev !== d.status) {
          if (d.status === "en ligne") toast(`'${d.app_name}' est maintenant en ligne !`, "ok");
          if (d.status === "échec") toast(`Échec du déploiement de '${d.app_name}'`, "err");
        }
        state.prevStatuses[d.id] = d.status;
      });
      state.deployments = items;
      renderApps();
    }
    if (statsRes.ok) {
      state.stats = await statsRes.json();
      renderStats(state.stats);
    }
  } catch (err) {
    console.error(err);
  }
}

setInterval(() => {
  state.deployments.forEach((d) => {
    if (["en attente", "en cours", "suppression"].includes(d.status)) {
      document.querySelectorAll(`[data-timer="${d.id}"]`).forEach((node) => {
        node.textContent = elapsedFor(d);
      });
    }
  });
}, 1000);

refreshAll();
setInterval(() => {
  refreshAll();
  refreshActiveLogs();
}, 3000);
