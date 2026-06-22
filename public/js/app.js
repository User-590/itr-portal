const initialViewParam = new URLSearchParams(window.location.search).get("view");
const initialPathView = window.location.pathname === "/user-management" || window.location.pathname === "/users" ? "users" : window.location.pathname === "/ncr" || window.location.pathname === "/quality-close-out" ? "ncr" : "";
const explicitViewRequested = Boolean(initialViewParam || initialPathView);

const state = {
  token: localStorage.getItem("itrToken"),
  user: JSON.parse(localStorage.getItem("itrUser") || "null"),
  permissions: JSON.parse(localStorage.getItem("itrPermissions") || "[]"),
  view: initialViewParam || initialPathView || "dashboard",
  data: {},
  selectedRecord: null,
  selectedTemplate: null,
  selectedProjectCategory: "MCC",
  selectedCategory: "MCC",
  selectedTemplateCategory: "MCC",
  recordStatusFilter: "All",
  showCreateRecord: false,
  showCreateTemplate: false,
  createProjectId: "",
  createTemplateId: "",
  editingProjectId: "",
  selectedItp: null,
  compileJobNo: "",
  compileStatusFilter: "Done",
  userSearch: "",
  userRoleFilter: "All",
  userStatusFilter: "All",
  ncrJobFilter: "All",
  ncrTypeFilter: "All",
  ncrStatusFilter: "All",
  ncrPriorityFilter: "All",
  ncrCategoryFilter: "All",
  ncrAssigneeFilter: "All",
  ncrActiveTab: "NCR",
  showCreateNcr: false,
  editingNcrId: "",
  editingUserId: "",
  showCreateUser: false,
  sessionChecked: false,
  explicitViewRequested,
  message: ""
};

const app = document.querySelector("#app");
const categories = ["MCC", "SWR Fabrication", "Electrical Equipment Installation", "Kiosk Substation"];
const userRoles = ["Admin", "Management", "Project Controller", "Supervisor", "Tester", "Doc Control", "Client"];
const statuses = ["All", "Draft", "Ongoing", "Done", "Supervisor Approved", "Project Controller Approved", "Client Review", "Client Signed", "Rejected / Revision Required", "Final PDF Generated"];
const compileStatuses = ["Draft", "Ongoing", "Done", "Supervisor Approved", "Project Controller Approved", "All"];
const rolePermissions = {
  Admin: {
    pages: ["dashboard", "projects", "templates", "records", "ncr", "signatures", "users"],
    permissions: ["users:manage", "project:write", "templates:write", "templates:delete", "itr:write", "itr:pc-review", "itr:review", "itr:approve", "itr:delete", "itp:write", "itp:approve", "itp:issue", "pdf:export", "package:compile", "package:client-review", "package:client-sign", "ncr:write", "ncr:review", "ncr:close", "ncr:delete", "signatures:write", "signatures:approve", "view"],
    jobRestriction: "No"
  },
  Management: {
    pages: ["dashboard", "projects", "templates", "records", "ncr", "signatures", "users"],
    permissions: ["pdf:export", "ncr:review", "view"],
    jobRestriction: "No"
  },
  "Project Controller": {
    pages: ["dashboard", "templates", "records", "ncr"],
    permissions: ["templates:write", "itr:review", "itr:approve", "itp:write", "itp:approve", "pdf:export", "package:compile", "package:client-review", "ncr:write", "ncr:review", "ncr:close", "view"],
    jobRestriction: "No"
  },
  Supervisor: {
    pages: ["projects", "records", "ncr"],
    permissions: ["project:write", "itr:write", "itr:pc-review", "itp:write", "pdf:export", "package:compile", "package:client-review", "ncr:write", "view"],
    jobRestriction: "Optional"
  },
  Tester: {
    pages: ["records", "ncr"],
    permissions: ["itr:write", "ncr:write", "view"],
    jobRestriction: "Optional"
  },
  "Doc Control": {
    pages: ["projects", "templates", "records", "ncr"],
    permissions: ["itp:issue", "pdf:export", "package:compile", "package:client-review", "view"],
    jobRestriction: "Optional"
  },
  Client: {
    pages: ["records", "ncr"],
    permissions: ["pdf:export", "package:client-sign", "ncr:write", "view"],
    mode: "review-sign-only",
    jobRestriction: "Required"
  }
};
const roleCapabilityMatrix = [
  { label: "Dashboard", pages: ["dashboard"] },
  { label: "Projects", pages: ["projects"] },
  { label: "Templates", pages: ["templates"] },
  { label: "ITR Records", pages: ["records"] },
  { label: "Quality Close-Out", pages: ["ncr"] },
  { label: "Signature Register", pages: ["signatures"] },
  { label: "User Management", pages: ["users"] },
  { label: "Create / Edit Project", permissions: ["project:write"] },
  { label: "Create / Edit Template", permissions: ["templates:write"] },
  { label: "Delete Template", permissions: ["templates:delete"] },
  { label: "Create / Edit ITR Record", permissions: ["itr:write"] },
  { label: "Supervisor Sign-Off", permissions: ["itr:pc-review"] },
  { label: "Project Controller Review / Approve ITR", permissions: ["itr:review", "itr:approve"] },
  { label: "Delete ITR Record", permissions: ["itr:delete"] },
  { label: "Export PDF", permissions: ["pdf:export"] },
  { label: "Compile ITR Package", permissions: ["package:compile"] },
  { label: "Generate / Edit ITP", permissions: ["itp:write"] },
  { label: "Approve ITP", permissions: ["itp:approve"] },
  { label: "Generate Client Review Package", permissions: ["package:client-review"] },
  { label: "Client Review / Final Sign-Off", permissions: ["package:client-sign"], clientNote: "Review / sign only" },
  { label: "Create / Update NCR / Punch List", permissions: ["ncr:write"] },
  { label: "Review / Close NCR / Punch List", permissions: ["ncr:review", "ncr:close"] },
  { label: "Manage Signatures", permissions: ["signatures:write", "signatures:approve"] },
  { label: "Manage Users", permissions: ["users:manage"] },
  { label: "Assigned Job Restriction", jobRestriction: true }
];
const roleMatrixColumnTemplate = `minmax(240px, 2fr) repeat(${userRoles.length}, minmax(132px, 1fr))`;
const viewLabels = {
  dashboard: "Dashboard",
  projects: "Projects",
  templates: "Templates",
  records: "ITR Records",
  ncr: "Quality Close-Out",
  signatures: "Signature Register",
  users: "User Management"
};

const projectHeaderFieldKeys = new Set([
  "projectName",
  "customer",
  "orderRefNo",
  "plummersJobNo",
  "plummersDocNo",
  "customerDocNo",
  "equipmentDescription",
  "switchboardNumber"
]);

function can(permission) {
  return state.permissions.includes(permission);
}

function currentRolePermissionConfig() {
  return state.data.rolePermissions || rolePermissions;
}

function canPage(view) {
  if (state.user) return can(`page:${view}`);
  return Boolean(currentRolePermissionConfig()[state.user?.role]?.pages?.includes(view));
}

function firstAllowedView() {
  return ["dashboard", "projects", "templates", "records", "ncr", "signatures", "users"].find(canPage) || "records";
}

function accessDeniedPage(view = state.view) {
  return html`
    <section class="panel">
      <h1>${escape(viewLabels[view] || "Portal Page")}</h1>
      <p class="error">Access Denied — You do not have permission to view this page.</p>
      <p class="muted">Current login: ${escape(state.user?.email || "Unknown")} · ${escape(state.user?.role || "No role loaded")}</p>
    </section>
  `;
}

function isAdmin() {
  return String(state.user?.role || "").toLowerCase() === "admin" || String(state.user?.email || "").toLowerCase() === "admin@company.local";
}

function roleUsesAssignedJobs(role) {
  return roleJobRestriction(role) !== "No";
}

function roleRequiresAssignedJobs(role) {
  return roleJobRestriction(role) === "Required";
}

function roleJobRestriction(role) {
  return currentRolePermissionConfig()[role]?.jobRestriction || rolePermissions[role]?.jobRestriction || "No";
}

function currentUserAssignedJobs() {
  return userAssignedJobs(state.user || {});
}

function currentUserCanUseProjectJob(jobNo) {
  if (!roleUsesAssignedJobs(state.user?.role)) return true;
  const assigned = currentUserAssignedJobs();
  if (state.user?.role !== "Client" && !assigned.length) return true;
  return Boolean(String(jobNo || "").trim() && assigned.includes(String(jobNo || "").trim()));
}

function registeredSignatureForCurrentUser() {
  const userName = String(state.user?.name || "").trim().toLowerCase();
  const userEmail = String(state.user?.email || "").trim().toLowerCase();
  return (state.data.signatories || []).find(item => item.active !== false && item.signatureImage && (
    item.userId === state.user?.id ||
    (item.email && userEmail && String(item.email).trim().toLowerCase() === userEmail) ||
    String(item.fullName || "").trim().toLowerCase() === userName
  ));
}

function canIncludeNonApproved() {
  return can("itr:approve");
}

function statusClass(status) {
  return String(status || "").replace(/[^a-z0-9]+/gi, "-");
}

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401 && path !== "/api/login") {
    logout();
    throw new Error("Please log in again");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || "Request failed");
  }
  return response.json();
}

async function downloadPdf(path, payload, filename) {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.token}`
    },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "PDF export failed");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function html(strings, ...values) {
  return strings.map((part, index) => part + (values[index] ?? "")).join("");
}

function escape(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function frozenHeader(columns, layoutClass) {
  return `
    <div class="frozen-table-head ${layoutClass}">
      ${columns.map(column => `<div>${escape(column)}</div>`).join("")}
    </div>
  `;
}

function colGroup(widths) {
  return `<colgroup>${widths.map(width => `<col style="width:${width}%">`).join("")}</colgroup>`;
}

function testSectionColGroup(section, columns) {
  const balancedIds = new Set(["paintDftReadings", "coatingSystemDetails", "coatingDftSummary"]);
  if (!balancedIds.has(section.id)) {
    return section.columnWidths ? `<colgroup>${columns.map(column => `<col style="width:${Number(section.columnWidths[column] || 1)}%">`).join("")}</colgroup>` : "";
  }
  const fixedWidths = {};
  const firstColumn = columns[0];
  fixedWidths[firstColumn] = section.id === "paintDftReadings" ? 13 : 17;
  if (columns.includes("Result")) fixedWidths.Result = 10;
  if (columns.includes("Comments")) fixedWidths.Comments = section.id === "paintDftReadings" ? 16 : 14;
  const remainingColumns = columns.filter(column => fixedWidths[column] === undefined);
  const remainingWidth = Math.max(8, 100 - Object.values(fixedWidths).reduce((sum, width) => sum + width, 0));
  const dynamicWidth = remainingColumns.length ? remainingWidth / remainingColumns.length : 0;
  return `<colgroup>${columns.map(column => `<col style="width:${(fixedWidths[column] ?? dynamicWidth).toFixed(2)}%">`).join("")}</colgroup>`;
}

function setView(view) {
  state.view = view;
  state.explicitViewRequested = true;
  state.selectedRecord = null;
  state.selectedTemplate = null;
  state.selectedItp = null;
  state.showCreateRecord = false;
  state.showCreateTemplate = false;
  state.showCreateNcr = false;
  state.editingNcrId = "";
  state.message = "";
  const url = new URL(window.location.href);
  url.pathname = "/";
  url.searchParams.set("view", view);
  window.history.pushState({}, "", url);
  render();
}

function logout() {
  localStorage.removeItem("itrToken");
  localStorage.removeItem("itrUser");
  localStorage.removeItem("itrPermissions");
  state.token = null;
  state.user = null;
  state.permissions = [];
  renderLogin();
}

async function loadData() {
  const emptyDashboard = { counts: { projects: 0, records: 0, draft: 0, submitted: 0, approved: 0 }, audit: [] };
  const [dashboard, projects, templates, records, ncrItems, itps, signatories, packages, clientUsers, rolePermissionConfig, instruments] = await Promise.all([
    canPage("dashboard") ? api("/api/dashboard") : Promise.resolve(emptyDashboard),
    (canPage("projects") || canPage("records")) ? api("/api/projects") : Promise.resolve([]),
    (canPage("templates") || can("itr:write")) ? api("/api/templates") : Promise.resolve([]),
    canPage("records") ? api("/api/records") : Promise.resolve([]),
    canPage("ncr") ? api("/api/ncr") : Promise.resolve([]),
    (canPage("projects") || canPage("records")) ? api("/api/itps") : Promise.resolve([]),
    (canPage("signatures") || canPage("records")) ? api("/api/signatories") : Promise.resolve([]),
    canPage("records") ? api("/api/packages") : Promise.resolve([]),
    can("package:client-review") ? api("/api/client-users") : Promise.resolve([]),
    canPage("users") ? api("/api/role-permissions") : Promise.resolve(rolePermissions),
    fetchInstrumentRegister()
  ]);
  const users = canPage("users") ? await api("/api/users") : [];
  state.data = { dashboard, projects, templates, records, ncrItems, itps, signatories, packages, users, clientUsers, rolePermissions: rolePermissionConfig, instruments };
}

async function fetchInstrumentRegister() {
  try {
    const response = await fetch("/assets/instrument-register.json?v=20260603");
    if (!response.ok) return [];
    const instruments = await response.json();
    return Array.isArray(instruments) ? instruments : [];
  } catch {
    return [];
  }
}

async function refreshSession() {
  if (!state.token || state.sessionChecked) return;
  state.sessionChecked = true;
  try {
    const result = await api("/api/me");
    state.user = result.user;
    state.permissions = result.permissions || [];
    localStorage.setItem("itrUser", JSON.stringify(state.user));
    localStorage.setItem("itrPermissions", JSON.stringify(state.permissions));
  } catch (error) {
    logout();
    throw error;
  }
}

function renderLogin() {
  app.innerHTML = html`
    <main class="login">
      <form class="login-card" id="loginForm">
        <img class="login-logo" src="/assets/plummers-logo.png" alt="Plummers Industries">
        <h1>ITR Management Portal</h1>
        <p class="muted">Sign in to manage project inspection and test records.</p>
        <div class="grid">
          <label>Email
            <input name="email" value="admin@company.local" autocomplete="username">
          </label>
          <label>Password
            <input name="password" type="password" value="password" autocomplete="current-password">
          </label>
          <button type="submit">Sign in</button>
          <p class="login-contact">
            <span><strong>A</strong> 10 Wheeler Street, Belmont 6104 WA</span>
            <span><strong>T</strong> +61 9277 7255&nbsp;&nbsp; <strong>www.plummers.com.au</strong></span>
          </p>
          <p class="error" id="loginError"></p>
        </div>
      </form>
    </main>
  `;
  document.querySelector("#loginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify(Object.fromEntries(form.entries()))
      });
      state.token = result.token;
      state.user = result.user;
      state.permissions = result.permissions;
      localStorage.setItem("itrToken", state.token);
      localStorage.setItem("itrUser", JSON.stringify(state.user));
      localStorage.setItem("itrPermissions", JSON.stringify(state.permissions));
      state.view = firstAllowedView();
      state.explicitViewRequested = false;
      await loadData();
      render();
    } catch (error) {
      document.querySelector("#loginError").textContent = error.message;
    }
  });
}

function shell(content) {
  const nav = Object.entries(viewLabels).filter(([id]) => canPage(id));
  app.innerHTML = html`
    <div class="shell">
      <header class="topbar">
        <div class="brand"><img class="brand-logo" src="/assets/plummers-logo.png" alt="Plummers Industries"><div>Inspection & Test Records</div></div>
        <div class="userbar">
          <span>${escape(state.user.name)} · ${escape(state.user.role)}</span>
          <button class="secondary" id="logoutBtn">Log out</button>
        </div>
      </header>
      <div class="layout">
        <nav class="nav">
          ${nav.map(([id, label]) => `<a class="${state.view === id ? "active" : ""}" href="/?view=${id}" data-view="${id}">${label}</a>`).join("")}
        </nav>
        <main class="main">
          ${state.message ? `<div class="notice">${escape(state.message)}</div>` : ""}
          ${content}
        </main>
      </div>
    </div>
  `;
  document.querySelector("#logoutBtn").addEventListener("click", logout);
  document.querySelectorAll("[data-view]").forEach(link => {
    link.addEventListener("click", event => {
      event.preventDefault();
      setView(link.dataset.view);
    });
  });
}

function renderDashboard() {
  const counts = state.data.dashboard.counts;
  return html`
    <div class="page-head">
      <div>
        <h1>Dashboard</h1>
        <p class="muted">Project ITR status, review workload, and recent document control activity.</p>
      </div>
    </div>
    <section class="stats">
      ${[
        ["Projects", counts.projects],
        ["Records", counts.records],
        ["Draft", counts.draft],
        ["Ongoing", counts.submitted],
        ["Project Controller Approved", counts.approved]
      ].map(([label, value]) => `<div class="card stat"><strong>${value}</strong><span class="muted">${label}</span></div>`).join("")}
    </section>
    <section class="panel" style="margin-top:16px">
      <h2>Audit Trail</h2>
      <p class="muted">Scroll to view all recorded portal activity.</p>
      <div class="audit-list" style="margin-top:12px">
        ${state.data.dashboard.audit.length ? state.data.dashboard.audit.map(item => `
          <div class="audit-item">
            <strong>${escape(item.action)}</strong>
            <div class="muted">${escape(item.userName)} · ${new Date(item.at).toLocaleString()}</div>
            <div>${escape(item.details || "")}</div>
          </div>
        `).join("") : `<p class="muted">No activity yet.</p>`}
      </div>
    </section>
  `;
}

function renderProjects() {
  if (state.selectedItp) {
    const itp = state.data.itps.find(item => item.id === state.selectedItp);
    return renderItpEditor(itp);
  }
  const editingProject = state.data.projects.find(project => project.id === state.editingProjectId);
  const categoryCounts = Object.fromEntries(categories.map(category => [
    category,
    state.data.projects.filter(project => project.category === category).length
  ]));
  return html`
    <div class="page-head">
      <div>
        <h1>Projects</h1>
        <p class="muted">Create jobs by category and define the project context used by ITR records.</p>
      </div>
    </div>
    <section class="category-tabs">
      ${categories.map(category => `
        <button class="category-card ${state.selectedProjectCategory === category ? "active" : ""}" data-project-category="${escape(category)}">
          <strong>${escape(category)}</strong>
          <span>${categoryCounts[category]} project${categoryCounts[category] === 1 ? "" : "s"}</span>
        </button>
      `).join("")}
    </section>
    ${can("project:write") ? `
      <section class="panel">
        <div class="toolbar">
          <h2>${editingProject ? "Edit Project" : "Create Project"}</h2>
          ${editingProject ? `<button class="secondary" type="button" id="cancelProjectEdit">Cancel Edit</button>` : ""}
        </div>
        <form id="projectForm" class="grid two" style="margin-top:12px">
          <label>Category
            <select name="category" required>
              ${categories.map(category => `<option value="${category}" ${(editingProject?.category || state.selectedProjectCategory) === category ? "selected" : ""}>${category}</option>`).join("")}
            </select>
          </label>
          <label>Project Number <input name="projectNumber" required placeholder="12270" value="${escape(editingProject?.projectNumber || "")}"></label>
          <label>Project Name <input name="projectName" required value="${escape(editingProject?.projectName || "")}"></label>
          <label>Customer / Client <input name="clientName" required value="${escape(editingProject?.clientName || "")}"></label>
          <label>Order Ref No <input name="orderRefNo" value="${escape(editingProject?.orderRefNo || editingProject?.purchaseOrder || "")}"></label>
          <label>Plummers Job No <input name="plummersJobNo" required placeholder="12270" value="${escape(editingProject?.plummersJobNo || "")}"></label>
          <label>Plummers Doc No <input name="plummersDocNo" value="${escape(editingProject?.plummersDocNo || "")}"></label>
          <label>Customer Doc No <input name="customerDocNo" value="${escape(editingProject?.customerDocNo || "")}"></label>
          <label>Equipment Description <input name="equipmentDescription" value="${escape(editingProject?.equipmentDescription || editingProject?.equipmentName || "")}"></label>
          <label>Switchboard / MCC Number <input name="switchboardNumber" value="${escape(editingProject?.switchboardNumber || "")}"></label>
          <label>Project Controller <input name="projectController" value="${escape(editingProject?.projectController || "")}"></label>
          <label>Drawing List <textarea name="drawingList">${escape(editingProject?.drawingList || "")}</textarea></label>
          <label>Applicable Specifications <textarea name="specifications">${escape(editingProject?.specifications || "")}</textarea></label>
          <p id="projectJobAccessWarning" class="error" style="grid-column:1/-1; display:none"></p>
          <div class="form-actions" style="grid-column:1/-1"><button>${editingProject ? "Save Project" : "Create Project"}</button></div>
        </form>
      </section>
    ` : ""}
    <section class="panel sticky-list-panel" style="margin-top:16px">
      <div class="sticky-page-header">
        <div class="toolbar">
          <h2>${escape(state.selectedProjectCategory)} Projects</h2>
          <input id="projectSearch" placeholder="Search projects, client, equipment">
        </div>
        ${frozenHeader(["Project", "Category", "Plummers Job No", "Client", "Equipment", "Project Controller", ""], "project-head")}
      </div>
      <div id="projectTable"></div>
    </section>
  `;
}

function projectRows(filter = "") {
  const needle = filter.toLowerCase();
  const projects = state.data.projects.filter(project => {
    const matchesCategory = project.category === state.selectedProjectCategory;
    const matchesSearch = JSON.stringify(project).toLowerCase().includes(needle);
    return matchesCategory && matchesSearch;
  });
  return html`
    <div class="table-scroll sticky-table">
      <table>
        ${colGroup([17, 10, 13, 15, 16, 14, 15])}
        <tbody>
          ${projects.map(project => `
            ${(() => {
              const latestItp = (state.data.itps || []).filter(item => item.projectId === project.id).sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))[0];
              return `
            <tr>
              <td><strong>${escape(project.projectName || project.projectNumber)}</strong><br><span class="muted">${escape(project.projectNumber || "")}</span></td>
              <td>${escape(project.category || "")}</td>
              <td>${escape(project.plummersJobNo || "")}<br><span class="muted">${escape(project.orderRefNo || project.purchaseOrder || "")}</span></td>
              <td>${escape(project.clientName)}</td>
              <td>${escape(project.equipmentDescription || project.equipmentName)}</td>
              <td>${escape(project.projectController || "")}</td>
              <td class="actions">
                ${can("project:write") ? `<button class="secondary" data-edit-project="${project.id}">Edit</button>` : ""}
                ${can("itr:write") ? `<button data-create-record="${project.id}">Create ITR</button>` : `<span class="muted">Read only</span>`}
                ${latestItp ? `<button class="secondary" data-open-itp="${latestItp.id}">Open ITP</button>` : ""}
                ${state.user.role === "Admin" ? `<button class="secondary danger" data-delete-project="${project.id}">Delete</button>` : ""}
              </td>
            </tr>
              `;
            })()}
          `).join("") || `<tr><td colspan="7" class="muted">No ${escape(state.selectedProjectCategory)} projects found.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function bindProjects() {
  if (state.selectedItp) {
    bindItpEditor();
    return;
  }
  const table = document.querySelector("#projectTable");
  const search = document.querySelector("#projectSearch");
  table.innerHTML = projectRows();
  document.querySelectorAll("[data-project-category]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedProjectCategory = button.dataset.projectCategory;
      render();
    });
  });
  search.addEventListener("input", () => {
    table.innerHTML = projectRows(search.value);
    bindEditProjectButtons();
    bindCreateRecordButtons();
    bindDeleteProjectButtons();
    bindItpProjectButtons();
  });
  bindEditProjectButtons();
  bindCreateRecordButtons();
  bindDeleteProjectButtons();
  bindItpProjectButtons();
  const form = document.querySelector("#projectForm");
  const cancelEdit = document.querySelector("#cancelProjectEdit");
  if (cancelEdit) {
    cancelEdit.addEventListener("click", () => {
      state.editingProjectId = "";
      render();
    });
  }
  if (form) {
    const jobInput = form.querySelector('[name="plummersJobNo"]');
    const warning = form.querySelector("#projectJobAccessWarning");
    const showJobAccessWarning = (usePopup = false) => {
      const jobNo = String(jobInput?.value || "").trim();
      if (!roleUsesAssignedJobs(state.user?.role) || !jobNo || currentUserCanUseProjectJob(jobNo)) {
        if (warning) {
          warning.textContent = "";
          warning.style.display = "none";
        }
        return false;
      }
      const assigned = currentUserAssignedJobs();
      const message = assigned.length
        ? `Access Denied — Job No. ${jobNo} is not assigned to your account. Assigned job number${assigned.length === 1 ? "" : "s"}: ${assigned.join(", ")}.`
        : "Access Denied — No Plummers Job No. is assigned to your account. Please ask Admin to assign the job before creating this project.";
      if (warning) {
        warning.textContent = message;
        warning.style.display = "";
      }
      if (usePopup) window.alert(message);
      return true;
    };
    jobInput?.addEventListener("blur", () => showJobAccessWarning(true));
    jobInput?.addEventListener("change", () => showJobAccessWarning(true));
    jobInput?.addEventListener("input", () => showJobAccessWarning(false));
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form).entries());
      if (showJobAccessWarning(true)) return;
      values.requiredItrList = [];
      try {
        const editingProjectId = state.editingProjectId;
        const project = await api(editingProjectId ? `/api/projects/${editingProjectId}` : "/api/projects", {
          method: editingProjectId ? "PUT" : "POST",
          body: JSON.stringify(values)
        });
        await loadData();
        state.selectedProjectCategory = project.category;
        state.editingProjectId = "";
        state.message = editingProjectId ? "Project updated." : "Project created.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
        window.alert(error.message);
      }
    });
  }
}

function bindEditProjectButtons() {
  document.querySelectorAll("[data-edit-project]").forEach(button => {
    button.addEventListener("click", () => {
      const project = state.data.projects.find(item => item.id === button.dataset.editProject);
      state.editingProjectId = button.dataset.editProject;
      state.selectedProjectCategory = project?.category || state.selectedProjectCategory;
      render();
    });
  });
}

function bindDeleteProjectButtons() {
  document.querySelectorAll("[data-delete-project]").forEach(button => {
    button.addEventListener("click", async () => {
      const project = state.data.projects.find(item => item.id === button.dataset.deleteProject);
      const linkedRecords = state.data.records.filter(record => record.projectId === project?.id);
      const message = `Delete project ${project?.projectNumber || ""}? This will also delete ${linkedRecords.length} linked ITR record${linkedRecords.length === 1 ? "" : "s"}.`;
      if (!window.confirm(message)) return;
      await api(`/api/projects/${project.id}`, { method: "DELETE" });
      await loadData();
      state.message = "Project deleted.";
      render();
    });
  });
}

function bindCreateRecordButtons() {
  document.querySelectorAll("[data-create-record]").forEach(button => {
    button.addEventListener("click", () => {
      const project = state.data.projects.find(item => item.id === button.dataset.createRecord);
      state.createProjectId = button.dataset.createRecord;
      state.selectedCategory = project?.category || state.selectedCategory;
      state.showCreateRecord = true;
      state.view = "records";
      render();
    });
  });
}

function itpCanEdit(itp) {
  return can("itp:write") && !["Issued to Client", "Superseded"].includes(itp?.status);
}

function itpRecordLike(itp) {
  const project = itp.project || {};
  const jobNo = itp.plummersJobNo || project.plummersJobNo || project.projectNumber || "";
  return {
    id: `itp:${itp.id}`,
    itpId: itp.id,
    isItp: true,
    documentNumber: itp.documentNumber || "ITP",
    title: itp.title || "Inspection and Test Plan",
    category: itp.category || project.category || "MCC",
    revision: itp.revision || "0",
    status: itp.status || "Draft",
    project: { ...project, projectNumber: project.projectNumber || jobNo },
    customFields: { plummersJobNo: jobNo },
    plummersJobNo: jobNo,
    createdByName: itp.createdByName || "Unknown",
    createdAt: itp.createdAt || itp.updatedAt || new Date().toISOString()
  };
}

function recordListItems() {
  const latestItps = Object.values((state.data.itps || []).reduce((groups, itp) => {
    const key = itp.projectId || itp.plummersJobNo || itp.id;
    const current = groups[key];
    const currentTime = new Date(current?.updatedAt || current?.createdAt || 0).getTime();
    const itpTime = new Date(itp.updatedAt || itp.createdAt || 0).getTime();
    if (!current || itpTime >= currentTime) groups[key] = itp;
    return groups;
  }, {}));
  return [
    ...(state.data.records || []),
    ...latestItps.map(itpRecordLike)
  ];
}

function itpVerifyingRecord(row = {}) {
  return [row.verifyingDocument || row.applicableItr || "", row.documentType || row.recordRequired || ""]
    .filter(Boolean)
    .join("\n");
}

function itpRowCode(row = {}) {
  return row.plummersCode || row.code || row.clientCode || row.witnessHoldPoint || "";
}

function itpRowSignOffSummary(signOff = {}) {
  return signOff?.name
    ? `<div class="signature-summary"><strong>${escape(signOff.name)}</strong><br><span class="muted">${escape(signOff.signedDate || "")}</span></div>`
    : `<span class="muted">Not signed</span>`;
}

function renderItpEditor(itp) {
  if (!itp) return html`<section class="panel"><p class="error">ITP not found.</p><button id="backToProjects" class="secondary">Back</button></section>`;
  const project = itp.project || {};
  const canEdit = itpCanEdit(itp);
  return html`
    <div class="page-head">
      <div>
        <h1>Inspection and Test Plan</h1>
        <p class="muted">${escape(project.projectName || project.projectNumber || "")} · Job ${escape(itp.plummersJobNo || "")}</p>
      </div>
      <div class="actions">
        <span class="badge ${statusClass(itp.status)}">${escape(itp.status)}</span>
        <button class="secondary" id="backToProjects">Back</button>
        ${can("pdf:export") ? `<a class="button-link secondary" href="/api/itps/${itp.id}/pdf?token=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">PDF</a>` : ""}
      </div>
    </div>
    <section class="panel">
      <form id="itpForm">
        <div class="grid four">
          <label>ITP Document No.<input name="documentNumber" value="${escape(itp.documentNumber || "")}" ${canEdit ? "" : "readonly"}></label>
          <label>Revision<input name="revision" value="${escape(itp.revision || "0")}" ${canEdit ? "" : "readonly"}></label>
          <label>Date<input name="date" type="date" value="${escape((itp.date || "").slice(0, 10))}" ${canEdit ? "" : "readonly"}></label>
          <label>Status
            <select name="status" ${canEdit || can("itp:approve") || can("itp:issue") ? "" : "disabled"}>
              ${["Draft", "Ongoing", "Done", "Under Review", "Approved", "Issued to Client", "Superseded"].map(status => `<option value="${status}" ${itp.status === status ? "selected" : ""}>${status}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="table-scroll" style="margin-top:16px">
          <table class="itp-table">
            <thead>
              <tr>
                ${["No.", "Inspection Activity", "Control Document", "Acceptance Criteria", "Verifying Document / Record", "Code", "Status", "Plummers Representative", "Client Representative"].map(item => `<th>${escape(item)}</th>`).join("")}
              </tr>
            </thead>
            <tbody>
              ${(itp.rows || []).map((row, index) => `
                <tr data-itp-row="${index}">
                  <td><input name="itp-${index}-itemNo" value="${escape(row.itemNo || index + 1)}" ${canEdit ? "" : "readonly"}></td>
                  <td><textarea name="itp-${index}-activity" ${canEdit ? "" : "readonly"}>${escape(row.activity || "")}</textarea></td>
                  <td><textarea name="itp-${index}-controlDocument" ${canEdit ? "" : "readonly"}>${escape(row.controlDocument || row.verificationReference || "")}</textarea></td>
                  <td><textarea name="itp-${index}-acceptanceCriteria" ${canEdit ? "" : "readonly"}>${escape(row.acceptanceCriteria || "")}</textarea></td>
                  <td><textarea name="itp-${index}-verifyingRecord" ${canEdit ? "" : "readonly"}>${escape(itpVerifyingRecord(row))}</textarea></td>
                  <td><input name="itp-${index}-code" value="${escape(itpRowCode(row))}" ${canEdit ? "" : "readonly"}></td>
                  <td>
                    <select name="itp-${index}-status" ${canEdit ? "" : "disabled"}>
                      ${["Draft", "Open", "Complete", "Closed", "N/A"].map(value => `<option value="${value}" ${row.status === value ? "selected" : ""}>${value}</option>`).join("")}
                    </select>
                  </td>
                  <td class="itp-sign-cell">
                    ${itpRowSignOffSummary(row.projectControllerSignOff)}
                    ${can("itp:approve") ? `<button type="button" class="secondary" data-itp-pc-sign="${index}">Sign</button>` : ""}
                  </td>
                  <td class="itp-sign-cell">
                    ${itpRowSignOffSummary(row.clientSignOff)}
                    ${state.user?.role === "Client" || can("package:client-sign") ? `<button type="button" class="secondary" data-itp-client-sign="${index}">Sign</button>` : ""}
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
        <div class="form-actions">
          ${canEdit ? `<button type="button" class="secondary" id="addItpRow">Add Row</button>` : ""}
          ${canEdit ? `<button type="button" class="secondary" id="draftItp">Save Draft</button>` : ""}
          ${canEdit ? `<button type="button" class="secondary" id="ongoingItp">Ongoing</button>` : ""}
          ${canEdit ? `<button type="button" id="doneItp">Done</button>` : ""}
          ${(canEdit || can("itp:approve") || can("itp:issue")) ? `<button type="button" class="secondary" id="saveItp">Save ITP</button>` : ""}
          ${can("itp:approve") ? `<button type="button" id="approveItp">Approve ITP</button>` : ""}
          ${can("itp:issue") ? `<button type="button" id="issueItp">Issue to Client</button>` : ""}
        </div>
      </form>
    </section>
  `;
}

function collectItp(itp, overrideStatus = "") {
  const form = document.querySelector("#itpForm");
  const data = new FormData(form);
  const rows = Array.from(document.querySelectorAll("[data-itp-row]")).map((row, index) => ({
    itemNo: data.get(`itp-${index}-itemNo`) || String(index + 1),
    activity: data.get(`itp-${index}-activity`) || "",
    controlDocument: data.get(`itp-${index}-controlDocument`) || "",
    acceptanceCriteria: data.get(`itp-${index}-acceptanceCriteria`) || "",
    verifyingDocument: data.get(`itp-${index}-verifyingRecord`) || "",
    documentType: "",
    code: data.get(`itp-${index}-code`) || "",
    plummersCode: data.get(`itp-${index}-code`) || "",
    plummersDate: itp.rows?.[index]?.plummersDate || "",
    plummersSignature: itp.rows?.[index]?.plummersSignature || "",
    clientCode: itp.rows?.[index]?.clientCode || "",
    clientDate: itp.rows?.[index]?.clientDate || "",
    clientSignature: itp.rows?.[index]?.clientSignature || "",
    projectControllerSignOff: itp.rows?.[index]?.projectControllerSignOff || null,
    clientSignOff: itp.rows?.[index]?.clientSignOff || null,
    applicableItr: data.get(`itp-${index}-verifyingRecord`) || "",
    verificationReference: data.get(`itp-${index}-controlDocument`) || "",
    responsibility: "Plummers / QA",
    witnessHoldPoint: "",
    recordRequired: "",
    status: data.get(`itp-${index}-status`) || itp.rows?.[index]?.status || "Draft",
    comments: itp.rows?.[index]?.comments || ""
  }));
  return {
    documentNumber: data.get("documentNumber") || itp.documentNumber,
    revision: data.get("revision") || itp.revision,
    date: data.get("date") || itp.date,
    status: overrideStatus || data.get("status") || itp.status,
    rows
  };
}

function bindItpProjectButtons() {
  document.querySelectorAll("[data-generate-itp]").forEach(button => {
    button.addEventListener("click", async () => {
      try {
        const itp = await api(`/api/projects/${button.dataset.generateItp}/itp`, { method: "POST", body: JSON.stringify({}) });
        await loadData();
        state.selectedItp = itp.id;
        state.message = "ITP generated.";
        render();
      } catch (error) {
        window.alert(error.message);
      }
    });
  });
  document.querySelectorAll("[data-open-itp]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedItp = button.dataset.openItp;
      render();
    });
  });
}

function bindItpEditor() {
  const itp = state.data.itps.find(item => item.id === state.selectedItp);
  document.querySelector("#backToProjects")?.addEventListener("click", () => {
    state.selectedItp = null;
    render();
  });
  document.querySelector("#addItpRow")?.addEventListener("click", () => {
    const rows = itp.rows || [];
    rows.push({
      itemNo: String(rows.length + 1),
      activity: "",
      applicableItr: "",
      controlDocument: "",
      acceptanceCriteria: "",
      verifyingDocument: "",
      documentType: "",
      verificationReference: "",
      responsibility: "Testing / QA",
      witnessHoldPoint: "Review",
      recordRequired: "Completed ITR",
      status: "Draft",
      comments: "",
      plummersCode: "",
      plummersDate: "",
      plummersSignature: "",
      clientCode: "",
      clientDate: "",
      clientSignature: "",
      projectControllerSignOff: null,
      clientSignOff: null
    });
    state.data.itps = state.data.itps.map(item => item.id === itp.id ? { ...item, rows } : item);
    render();
  });
  const makeItpRowSignOff = signatory => {
    const now = new Date().toISOString();
    return {
      signatoryId: signatory.id,
      name: signatory.fullName,
      company: signatory.company || "",
      signatureImageSnapshot: signatory.signatureImage,
      signedDate: now.slice(0, 10),
      appliedBy: state.user?.id || "",
      appliedAt: now
    };
  };
  const save = async (status, transformPayload = null) => {
    try {
      const payload = collectItp(itp, status);
      if (transformPayload) transformPayload(payload);
      const saved = await api(`/api/itps/${itp.id}`, { method: "PUT", body: JSON.stringify(payload) });
      await loadData();
      state.selectedItp = saved.id;
      state.message = "ITP saved.";
      render();
    } catch (error) {
      window.alert(error.message);
    }
  };
  document.querySelector("#saveItp")?.addEventListener("click", () => save(""));
  document.querySelector("#draftItp")?.addEventListener("click", () => save("Draft"));
  document.querySelector("#ongoingItp")?.addEventListener("click", () => save("Ongoing"));
  document.querySelector("#doneItp")?.addEventListener("click", () => save("Done"));
  document.querySelector("#approveItp")?.addEventListener("click", () => save("Approved"));
  document.querySelector("#issueItp")?.addEventListener("click", () => save("Issued to Client"));
  document.querySelectorAll("[data-itp-pc-sign]").forEach(button => {
    button.addEventListener("click", () => {
      const signature = registeredSignatureForCurrentUser();
      if (!signature) return window.alert("Registered signature required for your user before signing this ITP stage.");
      const index = Number(button.dataset.itpPcSign);
      save("", payload => {
        payload.rows[index].projectControllerSignOff = makeItpRowSignOff(signature);
        payload.rows[index].plummersDate = payload.rows[index].projectControllerSignOff.signedDate;
        payload.rows[index].plummersSignature = signature.fullName;
      });
    });
  });
  document.querySelectorAll("[data-itp-client-sign]").forEach(button => {
    button.addEventListener("click", () => {
      const signature = registeredSignatureForCurrentUser();
      if (!signature) return window.alert("Registered signature required for your user before signing this ITP stage.");
      const index = Number(button.dataset.itpClientSign);
      save("", payload => {
        payload.rows[index].clientSignOff = makeItpRowSignOff(signature);
        payload.rows[index].clientDate = payload.rows[index].clientSignOff.signedDate;
        payload.rows[index].clientSignature = signature.fullName;
      });
    });
  });
}

function renderTemplates() {
  if (state.selectedTemplate) {
    const template = state.data.templates.find(item => item.id === state.selectedTemplate);
    return renderTemplateEditor(template);
  }
  const categoryCounts = Object.fromEntries(categories.map(category => [
    category,
    state.data.templates.filter(template => template.category === category).length
  ]));
  return html`
    <div class="page-head">
      <div>
        <h1>ITR Templates</h1>
        <p class="muted">Reusable master templates. Project records are created as editable copies.</p>
      </div>
      ${can("templates:write") ? `<button id="showCreateTemplate">Create New Template</button>` : ""}
    </div>
    <section class="category-tabs">
      ${categories.map(category => `
        <button class="category-card ${state.selectedTemplateCategory === category ? "active" : ""}" data-template-category="${escape(category)}">
          <strong>${escape(category)}</strong>
          <span>${categoryCounts[category]} template${categoryCounts[category] === 1 ? "" : "s"}</span>
        </button>
      `).join("")}
    </section>
    ${state.showCreateTemplate && can("templates:write") ? renderTemplateForm() : ""}
    ${can("pdf:export") ? renderBlankTemplatePackagePanel() : ""}
    <section class="panel sticky-list-panel">
      <div class="sticky-page-header">
        <div class="toolbar">
          <h2>${escape(state.selectedTemplateCategory)} Templates</h2>
          <input id="templateSearch" placeholder="Search template number, title, category">
        </div>
        ${frozenHeader(["Include", "Qty", "ITR Number", "ITR Title", "Category", "Revision", "Status", "Acceptance Criteria", "Verification Reference", ""], "template-head")}
      </div>
      <div id="templateTable"></div>
    </section>
  `;
}

function renderBlankTemplatePackagePanel() {
  const projects = state.data.projects.filter(project => project.category === state.selectedTemplateCategory);
  return html`
    <section class="panel blank-template-package">
      <div class="toolbar">
        <div>
          <h2>Blank ITR Approval Package</h2>
          <p class="muted">Select blank master templates and export one PDF package with the generated ITP and blank ITRs for client template approval.</p>
        </div>
      </div>
      <div class="compile-controls">
        <label>Project / Job Header
          <select id="blankTemplateProject">
            <option value="">Select project for PDF header</option>
            ${projects.map(project => `<option value="${project.id}">${escape(project.projectNumber)} - ${escape(project.projectName || project.clientName || "")}</option>`).join("")}
          </select>
        </label>
        <button type="button" class="secondary" id="selectBlankTemplates">Select All Visible</button>
        <button type="button" id="exportBlankTemplatePackage">Export Blank ITR Package PDF</button>
      </div>
    </section>
  `;
}

function templateRows(filter = "") {
  const needle = filter.toLowerCase();
  const templates = state.data.templates.filter(template => {
    const matchesCategory = template.category === state.selectedTemplateCategory;
    const matchesSearch = [template.documentNumber, template.name, template.category, template.acceptanceCriteria, template.verificationReference]
      .join(" ")
      .toLowerCase()
      .includes(needle);
    return matchesCategory && matchesSearch;
  });
  return html`
    <div class="table-scroll sticky-table">
      <table>
        ${colGroup([5, 5, 8, 13, 7, 6, 7, 23, 22, 9])}
        <tbody>
          ${templates.map(template => `
            <tr>
              <td><input class="blank-template-select" data-template-id="${template.id}" type="checkbox"></td>
              <td><input class="blank-template-qty" data-template-id="${template.id}" type="number" min="1" max="50" value="1"></td>
              <td><strong>${escape(template.documentNumber)}</strong></td>
              <td>${escape(template.name)}</td>
              <td>${escape(template.category)}</td>
              <td>${escape(template.revision)}</td>
              <td><span class="badge">${escape(template.status || "Master")}</span></td>
              <td>${escape(template.acceptanceCriteria)}</td>
              <td>${escape(template.verificationReference)}</td>
              <td class="actions">
                <button data-open-template="${template.id}">${can("templates:write") ? "View / Edit" : "View"}</button>
                ${can("itr:write") ? `<button class="secondary" data-template-record="${template.id}">Create ITR Record</button>` : ""}
              </td>
            </tr>
          `).join("") || `<tr><td colspan="10" class="muted">No ${escape(state.selectedTemplateCategory)} templates found.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderTemplateForm(template = null) {
  const isEdit = Boolean(template);
  const checklist = (template?.checklist || [
    "Project details, drawing revision, and equipment identification verified",
    "Work inspected against approved drawings and specification requirements",
    "Result recorded as Pass, Fail, or N/A with comments where required"
  ]).join("\n");
  return html`
    <section class="panel create-record-panel" style="margin-bottom:16px">
      <div class="toolbar">
        <h2>${isEdit ? "Edit Template" : "Create New Template"}</h2>
        <button class="secondary" id="${isEdit ? "backToTemplates" : "cancelCreateTemplate"}" type="button">${isEdit ? "Back" : "Cancel"}</button>
      </div>
      <form id="${isEdit ? "templateEditForm" : "templateCreateForm"}" class="grid two" style="margin-top:12px">
        <label>ITR Number <input name="documentNumber" value="${escape(template?.documentNumber || "")}" placeholder="Auto-generated if blank"></label>
        <label>ITR Title <input name="name" required value="${escape(template?.name || "")}"></label>
        <label>Category
          <select name="category" required>
            <option value="">Select category</option>
            ${categories.map(category => `<option value="${category}" ${(template?.category || state.selectedTemplateCategory) === category ? "selected" : ""}>${category}</option>`).join("")}
          </select>
        </label>
        <label>Revision <input name="revision" required value="${escape(template?.revision || "A")}"></label>
        <label>Status
          <select name="status" required>
            ${["Master", "Active", "Draft"].map(status => `<option value="${status}" ${(template?.status || "Draft") === status ? "selected" : ""}>${status}</option>`).join("")}
          </select>
        </label>
        <label>Discipline <input name="discipline" value="${escape(template?.discipline || "")}"></label>
        <label>Type <input name="type" value="${escape(template?.type || "ITR Template")}"></label>
        <label>Purpose <textarea name="purpose">${escape(template?.purpose || "")}</textarea></label>
        <label>Acceptance Criteria <textarea name="acceptanceCriteria" required>${escape(template?.acceptanceCriteria || "")}</textarea></label>
        <label>Verification Reference <textarea name="verificationReference" required>${escape(template?.verificationReference || "")}</textarea></label>
        <label style="grid-column:1/-1">Checklist Items <textarea name="checklist" required>${escape(checklist)}</textarea></label>
        <div class="form-actions" style="grid-column:1/-1">
          ${can("templates:write") ? `<button>${isEdit ? "Save Template" : "Create Template"}</button>` : `<span class="muted">Template editing is restricted to authorised template roles.</span>`}
        </div>
      </form>
    </section>
  `;
}

function renderTemplateEditor(template) {
  if (!template) return `<section class="panel"><p class="error">Template not found.</p></section>`;
  return html`
    <div class="page-head">
      <div>
        <h1>${escape(template.name)}</h1>
        <p class="muted">${escape(template.documentNumber)} Rev ${escape(template.revision)} · ${escape(template.category)}</p>
      </div>
      <div class="actions">
        <span class="badge">${escape(template.status || "Master")}</span>
        <button class="secondary" id="backToTemplates">Back</button>
        ${can("itr:write") ? `<button class="secondary" id="templateRecordButton">Create ITR Record</button>` : ""}
      </div>
    </div>
    ${renderTemplateForm(template)}
    ${template.summaryRows?.length ? `
      <section class="panel">
        <h2>Test Results Summary</h2>
        <table>
          <thead><tr><th>Inspection Activity</th><th>Remarks</th><th>Result</th></tr></thead>
          <tbody>${template.summaryRows.map(row => `<tr><td>${escape(row.activity)}</td><td>${escape(row.remarks)}</td><td>Pass / Fail / N/A</td></tr>`).join("")}</tbody>
        </table>
      </section>
    ` : ""}
    ${template.testSections?.length ? `
      <section class="panel">
        <h2>Structured Test Records</h2>
        ${template.testSections.map(section => `
          <h3 style="margin-top:14px">${escape(section.title)}</h3>
          <p class="muted">${escape(section.criteria || "")} ${section.reference ? `· ${escape(section.reference)}` : ""}</p>
          <table>
            <thead><tr>${section.columns.map(column => `<th>${escape(column)}</th>`).join("")}</tr></thead>
            <tbody>${section.rows.map(row => `<tr><td>${escape(row)}</td>${section.columns.slice(1).map(column => `<td>${column === "Result" ? "Pass / Fail / N/A" : ""}</td>`).join("")}</tr>`).join("")}</tbody>
          </table>
        `).join("")}
      </section>
    ` : ""}
    <section class="panel">
      <h2>Checklist Items</h2>
      <table>
        <thead><tr><th>#</th><th>Checklist Item</th></tr></thead>
        <tbody>${template.checklist.map((item, index) => `<tr><td>${index + 1}</td><td>${escape(item)}</td></tr>`).join("")}</tbody>
      </table>
    </section>
  `;
}

function renderRecords() {
  if (state.selectedItp) {
    const itp = state.data.itps.find(item => item.id === state.selectedItp);
    return renderItpEditor(itp);
  }
  if (state.selectedRecord) {
    const record = state.data.records.find(item => item.id === state.selectedRecord);
    return renderRecordEditor(record);
  }
  if (state.user?.role === "Client") {
    return html`
      <div class="page-head">
        <div>
          <h1>Client Review Packages</h1>
          <p class="muted">Monitor assigned ITR and ITP status, then review and sign packages released for client approval.</p>
        </div>
      </div>
      ${renderCompilePackagePanel()}
      ${renderClientRecordMonitorPanel()}
      ${renderClientItpPanel()}
    `;
  }
  const categoryCounts = Object.fromEntries(categories.map(category => [
    category,
    recordListItems().filter(record => record.category === category).length
  ]));
  return html`
    <div class="page-head">
      <div>
        <h1>ITR Records</h1>
        <p class="muted">Filter records by ITR category, status, project, document number, and client.</p>
      </div>
      ${can("itr:write") ? `<button id="showCreateRecord">Create New ITR Record</button>` : ""}
    </div>
    <section class="category-tabs">
      ${categories.map(category => `
        <button class="category-card ${state.selectedCategory === category ? "active" : ""}" data-category="${escape(category)}">
          <strong>${escape(category)}</strong>
          <span>${categoryCounts[category]} record${categoryCounts[category] === 1 ? "" : "s"}</span>
        </button>
      `).join("")}
    </section>
    ${state.showCreateRecord && can("itr:write") ? renderCreateRecordForm() : ""}
    ${renderCompilePackagePanel()}
    <section class="panel sticky-list-panel">
      <div class="sticky-page-header">
        <div class="toolbar">
          <h2>${escape(state.selectedCategory)} Records</h2>
          <div class="record-filters">
            <input id="recordSearch" placeholder="Search ITR number, title, project, client">
            <select id="statusFilter">
              ${statuses.map(status => `<option value="${status}" ${state.recordStatusFilter === status ? "selected" : ""}>${status}</option>`).join("")}
            </select>
          </div>
        </div>
        ${frozenHeader(["ITR Number", "ITR Title", "Category", "Project Number", "Status", "Created By", "Date", ""], "record-head")}
      </div>
      <div id="recordTable"></div>
    </section>
  `;
}

function clientVisiblePendingRecord(record) {
  return !["Client Signed", "Final PDF Generated"].includes(record?.status);
}

function clientRecordMonitorRows(filter = "") {
  const needle = String(filter || "").toLowerCase();
  const records = (state.data.records || []).filter(record => {
    const matchesCategory = record.category === state.selectedCategory;
    const matchesStatus = state.recordStatusFilter === "All" || record.status === state.recordStatusFilter;
    const matchesSearch = JSON.stringify(record).toLowerCase().includes(needle);
    return clientVisiblePendingRecord(record) && matchesCategory && matchesStatus && matchesSearch;
  });
  return html`
    <div class="table-scroll sticky-table">
      <table>
        ${colGroup([10.5, 17.7, 10.4, 12.5, 9.4, 11.5, 9.4, 18.6])}
        <tbody>
          ${records.map(record => `
            <tr>
              <td><strong>${escape(record.documentNumber)}</strong></td>
              <td>${escape(record.title)}</td>
              <td>${escape(record.category)}</td>
              <td>${escape(record.project?.projectNumber || recordJobNo(record))}</td>
              <td><span class="badge ${statusClass(record.status)}">${escape(record.status)}</span></td>
              <td>${escape(record.createdByName || "")}</td>
              <td>${record.createdAt ? new Date(record.createdAt).toLocaleDateString() : ""}</td>
              <td class="actions">
                ${can("pdf:export") && ["Project Controller Approved", "Client Review"].includes(record.status)
                  ? `<button class="secondary" data-export-record="${record.id}">PDF</button>`
                  : `<span class="muted">Monitor</span>`}
              </td>
            </tr>
          `).join("") || `<tr><td colspan="8" class="muted">No pending ${escape(state.selectedCategory)} records for your assigned job numbers.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderClientRecordMonitorPanel() {
  const categoryCounts = Object.fromEntries(categories.map(category => [
    category,
    (state.data.records || []).filter(record => record.category === category && clientVisiblePendingRecord(record)).length
  ]));
  return html`
    <section class="category-tabs">
      ${categories.map(category => `
        <button class="category-card ${state.selectedCategory === category ? "active" : ""}" data-category="${escape(category)}">
          <strong>${escape(category)}</strong>
          <span>${categoryCounts[category]} pending</span>
        </button>
      `).join("")}
    </section>
    <section class="panel sticky-list-panel">
      <div class="sticky-page-header">
        <div class="toolbar">
          <div>
            <h2>${escape(state.selectedCategory)} Status Monitor</h2>
            <p class="muted">Client-signed and final generated records are hidden automatically.</p>
          </div>
          <div class="user-filters">
            <input id="recordSearch" placeholder="Search ITR number, title, project, client">
            <select id="statusFilter">
              ${statuses.filter(status => !["Client Signed", "Final PDF Generated"].includes(status)).map(status => `<option value="${status}" ${state.recordStatusFilter === status ? "selected" : ""}>${status}</option>`).join("")}
            </select>
          </div>
        </div>
        ${frozenHeader(["ITR Number", "ITR Title", "Category", "Project Number", "Status", "Created By", "Date", ""], "record-head")}
      </div>
      <div id="recordTable"></div>
    </section>
  `;
}

function itpClientStageComplete(itp) {
  const rows = itp?.rows || [];
  return rows.length > 0 && rows.every(row => row?.clientSignOff?.name);
}

function renderClientItpPanel() {
  const itps = (state.data.itps || [])
    .filter(itp => ["Approved", "Issued to Client"].includes(itp.status))
    .filter(itp => !itpClientStageComplete(itp))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
  return html`
    <section class="panel sticky-list-panel">
      <div class="sticky-page-header">
        <div class="toolbar">
          <div>
            <h2>ITP Stage Sign-Off</h2>
            <p class="muted">Approved ITPs assigned to your job number are available for stage-by-stage client sign-off.</p>
          </div>
        </div>
        ${frozenHeader(["ITP Document No.", "Title", "Category", "Plummers Job No.", "Status", "Date", ""], "client-itp-head")}
      </div>
      <div class="table-scroll sticky-table">
        <table>
          ${colGroup([15, 22, 13, 15, 12, 10, 13])}
          <tbody>
            ${itps.map(itp => `
              <tr>
                <td><strong>${escape(itp.documentNumber || "")}</strong></td>
                <td>${escape(itp.title || "Inspection and Test Plan")}</td>
                <td>${escape(itp.category || "")}</td>
                <td>${escape(itp.plummersJobNo || "")}</td>
                <td><span class="badge ${statusClass(itp.status)}">${escape(itp.status || "")}</span></td>
                <td>${escape(itp.date || "")}</td>
                <td class="actions">
                  <button data-open-itp-record="${itp.id}">View / Sign</button>
                  ${can("pdf:export") ? `<a class="button-link secondary" href="/api/itps/${itp.id}/pdf?token=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">PDF</a>` : ""}
                </td>
              </tr>
            `).join("") || `<tr><td colspan="7" class="muted">No approved ITPs are ready for client sign-off yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

const qualityTabs = ["NCR", "Punch List"];
const ncrTypes = ["NCR", "Punch List"];
const ncrPriorities = ["Low", "Medium", "High", "Critical"];
const ncrStatuses = ["Raised", "Under Review", "Accepted as NCR", "Action Required", "In Progress", "Ready for QA Review", "QA Accepted", "Ready for Client Review", "Client Accepted", "Closed", "Rejected / Not Accepted"];
const punchStatuses = ["Open", "In Progress", "Ready for Review", "Closed", "Rejected / Rework Required"];
const punchCategories = ["Documentation", "Electrical", "Mechanical", "Fabrication", "Painting / Coating", "Testing", "Labelling", "Client Comment", "Other"];
const qualityClosedStatuses = ["Closed", "Client Accepted"];

function ncrVisibleProjects() {
  return state.data.projects || [];
}

function ncrJobOptions() {
  return [...new Set(ncrVisibleProjects().map(project => project.plummersJobNo || project.projectNumber).filter(Boolean))];
}

function ncrFilteredItems() {
  return (state.data.ncrItems || []).filter(item => {
    const activeType = state.ncrActiveTab || "NCR";
    if ((item.type || "Punch List") !== activeType) return false;
    if (state.ncrJobFilter !== "All" && item.plummersJobNo !== state.ncrJobFilter) return false;
    if (state.ncrCategoryFilter !== "All" && item.category !== state.ncrCategoryFilter) return false;
    if (state.ncrAssigneeFilter !== "All" && (item.assignedTo || item.responsiblePerson || "") !== state.ncrAssigneeFilter) return false;
    if (state.ncrStatusFilter !== "All" && item.status !== state.ncrStatusFilter) return false;
    if (state.ncrPriorityFilter !== "All" && item.priority !== state.ncrPriorityFilter) return false;
    return true;
  });
}

function qualityAssigneeOptions(items) {
  return [...new Set(items.map(item => item.assignedTo || item.responsiblePerson).filter(Boolean))].sort();
}

function userRaisedQualityItem(item) {
  if (!item?.id) return true;
  if (item.raisedByUserId) return item.raisedByUserId === state.user?.id;
  return item.raisedBy === state.user?.name || item.raisedBy === state.user?.email;
}

function renderNcrModule() {
  const activeType = state.ncrActiveTab || "NCR";
  const isPunch = activeType === "Punch List";
  const items = (state.data.ncrItems || []).filter(item => (item.type || "Punch List") === activeType);
  const filtered = ncrFilteredItems();
  const statusOptions = isPunch ? punchStatuses : ncrStatuses;
  const openItems = items.filter(item => !["Closed", "Client Accepted"].includes(item.status));
  const overdue = items.filter(item => item.targetCloseOutDate && item.status !== "Closed" && item.targetCloseOutDate < new Date().toISOString().slice(0, 10));
  const readyQa = items.filter(item => ["Ready for QA Review", "Ready for Review"].includes(item.status));
  const readyClient = items.filter(item => item.status === "Ready for Client Review");
  const rejected = items.filter(item => ["Rejected / Rework Required", "Rejected / Not Accepted"].includes(item.status));
  const closed = items.filter(item => item.status === "Closed" || item.status === "Client Accepted");
  const assignees = qualityAssigneeOptions(items);
  const averageCloseout = (() => {
    const durations = items
      .filter(item => item.dateRaised && (item.actualCloseOutDate || item.closedDate))
      .map(item => (new Date(item.actualCloseOutDate || item.closedDate) - new Date(item.dateRaised)) / 86400000)
      .filter(value => Number.isFinite(value) && value >= 0);
    return durations.length ? `${Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)} days` : "-";
  })();
  return html`
    <div class="page-head">
      <div>
        <h1>Quality Close-Out</h1>
        <p class="muted">Manage formal NCRs separately from live Punch List tracker items by Plummers Job No.</p>
      </div>
      ${can("ncr:write") ? `<button id="showCreateNcr">${isPunch ? "Add Punch List Item" : "Raise NCR"}</button>` : ""}
    </div>
    <div class="tab-bar">
      ${qualityTabs.map(tab => `<button class="${activeType === tab ? "active" : "secondary"}" data-quality-tab="${tab}">${tab === "NCR" ? "NCR Register" : "Punch List Register"}</button>`).join("")}
    </div>
    <section class="stats">
      ${[
        [isPunch ? "Total Punch Items" : "Total NCRs", items.length],
        ["Open", openItems.length],
        ["In Progress", items.filter(item => item.status === "In Progress").length],
        ["Overdue", overdue.length],
        [isPunch ? "Ready for Review" : "Ready for QA", readyQa.length],
        ["Rejected / Rework", rejected.length],
        ["Closed", closed.length],
        ...(isPunch ? [["Average Close-Out", averageCloseout]] : [["Ready for Client", readyClient.length]])
      ].map(([label, value]) => `<div class="stat"><strong>${value}</strong><span>${label}</span></div>`).join("")}
    </section>
    ${state.showCreateNcr || state.editingNcrId ? renderNcrForm((state.data.ncrItems || []).find(item => item.id === state.editingNcrId)) : ""}
    <section class="panel sticky-list-panel">
      <div class="sticky-page-header">
        <div class="toolbar">
          <h2>${isPunch ? "Punch List Register" : "NCR Register"}</h2>
          <div class="user-filters">
            <select id="ncrJobFilter"><option value="All">All Jobs</option>${ncrJobOptions().map(job => `<option value="${escape(job)}" ${state.ncrJobFilter === job ? "selected" : ""}>${escape(job)}</option>`).join("")}</select>
            ${isPunch ? `<select id="ncrCategoryFilter"><option value="All">All Categories</option>${punchCategories.map(category => `<option value="${category}" ${state.ncrCategoryFilter === category ? "selected" : ""}>${category}</option>`).join("")}</select><select id="ncrAssigneeFilter"><option value="All">All Assigned</option>${assignees.map(name => `<option value="${escape(name)}" ${state.ncrAssigneeFilter === name ? "selected" : ""}>${escape(name)}</option>`).join("")}</select>` : ""}
            <select id="ncrStatusFilter"><option value="All">All Status</option>${statusOptions.map(status => `<option value="${status}" ${state.ncrStatusFilter === status ? "selected" : ""}>${status}</option>`).join("")}</select>
            <select id="ncrPriorityFilter"><option value="All">All Priority</option>${ncrPriorities.map(priority => `<option value="${priority}" ${state.ncrPriorityFilter === priority ? "selected" : ""}>${priority}</option>`).join("")}</select>
          </div>
        </div>
        <div class="form-actions" style="justify-content:flex-start;margin:10px 0">
          ${can("pdf:export") ? `<button class="secondary" id="exportNcrRegister">Export ${isPunch ? "Punch List" : "NCR"} Register PDF</button><button class="secondary" id="exportNcrPackage">Export ${isPunch ? "Punch List" : "NCR"} Close-Out Package PDF</button>` : ""}
        </div>
        ${frozenHeader(isPunch ? ["Punch Item No.", "Title", "Job No.", "Category", "Related ITR", "Raised By", "Assigned To", "Due Date", "Priority", "Status", "Action"] : ["NCR No.", "NCR Title", "Job No.", "Related ITR", "Raised By", "Date", "Severity", "Status", "Responsible", "Target", "Action"], isPunch ? "punch-head" : "ncr-head")}
      </div>
      <div class="data-table ncr-table">
        ${filtered.length ? filtered.map(item => `
          <div class="${isPunch ? "punch-row" : "ncr-row"}">
            <strong>${escape(item.itemNo)}</strong>
            <span>${escape(item.issueTitle)}</span>
            <span>${escape(item.plummersJobNo)}</span>
            ${isPunch ? `<span>${escape(item.category || "Other")}</span>` : ""}
            <span>${escape(item.relatedItrDocumentNo || "-")}</span>
            <span>${escape(item.raisedBy)}</span>
            ${isPunch ? `<span>${escape(item.assignedTo || item.responsiblePerson || "-")}</span><span>${escape(item.dueDate || item.targetCloseOutDate || "-")}</span>` : `<span>${escape(item.dateRaised)}</span>`}
            <span class="badge ${statusClass(item.priority)}">${escape(item.priority)}</span>
            <span class="badge ${statusClass(item.status)}">${escape(item.status)}</span>
            ${!isPunch ? `<span>${escape(item.responsiblePerson || "-")}</span><span>${escape(item.targetCloseOutDate || "-")}</span>` : ""}
            <span class="actions">
              <button data-edit-ncr="${item.id}">View / Edit</button>
              ${can("pdf:export") ? `<button class="secondary" data-export-ncr="${item.id}">PDF</button>` : ""}
              ${can("ncr:delete") ? `<button class="danger" data-delete-ncr="${item.id}">Delete</button>` : ""}
            </span>
          </div>
        `).join("") : `<p class="muted" style="padding:18px">No ${isPunch ? "Punch List" : "NCR"} items found.</p>`}
      </div>
    </section>
  `;
}

function renderNcrForm(item = null) {
  const isClient = state.user?.role === "Client";
  const type = item?.type || state.ncrActiveTab || "NCR";
  const isPunch = type === "Punch List";
  const project = ncrVisibleProjects().find(project => (project.plummersJobNo || project.projectNumber) === (item?.plummersJobNo || state.ncrJobFilter)) || ncrVisibleProjects()[0] || {};
  const selectedJob = item?.plummersJobNo || project.plummersJobNo || project.projectNumber || "";
  const relatedRecords = (state.data.records || []).filter(record => (record.customFields?.plummersJobNo || record.project?.plummersJobNo) === selectedJob);
  const internalDisabled = isClient ? "disabled" : "";
  const canCloseItem = userRaisedQualityItem(item);
  const baseStatusOptions = isPunch ? punchStatuses : ncrStatuses;
  const statusOptions = canCloseItem ? baseStatusOptions : baseStatusOptions.filter(status => !qualityClosedStatuses.includes(status) || status === item?.status);
  return html`
    <section class="panel">
      <div class="toolbar">
        <h2>${item ? "Update" : isPunch ? "Add" : "Raise"} ${isPunch ? "Punch List Item" : "NCR"}</h2>
        <button class="secondary" id="cancelNcrForm" type="button">Cancel</button>
      </div>
      <form id="ncrForm" class="grid two" style="margin-top:12px">
        <input type="hidden" name="id" value="${escape(item?.id || "")}">
        <input type="hidden" name="type" value="${escape(type)}">
        <label>Plummers Job No. <select name="plummersJobNo" id="ncrJobSelect" required>${ncrJobOptions().map(job => `<option value="${escape(job)}" ${selectedJob === job ? "selected" : ""}>${escape(job)}</option>`).join("")}</select></label>
        <label>Project Name <input name="projectName" value="${escape(item?.projectName || project.projectName || "")}" readonly></label>
        <label>Customer / Client <input name="clientName" value="${escape(item?.clientName || project.clientName || "")}" readonly></label>
        <label>Equipment / Switchboard / MCC No. <input name="equipment" value="${escape(item?.equipment || project.equipmentDescription || project.equipmentName || "")}"></label>
        <label>Related ITR Record <select name="relatedRecordId"><option value="">Optional</option>${relatedRecords.map(record => `<option value="${record.id}" ${item?.relatedRecordId === record.id ? "selected" : ""}>${escape(record.documentNumber)} - ${escape(record.title)}</option>`).join("")}</select></label>
        <label>${isPunch ? "Punch List Title" : "NCR Title"} <input name="issueTitle" required value="${escape(item?.issueTitle || "")}"></label>
        <label>${isPunch ? "Area / Location" : "Equipment / Area"} <input name="locationArea" value="${escape(item?.locationArea || "")}"></label>
        ${isPunch ? `<label>Category <select name="category">${punchCategories.map(category => `<option value="${category}" ${item?.category === category ? "selected" : ""}>${category}</option>`).join("")}</select></label>` : `<label>Requirement / Specification Not Met <input name="requirementNotMet" value="${escape(item?.requirementNotMet || "")}"></label>`}
        <label>${isPunch ? "Priority" : "Priority / Severity"} <select name="priority">${ncrPriorities.map(priority => `<option value="${priority}" ${item?.priority === priority ? "selected" : ""}>${priority}</option>`).join("")}</select></label>
        <label>Status <select name="status">${statusOptions.map(status => `<option value="${status}" ${item?.status === status ? "selected" : ""}>${status}</option>`).join("")}</select>${!canCloseItem ? `<small class="muted">Only the person who raised this item can mark it closed.</small>` : ""}</label>
        <label style="grid-column:1/-1">${isPunch ? "Description" : "Description of Non-Conformance"} <textarea name="issueDescription" required>${escape(item?.issueDescription || "")}</textarea></label>
        <label style="grid-column:1/-1">Client Comments <textarea name="clientComments">${escape(item?.clientComments || "")}</textarea></label>
        <label>Visible to Client <select name="visibleToClient" ${isClient ? "disabled" : ""}><option value="true" ${item?.visibleToClient ? "selected" : ""}>Yes</option><option value="false" ${!item?.visibleToClient ? "selected" : ""}>No</option></select></label>
        <label>${isPunch ? "Assigned To" : "Responsible Person"} <input name="responsiblePerson" ${internalDisabled} value="${escape(item?.responsiblePerson || item?.assignedTo || "")}"></label>
        ${isPunch ? `<label>Due Date <input name="targetCloseOutDate" type="date" ${internalDisabled} value="${escape(item?.targetCloseOutDate || item?.dueDate || "")}"></label><label>Closed Date <input name="actualCloseOutDate" type="date" ${internalDisabled} value="${escape(item?.actualCloseOutDate || item?.closedDate || "")}"></label><label>Closed By <input name="closedBy" ${internalDisabled} value="${escape(item?.closedBy || "")}"></label><label style="grid-column:1/-1">Action Taken <textarea name="correctiveAction" ${internalDisabled}>${escape(item?.correctiveAction || item?.actionTaken || "")}</textarea></label>` : `
          <label>Plummers Review Decision <select name="plummersReviewDecision" ${internalDisabled}><option value=""></option>${["Accepted", "Rejected", "Need More Information"].map(value => `<option value="${value}" ${item?.plummersReviewDecision === value ? "selected" : ""}>${value}</option>`).join("")}</select></label>
          <label>Internal NCR No. <input name="internalNcrNo" ${internalDisabled} value="${escape(item?.internalNcrNo || "")}"></label>
          <label>Target Close-Out Date <input name="targetCloseOutDate" type="date" ${internalDisabled} value="${escape(item?.targetCloseOutDate || "")}"></label>
          <label>Actual Close-Out Date <input name="actualCloseOutDate" type="date" ${internalDisabled} value="${escape(item?.actualCloseOutDate || "")}"></label>
          <label style="grid-column:1/-1">Root Cause <textarea name="rootCause" ${internalDisabled}>${escape(item?.rootCause || "")}</textarea></label>
          <label style="grid-column:1/-1">Corrective Action <textarea name="correctiveAction" ${internalDisabled}>${escape(item?.correctiveAction || "")}</textarea></label>
          <label style="grid-column:1/-1">Preventive Action <textarea name="preventiveAction" ${internalDisabled}>${escape(item?.preventiveAction || "")}</textarea></label>
        `}
        <label>Client Close-Out Comments <input name="clientCloseOutComments" value="${escape(item?.clientCloseOutComments || "")}"></label>
        <div class="form-actions" style="grid-column:1/-1"><button type="submit">${item ? "Save" : isPunch ? "Add Punch List Item" : "Raise NCR"}</button></div>
      </form>
    </section>
  `;
}

function renderSignatures() {
  const signatories = state.data.signatories || [];
  const canWrite = can("signatures:write");
  return html`
    <div class="page-head">
      <div>
        <h1>Signature Register</h1>
        <p class="muted">Register approved signature images for automatic ITR sign-off snapshots.</p>
      </div>
    </div>
    ${canWrite ? `
      <section class="panel">
        <h2>User Signature Profile</h2>
        <form id="signatureProfileForm" class="grid two" style="margin-top:12px">
          <label>Full Name <input name="fullName" required value="${escape(state.user.name)}"></label>
          <label>Role / Position <input name="role" value="${escape(state.user.role)}"></label>
          <label>Company <input name="company" value="Plummers Industries"></label>
          <label>Email <input name="email" type="email" value="${escape(state.user.email || "")}"></label>
          <label style="grid-column:1/-1">Upload Signature Image
            <input id="signatureUpload" type="file" accept="image/png,image/jpeg">
          </label>
          <div style="grid-column:1/-1">
            <label>Draw Signature</label>
            <canvas id="signatureCanvas" class="signature-canvas" width="560" height="150"></canvas>
            <input id="signatureImage" name="signatureImage" type="hidden">
            <div class="form-actions" style="margin-top:10px">
              <button class="secondary" id="clearSignatureCanvas" type="button">Clear Signature</button>
              <button type="submit">Save Signature Profile</button>
            </div>
          </div>
        </form>
      </section>
    ` : ""}
    <section class="panel" style="margin-top:16px">
      <h2>Registered Signatories</h2>
      <div class="table-scroll" style="margin-top:12px">
        <table>
          <thead><tr><th>Full Name</th><th>Role / Position</th><th>Company</th><th>Email</th><th>Signature</th><th>Date Registered</th><th>Status</th><th></th></tr></thead>
          <tbody>
            ${signatories.map(item => `
              <tr>
                <td><strong>${escape(item.fullName)}</strong></td>
                <td>${escape(item.role)}</td>
                <td>${escape(item.company)}</td>
                <td>${escape(item.email)}</td>
                <td>${item.signatureImage ? `<img class="signature-preview" src="${escape(item.signatureImage)}" alt="Signature for ${escape(item.fullName)}">` : `<span class="muted">No image</span>`}</td>
                <td>${item.signatureRegisteredDate ? new Date(item.signatureRegisteredDate).toLocaleDateString() : ""}</td>
                <td><span class="badge">${item.active === false ? "Inactive" : "Active"}</span></td>
                <td class="actions">
                  ${(can("signatures:approve") || item.userId === state.user.id) ? `<button class="secondary danger" data-delete-signatory="${item.id}">Delete</button>` : `<span class="muted">Locked</span>`}
                </td>
              </tr>
            `).join("") || `<tr><td colspan="8" class="muted">No registered signatures yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderUsers() {
  if (!canPage("users")) {
    return html`
      <section class="panel">
        <h1>User Management</h1>
        <p class="error">Access Denied — You do not have permission to view this page.</p>
        <p class="muted">Current login: ${escape(state.user?.email || "Unknown")} · ${escape(state.user?.role || "No role loaded")}</p>
      </section>
    `;
  }
  const canManageUsers = can("users:manage") || isAdmin();
  const editing = state.editingUserId ? state.data.users.find(item => item.id === state.editingUserId) : null;
  return html`
    <div class="page-head">
      <div>
        <h1>User Management</h1>
        <p class="muted">Create users, assign roles, control access, and link signature profiles.</p>
      </div>
      ${canManageUsers ? `<button id="newUserForm" type="button" class="secondary">New User</button>` : ""}
    </div>
    ${canManageUsers && (state.showCreateUser || editing) ? renderUserForm(editing) : ""}
    <section class="panel sticky-list-panel">
      <div class="sticky-page-header">
        <div class="toolbar">
          <h2>Portal Users</h2>
          <div class="record-filters">
            <input id="userSearch" placeholder="Search users, email, company" value="${escape(state.userSearch)}">
            <select id="userRoleFilter">
              <option value="All">All roles</option>
              ${userRoles.map(role => `<option value="${role}" ${state.userRoleFilter === role ? "selected" : ""}>${role}</option>`).join("")}
            </select>
            <select id="userStatusFilter">
              ${["All", "Active", "Inactive"].map(status => `<option value="${status}" ${state.userStatusFilter === status ? "selected" : ""}>${status}</option>`).join("")}
            </select>
          </div>
        </div>
        ${frozenHeader(["Full Name", "Email / Username", "Role", "Company", "Position", "Assigned Jobs", "Status", "Signature", "Date Created", "Last Login", ""], "user-head")}
      </div>
      <div id="userTable"></div>
    </section>
    ${renderRoleManagementMatrix()}
  `;
}

function renderRoleManagementMatrix() {
  return html`
    <section class="panel role-matrix-panel sticky-list-panel" style="margin-top:16px">
      <div class="sticky-page-header role-matrix-header">
        <h2>User Role Management Matrix</h2>
        <p class="muted">Current page access, workflow permissions, and job-number restrictions by role.</p>
        <div class="role-matrix-columns" style="grid-template-columns:${roleMatrixColumnTemplate}">
          <div>Function / Permission</div>
          ${userRoles.map(role => `<div>${escape(role)}</div>`).join("")}
        </div>
      </div>
      <div class="table-scroll role-matrix-scroll" style="margin-top:12px">
        <table class="role-matrix-table">
          <tbody>
            ${roleCapabilityMatrix.map(row => `
              <tr style="grid-template-columns:${roleMatrixColumnTemplate}">
                <td><strong>${escape(row.label)}</strong></td>
                ${userRoles.map(role => `<td>${roleMatrixCell(row, role)}</td>`).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
      <p class="muted" style="margin-top:10px">${can("users:manage") ? "Admin can click each pill to update access. Changes are saved to the backend permission matrix." : "Permission enforcement is controlled in the backend. This matrix is view-only for your role."}</p>
    </section>
  `;
}

function roleMatrixCell(row, role) {
  if (row.jobRestriction) {
    const restriction = roleJobRestriction(role);
    const className = restriction === "No" ? "no" : "limited";
    if (!can("users:manage")) {
      return `<span class="matrix-pill ${className}">${escape(restriction)}</span>`;
    }
    return `<button class="matrix-pill matrix-toggle ${className}" type="button" data-role-matrix-role="${escape(role)}" data-role-matrix-row="${escape(row.label)}" aria-label="Change assigned job restriction for ${escape(role)}">${escape(restriction)}</button>`;
  }
  const rolePages = currentRolePermissionConfig()[role]?.pages || [];
  const rolePermissionList = rolePermissionListFor(role);
  const hasPages = row.pages ? row.pages.every(page => rolePages.includes(page)) : true;
  const hasPermissions = row.permissions ? row.permissions.every(permission => rolePermissionList.includes(permission)) : true;
  const allowed = hasPages && hasPermissions;
  if (row.clientNote && role === "Client" && allowed) {
    return `<span class="matrix-pill limited">${escape(row.clientNote)}</span>`;
  }
  const locked = role === "Admin" && (row.label === "User Management" || row.label === "Manage Users");
  const label = allowed ? "Yes" : "No";
  if (!can("users:manage") || locked) {
    return `<span class="matrix-pill ${allowed ? "yes" : "no"}" title="${locked ? "Admin user management access is locked on" : ""}">${label}</span>`;
  }
  return `<button class="matrix-pill matrix-toggle ${allowed ? "yes" : "no"}" type="button" data-role-matrix-role="${escape(role)}" data-role-matrix-row="${escape(row.label)}" aria-label="Toggle ${escape(row.label)} for ${escape(role)}">${label}</button>`;
}

function rolePermissionListFor(role) {
  return currentRolePermissionConfig()[role]?.permissions || [];
}

function renderUserForm(user = null) {
  const isEdit = Boolean(user);
  const assignedJobs = userAssignedJobs(user).join(", ");
  const selectedRole = user?.role || "Admin";
  const showAssignedJobs = roleUsesAssignedJobs(selectedRole);
  const assignedJobsRequired = roleRequiresAssignedJobs(selectedRole);
  const linkedSignature = user ? (state.data.signatories || []).find(item => item.userId === user.id && item.active !== false && item.signatureImage) : null;
  return html`
    <section class="panel" style="margin-bottom:16px">
      <div class="toolbar">
        <h2>${isEdit ? "Edit User" : "Create User"}</h2>
        ${isEdit ? `<button class="secondary" id="cancelUserForm" type="button">Cancel Edit</button>` : ""}
      </div>
      <form id="userForm" class="grid three" style="margin-top:12px">
        <label>Full Name <input name="name" required value="${escape(user?.name || "")}"></label>
        <label>Email / Username <input name="email" type="email" required value="${escape(user?.email || "")}"></label>
        <label>${isEdit ? "Reset Password" : "Password"} <input name="password" type="password" ${isEdit ? 'placeholder="Leave blank to keep current password"' : "required"}></label>
        <label>Role
          <select name="role" required data-user-role-select>
            ${userRoles.map(role => `<option value="${role}" ${user?.role === role ? "selected" : ""}>${role}</option>`).join("")}
          </select>
        </label>
        <label>Company <input name="company" value="${escape(user?.company || "")}"></label>
        <label>Position / Title <input name="position" value="${escape(user?.position || "")}"></label>
        <label>Department <input name="department" value="${escape(user?.department || "")}"></label>
        <label data-assigned-jobs-field style="${showAssignedJobs ? "" : "display:none"}">Assigned Job Numbers
          <textarea name="jobNumbers" placeholder="12270, 12600" ${showAssignedJobs ? "" : "disabled"} ${assignedJobsRequired ? "required" : ""}>${escape(showAssignedJobs ? assignedJobs : "")}</textarea>
        </label>
        <label>Status
          <select name="status">
            ${["Active", "Inactive"].map(status => `<option value="${status}" ${user?.status === status ? "selected" : ""}>${status}</option>`).join("")}
          </select>
        </label>
        <label>Signature Registered
          <input value="${user?.signatureRegistered ? "Yes" : "No"}" readonly>
        </label>
        <section class="signature-user-section" style="grid-column:1/-1">
          <h3>User Signature</h3>
          <p class="muted">Register this user's signature here so their account uses this signature for sign-off.</p>
          <div class="grid two">
            <label>Upload Signature Image
              <input id="userSignatureUpload" type="file" accept="image/png,image/jpeg">
            </label>
            <div class="signature-preview-box">
              ${linkedSignature?.signatureImage ? `<img class="signature-preview" src="${escape(linkedSignature.signatureImage)}" alt="Signature for ${escape(user.name)}">` : `<span class="muted">No signature registered</span>`}
            </div>
          </div>
          <label style="margin-top:10px">Draw Signature</label>
          <canvas id="userSignatureCanvas" class="signature-canvas" width="560" height="150"></canvas>
          <input id="userSignatureImage" name="signatureImage" type="hidden" value="">
          <div class="form-actions" style="margin-top:10px">
            <button class="secondary" id="clearUserSignatureCanvas" type="button">Clear Signature</button>
          </div>
        </section>
        <p class="muted" style="grid-column:1/-1">Assigned Job Numbers follow the User Role Management Matrix: No hides this field, Optional restricts the role only when job numbers are entered, and Required blocks saving without at least one job number.</p>
        <div class="form-actions" style="grid-column:1/-1">
          <button type="submit">${isEdit ? "Save User" : "Create User"}</button>
        </div>
        <p class="error" id="userFormError" style="grid-column:1/-1"></p>
      </form>
    </section>
  `;
}

function userAssignedJobs(user = {}) {
  user = user || {};
  if (Array.isArray(user.jobNumbers)) return user.jobNumbers;
  return String(user.jobNumber || "").split(/[\s,;]+/).map(item => item.trim()).filter(Boolean);
}

function userRows() {
  const needle = state.userSearch.toLowerCase();
  const canManageUsers = can("users:manage") || isAdmin();
  const users = (state.data.users || []).filter(user => {
    const matchesRole = state.userRoleFilter === "All" || user.role === state.userRoleFilter;
    const matchesStatus = state.userStatusFilter === "All" || (user.status || "Active") === state.userStatusFilter;
    const matchesSearch = [user.name, user.email, user.company, user.position, user.department, user.jobNumber, userAssignedJobs(user).join(" ")]
      .join(" ")
      .toLowerCase()
      .includes(needle);
    return matchesRole && matchesStatus && matchesSearch;
  });
  return html`
    <div class="table-scroll sticky-table">
      <table>
        ${colGroup([11.4, 14.2, 9.8, 10.8, 10.2, 8.4, 6.8, 7.2, 7.8, 8, 5.4])}
        <tbody>
          ${users.map(user => `
            <tr>
              <td><strong>${escape(user.name)}</strong><br><span class="muted">${escape(user.department || "")}</span></td>
              <td>${escape(user.email)}</td>
              <td>${escape(user.role)}</td>
              <td>${escape(user.company || "")}</td>
              <td>${escape(user.position || "")}</td>
              <td>${escape(userAssignedJobs(user).join(", "))}</td>
              <td><span class="badge">${escape(user.status || "Active")}</span></td>
              <td>${user.signatureRegistered ? "Yes" : "No"}</td>
              <td>${user.createdAt ? new Date(user.createdAt).toLocaleDateString() : ""}</td>
              <td>${user.lastLogin ? new Date(user.lastLogin).toLocaleString() : ""}</td>
              <td class="actions">
                ${canManageUsers ? `
                  <button class="secondary" data-edit-user="${user.id}">Edit</button>
                  <button class="secondary danger" data-deactivate-user="${user.id}" ${user.id === state.user.id && user.role === "Admin" ? "disabled" : ""}>${user.status === "Inactive" ? "Delete" : "Deactivate"}</button>
                ` : `<span class="muted">View only</span>`}
              </td>
            </tr>
          `).join("") || `<tr><td colspan="11" class="muted">No users found.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function recordJobNo(record) {
  return String(record.customFields?.plummersJobNo || record.plummersJobNo || record.project?.plummersJobNo || record.project?.projectNumber || "").trim();
}

function packageOutcome(pkg) {
  const latestComment = [...(pkg.comments || [])].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))[0];
  const status = pkg.status || "Client Review";
  let label = "For Client Review";
  if (status === "Rejected / Revision Required") label = "Rejected with Comments";
  if (status === "Client Signed") label = "Approved and Signed";
  if (status === "Final PDF Generated") label = "Approved, Signed, and Final PDF Generated";
  if (status === "Client Comments Received") label = "Client Comments Received";
  return { label, latestComment };
}

function packageIsFinalReady(pkg) {
  return ["Client Signed", "Final PDF Generated"].includes(pkg.status);
}

function renderPackageActions(pkg) {
  const isClient = state.user?.role === "Client";
  const finalReady = packageIsFinalReady(pkg);
  if (!isClient) {
    if (pkg.status === "Rejected / Revision Required" && can("package:client-review")) {
      return `
        <label class="package-action-comment">Close-out / Resubmission Note
          <input data-package-comment="${pkg.id}" placeholder="What was corrected before resubmission">
        </label>
        <button type="button" data-resubmit-package="${pkg.id}">Close Revision and Resubmit</button>
      `;
    }
    return finalReady
      ? (can("pdf:export") ? `<a class="button-link secondary" href="/api/packages/${pkg.id}/final-pdf?token=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">Final PDF</a>` : `<span class="muted">Final PDF export restricted</span>`)
      : `<span class="muted">Waiting for client review / sign-off</span>`;
  }
  if (finalReady) {
    return `<span class="muted">Final sign-off applied</span>`;
  }
  if (pkg.status === "Rejected / Revision Required") {
    return `<span class="muted">Revision request sent.</span>`;
  }
  return `
    <label class="package-action-comment">Review Comments
      <input data-package-comment="${pkg.id}" placeholder="Required for reject, optional for approval">
    </label>
    ${can("pdf:export") ? `<a class="button-link secondary" href="/api/packages/${pkg.id}/review-pdf?token=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">Client Review PDF</a>` : ""}
    ${pkg.status !== "Client Review" ? `<button type="button" class="secondary" data-start-review-package="${pkg.id}">Start Review</button>` : ""}
    <button type="button" class="secondary danger" data-reject-package="${pkg.id}">Reject / Revise</button>
    ${can("package:client-sign") ? `<button type="button" data-approve-package="${pkg.id}">Approve and Apply Client Signature</button>` : ""}
  `;
}

function renderCompilePackagePanel() {
  const isClient = state.user?.role === "Client";
  const jobNos = [...new Set([
    ...recordListItems().map(recordJobNo).filter(Boolean),
    ...(state.data.packages || []).map(item => item.plummersJobNo).filter(Boolean)
  ])].sort();
  const selectedJob = state.compileJobNo || jobNos[0] || "";
  const candidates = recordListItems().filter(record => {
    const sameJob = recordJobNo(record) === selectedJob;
    const statusOk = state.compileStatusFilter === "All" || record.status === state.compileStatusFilter;
    return sameJob && statusOk;
  });
  const itrCandidates = candidates.filter(record => !record.isItp);
  const projectControllerReviewReady = itrCandidates.some(record => record.status === "Done");
  const projectControllerApprovalReady = itrCandidates.some(record => record.status === "Supervisor Approved");
  const clientReviewReady = itrCandidates.some(record => record.status === "Project Controller Approved") || candidates.some(record => record.isItp && record.status === "Done");
  const clientUsers = (state.data.clientUsers || []).filter(item => userAssignedJobs(item).includes(selectedJob));
  const packages = (state.data.packages || [])
    .filter(item => item.plummersJobNo === selectedJob)
    .filter(item => !isClient || !packageIsFinalReady(item));
  return html`
    <section class="panel sticky-list-panel compile-panel" style="margin-bottom:16px">
      ${!isClient ? `<div class="sticky-page-header compile-sticky-header">
        <div class="toolbar">
          <div>
            <h2>Compile ITR Package</h2>
            <p class="muted">Group approved ITR records by Plummers Job No. and compile selected records into one PDF package.</p>
          </div>
        </div>
        <div class="compile-controls">
          <label>Plummers Job No.
            <select id="compileJobNo">
              <option value="">Select job number</option>
              ${jobNos.map(jobNo => `<option value="${escape(jobNo)}" ${selectedJob === jobNo ? "selected" : ""}>${escape(jobNo)}</option>`).join("")}
            </select>
          </label>
          <label>ITR Status Filter
            <select id="compileStatusFilter">
              ${compileStatuses.map(status => `<option value="${status}" ${state.compileStatusFilter === status ? "selected" : ""}>${status}</option>`).join("")}
            </select>
          </label>
          <button id="selectCompileRecords" type="button" class="secondary">Select All</button>
          ${can("itr:pc-review") && projectControllerReviewReady ? `<button id="projectControllerBulkReview" type="button" ${selectedJob && candidates.length ? "" : "disabled"}>Reviewed and Sign Off</button>` : ""}
          ${can("itr:approve") && projectControllerApprovalReady ? `<button id="qaInspectorBulkApprove" type="button" ${selectedJob && candidates.length ? "" : "disabled"}>Project Controller Sign Off</button>` : ""}
          ${can("package:compile") ? `<button id="compilePdf" type="button" ${selectedJob && candidates.length ? "" : "disabled"}>Compile to PDF</button>` : ""}
        </div>
        ${can("package:client-review") && clientReviewReady ? `<div class="client-review-controls">
          <label>Client User Assigned to Job
            <select id="clientReviewUser">
              <option value="">Select client user assigned to ${escape(selectedJob || "this job")}</option>
              ${clientUsers.map(item => `<option value="${item.id}" ${item.signatureRegistered ? "" : "disabled"}>${escape(item.name)} - ${escape(item.company || "Client")} ${item.signatureRegistered ? "" : "(signature required)"}</option>`).join("")}
            </select>
          </label>
          <label>Client Review Comments
            <input id="clientReviewComment" placeholder="Optional review or rejection comment">
          </label>
          <button id="generateClientReviewPackage" type="button" class="secondary" ${selectedJob && candidates.length ? "" : "disabled"}>Generate Client Review Package</button>
        </div>` : can("package:client-review") ? `<p class="muted">Only Project Controller Approved records can be sent for Client Review.</p>` : ""}
        ${frozenHeader(["Include", "Order", "ITR Document No.", "ITR Title", "Category", "Status", "Plummers Job No."], "compile-head")}
      </div>
      <div id="compileTable" style="margin-top:12px">${compileRows(candidates)}</div>` : ""}
      <div class="client-package-list">
        <h3>Client Review Packages</h3>
        ${packages.map(pkg => `
          <div class="client-package-card">
            <div>
              ${(() => {
                const outcome = packageOutcome(pkg);
                return `
                  <div class="package-status-line">
                    <span class="badge ${statusClass(pkg.status)}">${escape(outcome.label)}</span>
                    <strong>${escape(pkg.status)}</strong>
                  </div>
                  ${outcome.latestComment ? `<div class="package-comment"><strong>Latest comment:</strong> ${escape(outcome.latestComment.comment)} <span class="muted">- ${escape(outcome.latestComment.byName || "Client")} · ${new Date(outcome.latestComment.at).toLocaleString()}</span></div>` : ""}
                `;
              })()}
              <div class="muted">${escape(pkg.clientUser?.name || pkg.clientSignatory?.fullName || "No client assigned")} · ${escape(pkg.recordIds?.length || 0)} ITRs${pkg.itpIds?.length ? ` · ${escape(pkg.itpIds.length)} ITP` : ""} · ${new Date(pkg.createdAt).toLocaleString()}</div>
              ${pkg.finalSignedAt ? `<div class="muted">Signed: ${new Date(pkg.finalSignedAt).toLocaleString()}</div>` : ""}
              ${(pkg.comments || []).map(comment => `<p class="package-comment"><strong>${escape(comment.byName)}:</strong> ${escape(comment.comment)} <span class="muted">${new Date(comment.at).toLocaleString()}</span></p>`).join("")}
            </div>
            <div class="actions">
              ${renderPackageActions(pkg)}
              ${state.user.role === "Admin" ? `<button class="secondary danger" data-delete-package="${pkg.id}">Delete Package</button>` : ""}
            </div>
          </div>
        `).join("") || `<p class="muted">No client review packages generated for this job yet.</p>`}
      </div>
    </section>
  `;
}

function compileRows(records) {
  return html`
    <div class="table-scroll sticky-table compile-table">
      <table>
        ${colGroup([9.1, 9.1, 17, 22.7, 13.6, 11.4, 17])}
        <tbody>
          ${records.map((record, index) => `
            <tr>
              <td><input class="compile-record" data-record-id="${record.id}" type="checkbox" ${record.status === "Project Controller Approved" || (record.isItp && record.status === "Done") ? "checked" : ""}></td>
              <td><input class="compile-order" data-record-id="${record.id}" type="number" min="1" value="${index + 1}"></td>
              <td>${escape(record.documentNumber)}</td>
              <td>${escape(record.title)}</td>
              <td>${escape(record.category)}</td>
              <td><span class="badge ${statusClass(record.status)}">${escape(record.status)}</span></td>
              <td>${escape(recordJobNo(record))}</td>
            </tr>
          `).join("") || `<tr><td colspan="7" class="muted">No records found for this job number and status filter.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function recordRows(filter = "") {
  const needle = filter.toLowerCase();
  const records = recordListItems().filter(record => {
    const matchesCategory = record.category === state.selectedCategory;
    const matchesStatus = state.recordStatusFilter === "All" || record.status === state.recordStatusFilter;
    const matchesSearch = JSON.stringify(record).toLowerCase().includes(needle);
    return matchesCategory && matchesStatus && matchesSearch;
  });
  return html`
    <div class="table-scroll sticky-table">
      <table>
        ${colGroup([10.5, 17.7, 10.4, 12.5, 9.4, 11.5, 9.4, 18.6])}
        <tbody>
          ${records.map(record => `
            <tr>
              <td><strong>${escape(record.documentNumber)}</strong></td>
              <td>${escape(record.title)}</td>
              <td>${escape(record.category)}</td>
              <td>${escape(record.project?.projectNumber)}</td>
              <td><span class="badge ${statusClass(record.status)}">${escape(record.status)}</span></td>
              <td>${escape(record.createdByName)}</td>
              <td>${new Date(record.createdAt).toLocaleDateString()}</td>
              <td class="actions">
                ${record.isItp ? `
                  <button data-open-itp-record="${record.itpId}">View / Edit</button>
                  ${can("pdf:export") ? `<a class="button-link secondary" href="/api/itps/${record.itpId}/pdf?token=${encodeURIComponent(state.token)}" target="_blank" rel="noopener">PDF</a>` : ""}
                  ${state.user.role === "Admin" ? `<button class="secondary danger" data-delete-itp-record="${record.itpId}">Delete</button>` : ""}
                ` : `
                  <button data-open-record="${record.id}">View / Edit</button>
                  ${can("pdf:export") ? `<button class="secondary" data-export-record="${record.id}">PDF</button>` : ""}
                  ${state.user.role === "Admin" ? `<button class="secondary danger" data-delete-record="${record.id}">Delete</button>` : ""}
                `}
              </td>
            </tr>
          `).join("") || `<tr><td colspan="8" class="muted">No ${escape(state.selectedCategory)} records found.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;
}

function renderCreateRecordForm() {
  const selectedTemplate = state.data.templates.find(template => template.id === state.createTemplateId);
  const selectedProject = state.data.projects.find(project => project.id === state.createProjectId);
  const recordCategory = selectedProject?.category || state.selectedCategory;
  const availableTemplates = state.data.templates.filter(template => template.category === recordCategory);
  return html`
    <section class="panel" style="margin-bottom:16px">
      <div class="toolbar">
        <h2>Create New ITR Record</h2>
        <button class="secondary" id="cancelCreateRecord" type="button">Cancel</button>
      </div>
      <form id="createRecordForm" class="grid three create-record-form" style="margin-top:12px">
        <label>Project Number
          <select name="projectId" required>
            <option value="">Select project</option>
            ${state.data.projects.filter(project => project.category === recordCategory).map(project => `<option value="${project.id}" ${state.createProjectId === project.id ? "selected" : ""}>${escape(project.projectNumber)} - ${escape(project.clientName)}</option>`).join("")}
          </select>
        </label>
        <div class="field-label">ITR Template / Title
          <div id="createRecordTemplate" class="template-dropdown" data-template-picker>
            <button type="button" class="template-dropdown-toggle secondary" data-template-dropdown-toggle>
              <span data-template-summary>${state.createTemplateId ? escape(selectedTemplate?.name || "1 template selected") : "Select ITR template(s)"}</span>
              <span aria-hidden="true">▾</span>
            </button>
            <div class="template-dropdown-menu" data-template-dropdown-menu>
              ${availableTemplates.map(template => `
                <div class="template-choice">
                  <label>
                    <input type="checkbox" name="templateIds" value="${template.id}" ${state.createTemplateId === template.id ? "checked" : ""}>
                    <span>${escape(template.name)}</span>
                  </label>
                  <label class="template-qty">Qty
                    <input type="number" min="1" max="50" value="${state.createTemplateId === template.id ? "1" : "1"}" data-template-qty="${template.id}">
                  </label>
                </div>
              `).join("") || `<p class="muted">No templates available for this category.</p>`}
            </div>
          </div>
          <span class="muted">Tick one or more templates and set quantity if you need duplicates.</span>
        </div>
        <label>Inherited Category
          <input id="inheritedCategory" value="${escape(selectedTemplate?.category || recordCategory || "")}" readonly placeholder="Select a template">
        </label>
        <div class="form-actions" style="grid-column:1/-1">
          ${can("itp:write") ? `<button type="button" class="secondary" id="generateCreateRecordItp">Generate ITP</button>` : ""}
          <button>Create Selected ITR Record(s)</button>
        </div>
      </form>
    </section>
  `;
}

function bindTemplates() {
  if (state.selectedTemplate) {
    const template = state.data.templates.find(item => item.id === state.selectedTemplate);
    const back = document.querySelector("#backToTemplates");
    if (back) {
      back.addEventListener("click", () => {
        state.selectedTemplate = null;
        render();
      });
    }
    const recordButton = document.querySelector("#templateRecordButton");
    if (recordButton) {
      recordButton.addEventListener("click", () => {
        state.createTemplateId = template.id;
        state.selectedCategory = template.category;
        state.showCreateRecord = true;
        state.selectedTemplate = null;
        state.view = "records";
        render();
      });
    }
    bindTemplateForm(template);
    return;
  }

  const table = document.querySelector("#templateTable");
  const search = document.querySelector("#templateSearch");
  table.innerHTML = templateRows();
  document.querySelectorAll("[data-template-category]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedTemplateCategory = button.dataset.templateCategory;
      render();
    });
  });
  const showCreate = document.querySelector("#showCreateTemplate");
  if (showCreate) {
    showCreate.addEventListener("click", () => {
      state.showCreateTemplate = true;
      render();
    });
  }
  const cancelCreate = document.querySelector("#cancelCreateTemplate");
  if (cancelCreate) {
    cancelCreate.addEventListener("click", () => {
      state.showCreateTemplate = false;
      render();
    });
  }
  const createForm = document.querySelector("#templateCreateForm");
  if (createForm) bindTemplateForm();
  search.addEventListener("input", () => {
    table.innerHTML = templateRows(search.value);
    bindTemplateTableButtons();
  });
  bindTemplateTableButtons();
  bindBlankTemplatePackage();
}

function bindBlankTemplatePackage() {
  const selectedBlankTemplateIds = () => [...document.querySelectorAll(".blank-template-select")]
    .filter(input => input.checked)
    .flatMap(input => {
      const qty = Number(document.querySelector(`.blank-template-qty[data-template-id="${CSS.escape(input.dataset.templateId)}"]`)?.value || 1);
      return Array.from({ length: Math.max(1, qty || 1) }, () => input.dataset.templateId);
    });
  const selectAll = document.querySelector("#selectBlankTemplates");
  if (selectAll) {
    selectAll.addEventListener("click", () => {
      document.querySelectorAll(".blank-template-select").forEach(input => {
        input.checked = true;
      });
    });
  }
  const exportButton = document.querySelector("#exportBlankTemplatePackage");
  if (exportButton) {
    exportButton.addEventListener("click", async () => {
      const projectId = document.querySelector("#blankTemplateProject")?.value || "";
      if (!projectId) return window.alert("Select a project/job for the PDF header.");
      const templateIds = selectedBlankTemplateIds();
      if (!templateIds.length) return window.alert("Select at least one blank ITR template.");
      await downloadPdf(
        "/api/templates/blank-package",
        { projectId, templateIds },
        `Blank-ITR-Approval-Package-${state.selectedTemplateCategory.replace(/[^a-z0-9]+/gi, "-")}.pdf`
      );
    });
  }
}

function bindTemplateTableButtons() {
  document.querySelectorAll("[data-open-template]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedTemplate = button.dataset.openTemplate;
      render();
    });
  });
  document.querySelectorAll("[data-template-record]").forEach(button => {
    button.addEventListener("click", () => {
      const template = state.data.templates.find(item => item.id === button.dataset.templateRecord);
      state.createTemplateId = template.id;
      state.selectedCategory = template.category;
      state.showCreateRecord = true;
      state.view = "records";
      render();
    });
  });
}

function bindTemplateForm(template = null) {
  const form = document.querySelector(template ? "#templateEditForm" : "#templateCreateForm");
  if (!form) return;
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const saved = await api(template ? `/api/templates/${template.id}` : "/api/templates", {
      method: template ? "PUT" : "POST",
      body: JSON.stringify(values)
    });
    await loadData();
    state.selectedTemplateCategory = saved.category;
    state.selectedTemplate = template ? saved.id : null;
    state.showCreateTemplate = false;
    render();
  });
}

function bindRecords() {
  if (state.selectedItp) return bindItpEditor();
  if (state.selectedRecord) return bindRecordEditor();
  const table = document.querySelector("#recordTable");
  const search = document.querySelector("#recordSearch");
  const statusFilter = document.querySelector("#statusFilter");
  if (!table || !search || !statusFilter) {
    bindCompilePackage();
    bindRecordTableButtons();
    return;
  }
  const renderRecordTable = value => {
    table.innerHTML = state.user?.role === "Client" ? clientRecordMonitorRows(value) : recordRows(value);
  };
  renderRecordTable();
  document.querySelectorAll("[data-category]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedCategory = button.dataset.category;
      render();
    });
  });
  const showCreate = document.querySelector("#showCreateRecord");
  if (showCreate) {
    showCreate.addEventListener("click", () => {
      state.showCreateRecord = true;
      render();
    });
  }
  const cancelCreate = document.querySelector("#cancelCreateRecord");
  if (cancelCreate) {
    cancelCreate.addEventListener("click", () => {
      state.showCreateRecord = false;
      state.createProjectId = "";
      render();
    });
  }
  const createForm = document.querySelector("#createRecordForm");
  if (createForm) {
    const templatePicker = document.querySelector("#createRecordTemplate");
    const inheritedCategory = document.querySelector("#inheritedCategory");
    const selectedCreateRecordTemplateIds = () => [...createForm.querySelectorAll('input[name="templateIds"]:checked')].flatMap(input => {
      const qty = Number(createForm.querySelector(`[data-template-qty="${CSS.escape(input.value)}"]`)?.value || 1);
      return Array.from({ length: Math.max(1, qty || 1) }, () => input.value);
    });
    if (templatePicker && inheritedCategory) {
      const updateTemplatePicker = () => {
        const selectedIds = [...templatePicker.querySelectorAll('input[name="templateIds"]:checked')].map(input => input.value).filter(Boolean);
        const selectedTemplates = selectedIds.map(id => state.data.templates.find(item => item.id === id)).filter(Boolean);
        const categories = [...new Set(selectedTemplates.map(template => template.category).filter(Boolean))];
        inheritedCategory.value = categories.join(", ") || "";
        const total = selectedIds.reduce((sum, id) => {
          const qty = Number(templatePicker.querySelector(`[data-template-qty="${CSS.escape(id)}"]`)?.value || 1);
          return sum + Math.max(1, qty || 1);
        }, 0);
        const summary = templatePicker.querySelector("[data-template-summary]");
        if (summary) {
          summary.textContent = total
            ? `${selectedTemplates.length} template${selectedTemplates.length === 1 ? "" : "s"} selected · ${total} ITR record${total === 1 ? "" : "s"}`
            : "Select ITR template(s)";
        }
      };
      templatePicker.querySelector("[data-template-dropdown-toggle]")?.addEventListener("click", () => {
        templatePicker.classList.toggle("open");
      });
      templatePicker.addEventListener("change", updateTemplatePicker);
      templatePicker.addEventListener("input", event => {
        if (event.target.matches("[data-template-qty]")) updateTemplatePicker();
      });
      document.addEventListener("click", event => {
        if (!templatePicker.contains(event.target)) {
          templatePicker.classList.remove("open");
        }
      });
      updateTemplatePicker();
    }
    document.querySelector("#generateCreateRecordItp")?.addEventListener("click", async () => {
      const values = Object.fromEntries(new FormData(createForm).entries());
      if (!values.projectId) return window.alert("Select a project/job for the ITP header.");
      const templateIds = selectedCreateRecordTemplateIds();
      if (!templateIds.length) return window.alert("Select at least one ITR template.");
      try {
        const itp = await api(`/api/projects/${values.projectId}/itp`, {
          method: "POST",
          body: JSON.stringify({ templateIds })
        });
        await loadData();
        state.view = "records";
        state.selectedCategory = itp.category || state.selectedCategory;
        state.selectedItp = itp.id;
        state.showCreateRecord = false;
        state.createProjectId = "";
        state.createTemplateId = "";
        state.message = "ITP generated from selected ITR templates.";
        render();
      } catch (error) {
        window.alert(error.message);
      }
    });
    createForm.addEventListener("submit", async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(createForm).entries());
      const templateIds = selectedCreateRecordTemplateIds();
      if (!templateIds.length) return window.alert("Select at least one ITR template.");
      values.templateIds = templateIds;
      const result = await api("/api/records", {
        method: "POST",
        body: JSON.stringify(values)
      });
      await loadData();
      const records = Array.isArray(result.records) ? result.records : [result];
      state.selectedCategory = records[0]?.category || state.selectedCategory;
      state.selectedRecord = records.length === 1 ? records[0]?.id : null;
      state.showCreateRecord = false;
      state.createProjectId = "";
      state.createTemplateId = "";
      state.message = `${records.length} ITR record${records.length === 1 ? "" : "s"} created.`;
      render();
    });
  }
  bindCompilePackage();
  search.addEventListener("input", () => {
    renderRecordTable(search.value);
    bindRecordTableButtons();
  });
  statusFilter.addEventListener("change", () => {
    state.recordStatusFilter = statusFilter.value;
    renderRecordTable(search.value);
    bindRecordTableButtons();
  });
  bindRecordTableButtons();
}

function bindSignatures() {
  const form = document.querySelector("#signatureProfileForm");
  document.querySelectorAll("[data-delete-signatory]").forEach(button => {
    button.addEventListener("click", async () => {
      const signatory = (state.data.signatories || []).find(item => item.id === button.dataset.deleteSignatory);
      if (!window.confirm(`Delete registered signature for ${signatory?.fullName || "this user"}? Existing ITR records keep their saved signature snapshots.`)) return;
      await api(`/api/signatories/${button.dataset.deleteSignatory}`, { method: "DELETE" });
      await loadData();
      state.message = "Signature profile deleted.";
      render();
    });
  });
  if (!form) return;
  const canvas = document.querySelector("#signatureCanvas");
  const hidden = document.querySelector("#signatureImage");
  const ctx = canvas.getContext("2d");
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#111827";
  let drawing = false;
  let hasDrawing = false;
  const point = event => {
    const rect = canvas.getBoundingClientRect();
    const touch = event.touches?.[0];
    return {
      x: (touch?.clientX ?? event.clientX) - rect.left,
      y: (touch?.clientY ?? event.clientY) - rect.top
    };
  };
  const start = event => {
    event.preventDefault();
    drawing = true;
    hasDrawing = true;
    const p = point(event);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = event => {
    if (!drawing) return;
    event.preventDefault();
    const p = point(event);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const end = () => {
    drawing = false;
    if (hasDrawing) hidden.value = canvas.toDataURL("image/png");
  };
  canvas.addEventListener("mousedown", start);
  canvas.addEventListener("mousemove", move);
  window.addEventListener("mouseup", end);
  canvas.addEventListener("touchstart", start, { passive: false });
  canvas.addEventListener("touchmove", move, { passive: false });
  canvas.addEventListener("touchend", end);
  document.querySelector("#clearSignatureCanvas").addEventListener("click", () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hidden.value = "";
    hasDrawing = false;
  });
  document.querySelector("#signatureUpload").addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        hidden.value = canvas.toDataURL("image/png");
        hasDrawing = true;
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (hasDrawing && !hidden.value) hidden.value = canvas.toDataURL("image/png");
    const values = Object.fromEntries(new FormData(form).entries());
    await api("/api/signatories", { method: "POST", body: JSON.stringify(values) });
    await loadData();
    state.message = "Signature profile saved.";
    render();
  });
}

function bindUsers() {
  const table = document.querySelector("#userTable");
  if (!table) return;
  table.innerHTML = userRows();
  const cancel = document.querySelector("#cancelUserForm");
  if (cancel) {
    cancel.addEventListener("click", () => {
      state.editingUserId = "";
      render();
    });
  }
  const newUser = document.querySelector("#newUserForm");
  if (newUser) {
    newUser.addEventListener("click", () => {
      state.editingUserId = "";
      state.showCreateUser = true;
      state.message = "";
      render();
    });
  }
  const search = document.querySelector("#userSearch");
  const roleFilter = document.querySelector("#userRoleFilter");
  const statusFilter = document.querySelector("#userStatusFilter");
  const refreshRows = () => {
    state.userSearch = search?.value || "";
    state.userRoleFilter = roleFilter?.value || "All";
    state.userStatusFilter = statusFilter?.value || "All";
    table.innerHTML = userRows();
    bindUserRowButtons();
  };
  if (search) search.addEventListener("input", refreshRows);
  if (roleFilter) roleFilter.addEventListener("change", refreshRows);
  if (statusFilter) statusFilter.addEventListener("change", refreshRows);
  const form = document.querySelector("#userForm");
  if (form) {
    const roleSelect = form.querySelector("[data-user-role-select]");
    const assignedJobsField = form.querySelector("[data-assigned-jobs-field]");
    const assignedJobsInput = form.querySelector('[name="jobNumbers"]');
    const syncAssignedJobsField = (clearValue = false) => {
      const usesAssignedJobs = roleUsesAssignedJobs(roleSelect?.value || "");
      if (assignedJobsField) assignedJobsField.style.display = usesAssignedJobs ? "" : "none";
      if (assignedJobsInput) {
        assignedJobsInput.disabled = !usesAssignedJobs;
        assignedJobsInput.required = roleRequiresAssignedJobs(roleSelect?.value || "");
        if (!usesAssignedJobs && clearValue) assignedJobsInput.value = "";
      }
    };
    if (roleSelect) {
      roleSelect.addEventListener("change", () => syncAssignedJobsField(true));
      syncAssignedJobsField(false);
    }
    bindUserSignatureControls();
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const values = Object.fromEntries(new FormData(form).entries());
      if (roleUsesAssignedJobs(values.role)) {
        values.assignedJobNumbers = values.jobNumbers || "";
      } else {
        values.jobNumbers = "";
        values.assignedJobNumbers = "";
      }
      const editing = state.editingUserId;
      const errorBox = document.querySelector("#userFormError");
      if (errorBox) errorBox.textContent = "";
      try {
        await api(editing ? `/api/users/${editing}` : "/api/users", {
          method: editing ? "PUT" : "POST",
          body: JSON.stringify(values)
        });
        await loadData();
        state.showCreateUser = false;
        state.editingUserId = "";
        state.message = editing ? "User updated." : "User created.";
        render();
      } catch (error) {
        if (errorBox) errorBox.textContent = error.message;
      }
    });
  }
  bindUserRowButtons();
  bindRoleMatrixControls();
}

function cloneRolePermissionConfig() {
  return JSON.parse(JSON.stringify(currentRolePermissionConfig()));
}

async function saveRolePermissionConfig(nextConfig) {
  const saved = await api("/api/role-permissions", {
    method: "PUT",
    body: JSON.stringify({ rolePermissions: nextConfig })
  });
  state.data.rolePermissions = saved;
  const me = await api("/api/me");
  state.user = me.user;
  state.permissions = me.permissions || [];
  localStorage.setItem("itrUser", JSON.stringify(state.user));
  localStorage.setItem("itrPermissions", JSON.stringify(state.permissions));
  if (state.user?.role && saved[state.user.role]) {
    state.permissions = [
      ...new Set([
        ...(saved[state.user.role].permissions || []),
        ...(saved[state.user.role].pages || []).map(page => `page:${page}`)
      ])
    ];
    localStorage.setItem("itrPermissions", JSON.stringify(state.permissions));
  }
}

function bindRoleMatrixControls() {
  document.querySelectorAll("[data-role-matrix-role]").forEach(button => {
    button.addEventListener("click", async () => {
      const role = button.dataset.roleMatrixRole;
      const row = roleCapabilityMatrix.find(item => item.label === button.dataset.roleMatrixRow);
      if (!role || !row) return;
      const nextConfig = cloneRolePermissionConfig();
      nextConfig[role] = nextConfig[role] || { pages: [], permissions: [] };
      if (row.jobRestriction) {
        const sequence = ["No", "Optional", "Required"];
        const current = roleJobRestriction(role);
        nextConfig[role].jobRestriction = sequence[(sequence.indexOf(current) + 1) % sequence.length];
        button.disabled = true;
        try {
          await saveRolePermissionConfig(nextConfig);
          state.message = `Assigned job restriction updated for ${role}.`;
          render();
        } catch (error) {
          state.message = error.message;
          render();
        }
        return;
      }
      const pages = new Set(nextConfig[role].pages || []);
      const permissions = new Set(nextConfig[role].permissions || []);
      const currentlyAllowed = row.pages
        ? row.pages.every(page => pages.has(page))
        : row.permissions?.every(permission => permissions.has(permission));
      const apply = (set, values, add) => values.forEach(value => add ? set.add(value) : set.delete(value));
      apply(pages, row.pages || [], !currentlyAllowed);
      apply(permissions, row.permissions || [], !currentlyAllowed);
      if (role === "Admin") {
        pages.add("users");
        permissions.add("users:manage");
        permissions.add("view");
      }
      nextConfig[role].pages = [...pages];
      nextConfig[role].permissions = [...permissions];
      button.disabled = true;
      try {
        await saveRolePermissionConfig(nextConfig);
        state.message = `Role matrix updated for ${role}.`;
        render();
      } catch (error) {
        state.message = error.message;
        render();
      }
    });
  });
}

function bindUserSignatureControls() {
  const canvas = document.querySelector("#userSignatureCanvas");
  const hidden = document.querySelector("#userSignatureImage");
  const upload = document.querySelector("#userSignatureUpload");
  const clear = document.querySelector("#clearUserSignatureCanvas");
  if (!canvas || !hidden) return;
  const preview = canvas.closest(".signature-user-section")?.querySelector(".signature-preview-box");
  const ctx = canvas.getContext("2d");
  ctx.lineWidth = 2.5;
  ctx.lineCap = "round";
  ctx.strokeStyle = "#111827";
  let drawing = false;
  let hasDrawing = false;
  const point = event => {
    const rect = canvas.getBoundingClientRect();
    const touch = event.touches?.[0];
    return {
      x: (touch?.clientX ?? event.clientX) - rect.left,
      y: (touch?.clientY ?? event.clientY) - rect.top
    };
  };
  const updatePreview = () => {
    hidden.value = canvas.toDataURL("image/png");
    if (preview) preview.innerHTML = `<img class="signature-preview" src="${hidden.value}" alt="User signature">`;
  };
  const start = event => {
    event.preventDefault();
    drawing = true;
    hasDrawing = true;
    const p = point(event);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };
  const move = event => {
    if (!drawing) return;
    event.preventDefault();
    const p = point(event);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };
  const end = () => {
    if (!drawing) return;
    drawing = false;
    if (hasDrawing) updatePreview();
  };
  canvas.addEventListener("mousedown", start);
  canvas.addEventListener("mousemove", move);
  window.addEventListener("mouseup", end);
  canvas.addEventListener("touchstart", start, { passive: false });
  canvas.addEventListener("touchmove", move, { passive: false });
  canvas.addEventListener("touchend", end);
  clear?.addEventListener("click", () => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    hidden.value = "";
    hasDrawing = false;
    if (preview) preview.innerHTML = `<span class="muted">No new signature selected</span>`;
  });
  upload?.addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
        const w = image.width * scale;
        const h = image.height * scale;
        ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        hasDrawing = true;
        updatePreview();
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function bindUserRowButtons() {
  document.querySelectorAll("[data-edit-user]").forEach(button => {
    button.addEventListener("click", () => {
      state.editingUserId = button.dataset.editUser;
      state.showCreateUser = false;
      render();
    });
  });
  document.querySelectorAll("[data-deactivate-user]").forEach(button => {
    button.addEventListener("click", async () => {
      const user = (state.data.users || []).find(item => item.id === button.dataset.deactivateUser);
      const deleting = user?.status === "Inactive";
      const message = deleting
        ? `Permanently delete inactive user ${user?.name || ""}?`
        : `Deactivate user ${user?.name || ""}? They will no longer be able to log in.`;
      if (!window.confirm(message)) return;
      await api(`/api/users/${button.dataset.deactivateUser}`, { method: "DELETE" });
      await loadData();
      state.message = deleting ? "User deleted." : "User deactivated.";
      render();
    });
  });
}

function bindCompilePackage() {
  const jobSelect = document.querySelector("#compileJobNo");
  if (jobSelect) {
    jobSelect.addEventListener("change", () => {
      state.compileJobNo = jobSelect.value;
      render();
    });
    if (!state.compileJobNo && jobSelect.value) state.compileJobNo = jobSelect.value;
  }
  const statusFilter = document.querySelector("#compileStatusFilter");
  if (statusFilter) {
    statusFilter.addEventListener("change", () => {
      state.compileStatusFilter = statusFilter.value;
      render();
    });
  }
  const selectAll = document.querySelector("#selectCompileRecords");
  if (selectAll) {
    selectAll.addEventListener("click", () => {
      document.querySelectorAll(".compile-record").forEach(input => {
        input.checked = true;
      });
    });
  }
  const compile = document.querySelector("#compilePdf");
  if (compile) {
    compile.addEventListener("click", async () => {
      const selected = selectedCompileRecordIds();
      if (!selected.length) return;
      await downloadPdf(
        "/api/records/compile",
        { recordIds: selected },
        `ITR-Package-${state.compileJobNo || "Job"}.pdf`
      );
    });
  }
  const projectControllerBulkReview = document.querySelector("#projectControllerBulkReview");
  if (projectControllerBulkReview) {
    projectControllerBulkReview.addEventListener("click", async () => {
      const selected = selectedCompileRecordIds().filter(id => !id.startsWith("itp:"));
      if (!selected.length) return window.alert("Select at least one Done ITR record.");
      const currentSignature = registeredSignatureForCurrentUser();
      if (!currentSignature) {
        return window.alert("Registered signature required. Please register a signature profile matching your user name or email before using Supervisor Reviewed and Sign Off.");
      }
      const selectedRecords = selected.map(id => state.data.records.find(record => record.id === id)).filter(Boolean);
      if (selectedRecords.some(record => record.status !== "Done")) {
        return window.alert("Only Done ITR records can be reviewed and signed off by Supervisor.");
      }
      const unsignedTesterRecords = selectedRecords.filter(record => !(record.signOff?.testedBy?.name || record.fields?.testedBy || record.signatures?.testedBy));
      if (unsignedTesterRecords.length) {
        return window.alert("Only ITR records with Tester sign-off can be reviewed and signed off.");
      }
      const confirmed = window.confirm(`Apply Supervisor review/sign-off to ${selected.length} selected ITR record${selected.length === 1 ? "" : "s"} using registered signature for ${currentSignature.fullName}?`);
      if (!confirmed) return;
      const result = await api("/api/records/project-controller-review", {
        method: "POST",
        body: JSON.stringify({ recordIds: selected })
      });
      await loadData();
      state.compileStatusFilter = "All";
      state.message = `${result.updated || selected.length} ITR record${(result.updated || selected.length) === 1 ? "" : "s"} reviewed and signed off by Supervisor.`;
      render();
    });
  }
  const qaInspectorBulkApprove = document.querySelector("#qaInspectorBulkApprove");
  if (qaInspectorBulkApprove) {
    qaInspectorBulkApprove.addEventListener("click", async () => {
      const selected = selectedCompileRecordIds().filter(id => !id.startsWith("itp:"));
      if (!selected.length) return window.alert("Select at least one Supervisor Approved ITR record.");
      const currentSignature = registeredSignatureForCurrentUser();
      if (!currentSignature) {
        return window.alert("Registered signature required. Please register a signature profile matching your user name or email before using Project Controller Sign Off.");
      }
      const selectedRecords = selected.map(id => state.data.records.find(record => record.id === id)).filter(Boolean);
      if (selectedRecords.some(record => record.status !== "Supervisor Approved")) {
        return window.alert("Only Supervisor Approved ITR records can be approved and signed off by Project Controller.");
      }
      const confirmed = window.confirm(`Apply Project Controller approval/sign-off to ${selected.length} selected ITR record${selected.length === 1 ? "" : "s"} using registered signature for ${currentSignature.fullName}?`);
      if (!confirmed) return;
      const result = await api("/api/records/qa-inspector-approve", {
        method: "POST",
        body: JSON.stringify({ recordIds: selected })
      });
      await loadData();
      state.compileStatusFilter = "All";
      state.message = `${result.updated || selected.length} ITR record${(result.updated || selected.length) === 1 ? "" : "s"} approved and signed off by Project Controller.`;
      render();
    });
  }
  const generateReview = document.querySelector("#generateClientReviewPackage");
  if (generateReview) {
    generateReview.addEventListener("click", async () => {
      const selected = selectedCompileRecordIds();
      const clientUserId = document.querySelector("#clientReviewUser")?.value || "";
      if (!selected.length) return window.alert("Select at least one ITR record.");
      const selectedRecords = selected.filter(id => !id.startsWith("itp:")).map(id => state.data.records.find(record => record.id === id)).filter(Boolean);
      const selectedItps = selected.filter(id => id.startsWith("itp:")).map(id => state.data.itps.find(itp => `itp:${itp.id}` === id)).filter(Boolean);
      if (selectedRecords.some(record => record.status !== "Project Controller Approved")) {
        return window.alert("Only Project Controller Approved records can be sent for Client Review.");
      }
      if (selectedItps.some(itp => itp.status !== "Done")) {
        return window.alert("Only Done ITPs can be sent for Client Review.");
      }
      if (!clientUserId) return window.alert("Select a Client user assigned to this job with a registered signature.");
      const pkg = await api("/api/packages/client-review", {
        method: "POST",
        body: JSON.stringify({ recordIds: selected, clientUserId })
      });
      await loadData();
      state.message = "Client review package generated.";
      render();
      window.open(`/api/packages/${pkg.id}/review-pdf?token=${encodeURIComponent(state.token)}`, "_blank");
    });
  }
  document.querySelectorAll("[data-review-pdf-package]").forEach(button => {
    button.addEventListener("click", () => window.open(`/api/packages/${button.dataset.reviewPdfPackage}/review-pdf?token=${encodeURIComponent(state.token)}`, "_blank"));
  });
  document.querySelectorAll("[data-final-pdf-package]").forEach(button => {
    button.addEventListener("click", () => window.open(`/api/packages/${button.dataset.finalPdfPackage}/final-pdf?token=${encodeURIComponent(state.token)}`, "_blank"));
  });
  document.querySelectorAll("[data-start-review-package]").forEach(button => {
    button.addEventListener("click", async () => {
      try {
        await api(`/api/packages/${button.dataset.startReviewPackage}/start-review`, { method: "POST", body: JSON.stringify({}) });
        await loadData();
        state.message = "Package marked under client review.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
        window.alert(error.message);
      }
    });
  });
  document.querySelectorAll("[data-reject-package]").forEach(button => {
    button.addEventListener("click", async () => {
      const packageId = button.dataset.rejectPackage;
      const comment = document.querySelector(`[data-package-comment="${packageId}"]`)?.value || window.prompt("Client review comment / revision request") || "";
      if (!comment.trim()) return window.alert("Please add a review comment before rejecting or requesting revision.");
      try {
        await api(`/api/packages/${packageId}/reject`, { method: "POST", body: JSON.stringify({ comment }) });
        await loadData();
        state.message = "Client comments saved and package rejected for revision.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
        window.alert(error.message);
      }
    });
  });
  document.querySelectorAll("[data-approve-package]").forEach(button => {
    button.addEventListener("click", async () => {
      const packageId = button.dataset.approvePackage;
      const comment = document.querySelector(`[data-package-comment="${packageId}"]`)?.value || "";
      const confirmed = window.confirm("You are about to apply your registered signature to all selected ITR records in this package. Do you confirm final approval and sign-off?");
      if (!confirmed) return;
      try {
        await api(`/api/packages/${packageId}/approve`, { method: "POST", body: JSON.stringify({ confirm: true, comment }) });
        await loadData();
        state.message = "Client signature applied and final package signed.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
        window.alert(error.message);
      }
    });
  });
  document.querySelectorAll("[data-resubmit-package]").forEach(button => {
    button.addEventListener("click", async () => {
      const packageId = button.dataset.resubmitPackage;
      const comment = document.querySelector(`[data-package-comment="${packageId}"]`)?.value || "";
      const confirmed = window.confirm("Close the client revision request and resubmit this package for client review/sign-off?");
      if (!confirmed) return;
      try {
        await api(`/api/packages/${packageId}/resubmit`, { method: "POST", body: JSON.stringify({ comment }) });
        await loadData();
        state.message = "Revision closed and package resubmitted for client review.";
        render();
      } catch (error) {
        state.message = error.message;
        render();
        window.alert(error.message);
      }
    });
  });
  document.querySelectorAll("[data-delete-package]").forEach(button => {
    button.addEventListener("click", async () => {
      const pkg = (state.data.packages || []).find(item => item.id === button.dataset.deletePackage);
      if (!window.confirm(`Delete client review package for Job ${pkg?.plummersJobNo || ""}? Included ITR records and saved signatures will be retained.`)) return;
      await api(`/api/packages/${button.dataset.deletePackage}`, { method: "DELETE" });
      await loadData();
      state.message = "Client review package deleted.";
      render();
    });
  });
}

function selectedCompileRecordIds() {
  return [...document.querySelectorAll(".compile-record")]
    .filter(input => input.checked)
    .map(input => {
      const order = Number(document.querySelector(`.compile-order[data-record-id="${input.dataset.recordId}"]`)?.value || 999);
      return { id: input.dataset.recordId, order };
    })
    .sort((a, b) => a.order - b.order)
    .map(item => item.id);
}

function bindRecordTableButtons() {
  document.querySelectorAll("[data-open-itp-record]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedItp = button.dataset.openItpRecord;
      render();
    });
  });
  document.querySelectorAll("[data-open-record]").forEach(button => {
    button.addEventListener("click", () => {
      state.selectedRecord = button.dataset.openRecord;
      render();
    });
  });
  document.querySelectorAll("[data-export-record]").forEach(button => {
    button.addEventListener("click", () => exportPdf(button.dataset.exportRecord));
  });
  document.querySelectorAll("[data-delete-record]").forEach(button => {
    button.addEventListener("click", async () => {
      const record = state.data.records.find(item => item.id === button.dataset.deleteRecord);
      if (!window.confirm(`Delete ITR record ${record?.documentNumber || ""} - ${record?.title || ""}?`)) return;
      try {
        await api(`/api/records/${record.id}`, { method: "DELETE" });
        await loadData();
        state.message = "ITR record deleted.";
        render();
      } catch (error) {
        window.alert(error.message || "Could not delete this ITR record.");
      }
    });
  });
  document.querySelectorAll("[data-delete-itp-record]").forEach(button => {
    button.addEventListener("click", async () => {
      const itp = state.data.itps.find(item => item.id === button.dataset.deleteItpRecord);
      const duplicateCount = state.data.itps.filter(item =>
        item.documentNumber === itp?.documentNumber &&
        (item.projectId || "") === (itp?.projectId || "") &&
        (item.plummersJobNo || "") === (itp?.plummersJobNo || "")
      ).length;
      const duplicateNote = duplicateCount > 1 ? ` This will also remove ${duplicateCount - 1} duplicate ITP entr${duplicateCount === 2 ? "y" : "ies"} for the same job.` : "";
      if (!window.confirm(`Delete ITP ${itp?.documentNumber || ""} for Job ${itp?.plummersJobNo || ""}?${duplicateNote}`)) return;
      try {
        const result = await api(`/api/itps/${button.dataset.deleteItpRecord}`, { method: "DELETE" });
        await loadData();
        state.selectedItp = state.selectedItp === button.dataset.deleteItpRecord ? "" : state.selectedItp;
        state.message = `${result.deletedItpIds?.length || 1} ITP entr${(result.deletedItpIds?.length || 1) === 1 ? "y" : "ies"} deleted.`;
        render();
      } catch (error) {
        window.alert(error.message || "Could not delete this ITP.");
      }
    });
  });
}

async function ncrPayloadFromForm(form) {
  const payload = Object.fromEntries(new FormData(form).entries());
  payload.visibleToClient = state.user?.role === "Client" ? true : payload.visibleToClient === "true";
  if (payload.type === "Punch List") {
    payload.category = payload.category || "Other";
    payload.assignedTo = payload.responsiblePerson || "";
    payload.dueDate = payload.targetCloseOutDate || "";
    payload.closedDate = payload.actualCloseOutDate || "";
    payload.actionTaken = payload.correctiveAction || "";
  }
  return payload;
}

function bindNcr() {
  document.querySelectorAll("[data-quality-tab]").forEach(button => {
    button.addEventListener("click", () => {
      state.ncrActiveTab = button.dataset.qualityTab;
      state.ncrStatusFilter = "All";
      state.ncrCategoryFilter = "All";
      state.ncrAssigneeFilter = "All";
      state.showCreateNcr = false;
      state.editingNcrId = "";
      render();
    });
  });
  const show = document.querySelector("#showCreateNcr");
  if (show) show.addEventListener("click", () => {
    state.showCreateNcr = true;
    state.editingNcrId = "";
    render();
  });
  const cancel = document.querySelector("#cancelNcrForm");
  if (cancel) cancel.addEventListener("click", () => {
    state.showCreateNcr = false;
    state.editingNcrId = "";
    render();
  });
  ["ncrJobFilter", "ncrStatusFilter", "ncrPriorityFilter", "ncrCategoryFilter", "ncrAssigneeFilter"].forEach(id => {
    const input = document.querySelector(`#${id}`);
    if (input) input.addEventListener("change", () => {
      state[id] = input.value;
      render();
    });
  });
  const form = document.querySelector("#ncrForm");
  if (form) {
    form.addEventListener("submit", async event => {
      event.preventDefault();
      const payload = await ncrPayloadFromForm(form);
      const id = payload.id;
      delete payload.id;
      await api(id ? `/api/ncr/${id}` : "/api/ncr", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });
      await loadData();
      state.showCreateNcr = false;
      state.editingNcrId = "";
      state.message = id ? `${payload.type} updated.` : `${payload.type} created.`;
      render();
    });
  }
  document.querySelectorAll("[data-edit-ncr]").forEach(button => {
    button.addEventListener("click", () => {
      state.editingNcrId = button.dataset.editNcr;
      state.showCreateNcr = false;
      render();
    });
  });
  document.querySelectorAll("[data-export-ncr]").forEach(button => {
    button.addEventListener("click", () => window.open(`/api/ncr/${button.dataset.exportNcr}/pdf?token=${encodeURIComponent(state.token)}`, "_blank"));
  });
  document.querySelectorAll("[data-delete-ncr]").forEach(button => {
    button.addEventListener("click", async () => {
      const item = (state.data.ncrItems || []).find(entry => entry.id === button.dataset.deleteNcr);
      if (!window.confirm(`Delete ${item?.itemNo || "Quality Close-Out item"}?`)) return;
      await api(`/api/ncr/${button.dataset.deleteNcr}`, { method: "DELETE" });
      await loadData();
      state.message = "Quality Close-Out item deleted.";
      render();
    });
  });
  const exportRegister = document.querySelector("#exportNcrRegister");
  if (exportRegister) exportRegister.addEventListener("click", () => downloadPdf("/api/ncr/register-pdf", { plummersJobNo: state.ncrJobFilter === "All" ? "" : state.ncrJobFilter, type: state.ncrActiveTab }, `${state.ncrActiveTab.replace(/\s+/g, "-")}-Register-${state.ncrJobFilter}.pdf`));
  const exportPackage = document.querySelector("#exportNcrPackage");
  if (exportPackage) exportPackage.addEventListener("click", () => {
    const itemIds = ncrFilteredItems().map(item => item.id);
    return downloadPdf("/api/ncr/package-pdf", { plummersJobNo: state.ncrJobFilter === "All" ? "" : state.ncrJobFilter, type: state.ncrActiveTab, itemIds }, `${state.ncrActiveTab.replace(/\s+/g, "-")}-Close-Out-${state.ncrJobFilter}.pdf`);
  });
}

function renderRecordEditor(record) {
  const project = record.project || {};
  const template = record.template || {};
  const readOnlyRecord = !can("itr:write") && !can("itr:review");
  const actions = workflowActions(record);
  return html`
    <div class="page-head">
      <div>
        <h1>${escape(record.title)}</h1>
        <p class="muted">${escape(record.documentNumber)} Rev ${escape(record.revision)} · ${escape(project.projectNumber)} · ${escape(project.clientName)}</p>
      </div>
      <div class="actions">
        <span class="badge ${statusClass(record.status)}">${escape(record.status)}</span>
        <button class="secondary" id="backToRecords">Back</button>
        ${can("pdf:export") ? `<button class="secondary" id="exportCurrent">PDF</button>` : ""}
        ${canPage("ncr") && can("ncr:write") ? `<button class="secondary" id="createNcrFromRecord" type="button">Raise NCR</button><button class="secondary" id="createPunchFromRecord" type="button">Add Punch List Item</button>` : ""}
      </div>
    </div>
    <form id="recordForm" class="grid">
      <fieldset class="record-fieldset" ${readOnlyRecord ? "disabled" : ""}>
      ${template.fieldDefinitions?.length ? renderCustomFields(record, template) : ""}
      ${record.results?.length ? `<section class="panel">
        <h2>Inspection Checklist</h2>
        <p class="muted">${escape(template.acceptanceCriteria)}</p>
        ${record.results.map((item, index) => `
          <div class="check-row">
            <div><strong>${index + 1}.</strong> ${escape(item.item)}</div>
            <label class="inline-check">
              <input name="checked-${index}" type="checkbox" ${item.checked ? "checked" : ""}>
              Checked
            </label>
            <select name="result-${index}">
              ${["Pass", "Fail", "N/A"].map(value => `<option value="${value}" ${item.result === value ? "selected" : ""}>${value}</option>`).join("")}
            </select>
            <input name="comment-${index}" value="${escape(item.comment)}" placeholder="Comment">
          </div>
        `).join("")}
      </section>` : ""}
      ${record.testSections?.length ? renderTestSections(record) : ""}
      ${["PI-TRF-205", "PI-TRF-208"].includes(record.documentNumber) ? renderPhotoEvidence(record) : ""}
      <section class="panel">
        <h2>Comments and Punch List</h2>
        <div class="grid two" style="margin-top:12px">
          <label>Comments <textarea name="comments">${escape(record.fields.comments)}</textarea></label>
          <label>Punch List Items <textarea name="punchList">${escape(record.fields.punchList)}</textarea></label>
        </div>
      </section>
      <section class="panel">
        <h2>Sign-Off</h2>
        <div class="grid two" style="margin-top:12px">
          ${signOffSelector(record, "testedBy", "Tested By")}
          ${signOffSelector(record, "qaApprovedBy", "Approved By")}
          ${signOffSelector(record, "projectController", "Project Controller")}
          ${signOffSelector(record, "clientWitness", "Client")}
        </div>
        ${record.reviewComments.length ? `<h3 style="margin-top:16px">Review Comments</h3>${record.reviewComments.map(item => `<p><strong>${escape(item.by)}:</strong> ${escape(item.comment)}</p>`).join("")}` : ""}
      </section>
      ${can("itr:review") ? `
        <section class="panel">
          <h2>Review</h2>
          <label style="margin-top:12px">Review Comment <textarea name="reviewComment"></textarea></label>
        </section>
      ` : ""}
      </fieldset>
      <div class="form-actions">
        ${actions.map(action => `<button type="button" class="${action.secondary ? "secondary" : ""}" data-workflow-status="${escape(action.status)}">${escape(action.label)}</button>`).join("")}
      </div>
    </form>
  `;
}

function field(name, label, value, type = "text") {
  return `<label>${label}<input name="${name}" type="${type}" value="${escape(value)}"></label>`;
}

function workflowActions(record) {
  const role = state.user?.role;
  if (role === "Admin") {
    return [
      { label: "Draft", status: "Draft", secondary: true },
      { label: "Ongoing", status: "Ongoing" },
      { label: "Done", status: "Done" },
      { label: "Supervisor Approved", status: "Supervisor Approved" },
      { label: "Project Controller Approved", status: "Project Controller Approved" }
    ];
  }
  if (role === "Tester") {
    return [
      { label: "Draft", status: "Draft", secondary: true },
      { label: "Ongoing", status: "Ongoing" },
      { label: "Done", status: "Done" }
    ];
  }
  if (role === "Supervisor") {
    const createActions = ["Draft", "Ongoing"].includes(record.status)
      ? [{ label: "Draft", status: "Draft", secondary: true }, { label: "Ongoing", status: "Ongoing" }, { label: "Done", status: "Done" }]
      : [];
    return record.status === "Done"
      ? [...createActions, { label: "Supervisor Approved", status: "Supervisor Approved" }]
      : createActions;
  }
  if (role === "Project Controller" && record.status === "Supervisor Approved") {
    return [
      { label: "Reject / Revision Required", status: "Rejected / Revision Required", secondary: true },
      { label: "Project Controller Approved", status: "Project Controller Approved" }
    ];
  }
  return [];
}

function renderCustomFields(record, template) {
  const groups = {};
  for (const field of template.fieldDefinitions || []) {
    const showProjectEquipmentDescription = template.documentNumber === "PI-TRF-102" && field.key === "equipmentDescription";
    if (field.section === "Header Information" || (projectHeaderFieldKeys.has(field.key) && !showProjectEquipmentDescription)) continue;
    groups[field.section || "Template Details"] = groups[field.section || "Template Details"] || [];
    groups[field.section || "Template Details"].push(field);
  }
  if (!Object.keys(groups).length) return "";
  return Object.entries(groups).map(([section, fields]) => `
    <section class="panel">
      <h2>${escape(section)}</h2>
      ${section === "Instrument Data" ? renderInstrumentDataRows(record, fields) : `
        <div class="grid three" style="margin-top:12px">
          ${fields.map(field => `
            <label>${escape(field.label)}
              <input name="custom-${escape(field.key)}" type="${escape(field.type || "text")}" value="${escape(record.customFields?.[field.key] || "")}" ${field.key === "plummersJobNo" ? "required" : ""}>
            </label>
          `).join("")}
        </div>
      `}
    </section>
  `).join("");
}

function instrumentRows(record, fields) {
  const savedRows = Array.isArray(record.customFields?.instrumentData) ? record.customFields.instrumentData : [];
  const legacyRow = Object.fromEntries(fields.map(field => [field.key, record.customFields?.[field.key] || ""]));
  const hasLegacyValues = Object.values(legacyRow).some(Boolean);
  const rows = savedRows.length ? savedRows.map(row => ({ ...row })) : hasLegacyValues ? [legacyRow] : [];
  while (rows.length < 1) rows.push(Object.fromEntries(fields.map(field => [field.key, ""])));
  return rows;
}

function renderInstrumentDataRows(record, fields) {
  const rows = instrumentRows(record, fields);
  return `
    <div class="instrument-data" data-instrument-data data-instrument-fields="${escape(JSON.stringify(fields.map(field => ({ key: field.key, label: field.label, type: field.type || "text" }))))}">
      <div class="instrument-data-head">
        <span>#</span>
        ${fields.map(field => `<span>${escape(field.label)}</span>`).join("")}
        <span></span>
      </div>
      <div data-instrument-rows>
        ${rows.map((row, index) => renderInstrumentDataRow(fields, row, index)).join("")}
      </div>
      <button class="secondary" type="button" data-add-instrument>Add Instrument</button>
    </div>
  `;
}

function renderInstrumentDataRow(fields, row, index) {
  const instruments = state.data.instruments || [];
  return `
    <div class="instrument-data-row" data-instrument-row="${index}">
      <strong>${index + 1}</strong>
      ${fields.map(field => `
        <label>${escape(field.label)}
          ${field === fields[0] && instruments.length ? `
            <select data-instrument-select name="instrument-${index}-register">
              <option value="">Select from register</option>
              ${instruments.map((instrument, instrumentIndex) => `
                <option value="${instrumentIndex}" ${instrumentMatchesRow(row, instrument, fields) ? "selected" : ""}>
                  ${escape(instrumentLabel(instrument))}
                </option>
              `).join("")}
            </select>
          ` : ""}
          <input data-instrument-field="${escape(field.key)}" name="instrument-${index}-${escape(field.key)}" type="${escape(field.type || "text")}" value="${escape(row?.[field.key] || "")}">
        </label>
      `).join("")}
      <button class="secondary danger" type="button" data-remove-instrument="${index}" ${index < 1 ? "disabled" : ""}>Remove</button>
    </div>
  `;
}

function instrumentLabel(instrument) {
  return [instrument.instrumentUsed, instrument.makeBrand, instrument.instrumentSerialNo].filter(Boolean).join(" - ");
}

function instrumentMatchesRow(row = {}, instrument = {}, fields = []) {
  return fields.some(field => {
    const current = String(row?.[field.key] || "").trim().toLowerCase();
    const incoming = String(instrumentValueForField(instrument, field) || "").trim().toLowerCase();
    return current && incoming && current === incoming;
  });
}

function instrumentValueForField(instrument = {}, field = {}) {
  const key = field.key || "";
  const label = field.label || "";
  if (instrument[key] !== undefined) return instrument[key];
  if (/micro.?ohmmeter|instrument.*used/i.test(`${key} ${label}`)) return instrument.instrumentUsed || "";
  if (/make|brand/i.test(`${key} ${label}`)) return instrument.makeBrand || "";
  if (/serial/i.test(`${key} ${label}`)) return instrument.instrumentSerialNo || "";
  if (/calibration.*(date|expiry|due)/i.test(`${key} ${label}`)) return instrument.calibrationDate || "";
  return "";
}

function renderTestSections(record) {
  return record.testSections.map((section, sectionIndex) => {
    const sectionColumns = visibleTestColumns(section);
    const optionalButtons = (section.optionalColumns || [])
      .filter(column => !(section.enabledOptionalColumns || []).includes(column))
      .map(column => `<button class="secondary" type="button" data-add-test-column="${sectionIndex}" data-column="${escape(column)}">Add ${escape(column)}</button>`)
      .join("");
    return `
    <section class="panel">
      <h2>${escape(section.title)}</h2>
      <p class="muted">${escape(section.criteria || "")} ${section.reference ? `· ${escape(section.reference)}` : ""}</p>
      ${isSurfacePrepSection(record, section) ? renderSurfacePreparationMethod(record, section, sectionIndex) : isTickGridSection(record, section) ? `
        <div class="tick-grid">
          ${section.rows.map((row, rowIndex) => `
            <label class="tick-grid-item">
              <span>${escape(row.label)}</span>
              <input name="test-${sectionIndex}-${rowIndex}-Tick" type="checkbox" ${testCheckedValue(row.values?.Tick) ? "checked" : ""}>
            </label>
          `).join("")}
        </div>
      ` : `
      <div class="test-table-wrap">
      <table>
        ${testSectionColGroup(section, sectionColumns)}
        <thead><tr>${sectionColumns.map(column => `<th>${escape(column)}</th>`).join("")}</tr></thead>
        <tbody>
          ${section.rows.map((row, rowIndex) => `
            ${row.group ? `
              <tr class="test-group-row">
                <td colspan="${sectionColumns.length}">${escape(row.label)}</td>
              </tr>
            ` : `
            <tr>
              <td>${editableFirstColumn(record, section) ? `
                <div class="first-column-label">${escape(row.label)}</div>
                <input
                  name="test-${sectionIndex}-${rowIndex}-${escape(sectionColumns[0])}"
                  data-test-first-column="true"
                  data-section-index="${sectionIndex}"
                  data-row-index="${rowIndex}"
                  data-column="${escape(sectionColumns[0])}"
                  type="text"
                  value="${escape(firstColumnInputValue(sectionColumns[0], row.values?.[sectionColumns[0]] || ""))}"
                >
              ` : escape(row.label)}</td>
              ${sectionColumns.slice(1).map(column => `
                <td>
                  ${ductorReadingDropdown(record, section, column) ? `
                    <select name="test-${sectionIndex}-${rowIndex}-${escape(column)}">
                      ${["1", "2", "3", "4", "5", "N/A"].map(value => `<option value="${value}" ${String(row.values?.[column] || "N/A") === value ? "selected" : ""}>${value}</option>`).join("")}
                    </select>
                  ` : testVoltageOptions(record, section, column).length ? `
                    <select name="test-${sectionIndex}-${rowIndex}-${escape(column)}">
                      ${testVoltageOptions(record, section, column).map(value => `<option value="${value}" ${String(row.values?.[column] || "N/A") === value ? "selected" : ""}>${value}</option>`).join("")}
                    </select>
                  ` : testColumnOptions(record, section, column).length ? `
                    <select name="test-${sectionIndex}-${rowIndex}-${escape(column)}">
                      ${testColumnOptions(record, section, column).map(value => `<option value="${value}" ${String(row.values?.[column] || "N/A") === value ? "selected" : ""}>${value}</option>`).join("")}
                    </select>
                  ` : column === "Result" || /^\d+$/.test(column) ? `
                    <select name="test-${sectionIndex}-${rowIndex}-${escape(column)}">
                      ${["Pass", "Fail", "N/A"].map(value => `<option value="${value}" ${row.values?.[column] === value ? "selected" : ""}>${value}</option>`).join("")}
                    </select>
                  ` : column === "Checked" || column === "Tick" ? `
                    <label class="inline-check compact-check">
                      <input name="test-${sectionIndex}-${rowIndex}-${escape(column)}" type="checkbox" ${testCheckedValue(row.values?.[column]) ? "checked" : ""}>
                      ${column === "Tick" ? "Tick" : "Checked"}
                    </label>
                  ` : column === "With RLMU" ? `
                    <select name="test-${sectionIndex}-${rowIndex}-${escape(column)}">
                      <option value=""></option>
                      ${["Yes", "No"].map(value => `<option value="${value}" ${row.values?.[column] === value ? "selected" : ""}>${value}</option>`).join("")}
                    </select>
                  ` : column === "% Error" && expectedReadingColumn(section.columns) && actualReadingColumn(section.columns) ? `
                    <input name="test-${sectionIndex}-${rowIndex}-${escape(column)}" value="${escape(row.values?.[column] || "")}" data-percent-error="${sectionIndex}-${rowIndex}" readonly>
                  ` : section.id === "surfacePreparationReadings" && column === "Average" ? `
                    <input name="test-${sectionIndex}-${rowIndex}-${escape(column)}" value="${escape(row.values?.[column] || "")}" data-reading-average="${sectionIndex}-${rowIndex}" readonly>
                  ` : `
                    <input name="test-${sectionIndex}-${rowIndex}-${escape(column)}" value="${escape(row.values?.[column] || "")}" ${[/^Expected Reading/i, /^Actual Reading/i].some(pattern => pattern.test(column)) && section.columns.includes("% Error") ? `data-error-source="${sectionIndex}-${rowIndex}"` : ""} ${section.id === "surfacePreparationReadings" && /^Reading \d+$/i.test(column) ? `data-reading-average-source="${sectionIndex}-${rowIndex}"` : ""} ${copyDownColumn(section, column) ? `data-copy-down-column="${sectionIndex}|${escape(column)}"` : ""}>
                  `}
                </td>
              `).join("")}
            </tr>
            `}
          `).join("")}
        </tbody>
      </table>
      </div>
      `}
      ${optionalButtons ? `<div class="inline-actions section-actions">${optionalButtons}</div>` : ""}
      ${section.addSetControl ? `<button class="secondary full-width" type="button" data-add-test-set="${sectionIndex}">Add Coating Day / Set</button>` : ""}
      ${section.allowAddRows ? `<button class="secondary full-width" type="button" data-add-test-row="${sectionIndex}">Add Row</button>` : ""}
    </section>
  `;
  }).join("");
}

function visibleTestColumns(section) {
  const columns = section.columns || [];
  const enabled = (section.enabledOptionalColumns || []).filter(column => (section.optionalColumns || []).includes(column));
  if (!enabled.length) return columns;
  const insertIndex = columns.findIndex(column => column === "Result" || commentLikeColumn(column));
  if (insertIndex < 0) return [...columns, ...enabled];
  return [...columns.slice(0, insertIndex), ...enabled, ...columns.slice(insertIndex)];
}

function isSurfacePrepSection(record, section) {
  return record.documentNumber === "PI-TRF-208" && section.id === "surfacePreparationMethod";
}

function renderSurfacePreparationMethod(record, section, sectionIndex) {
  const firstRow = (section.rows || []).find(row => !row.group) || {};
  const substrate = firstRow.values?.Substrate || "";
  const otherSubstrate = firstRow.values?.["Other Substrate"] || "";
  const oilGrease = firstRow.values?.["Oil & Grease Contamination"] || "N/A";
  return `
    <div class="surface-prep-grid">
      <div>
        <h3>Surface Preparation Method</h3>
        <div class="tick-grid compact-grid">
          ${section.rows.map((row, rowIndex) => `
            <label class="tick-grid-item">
              <span>${escape(row.label)}</span>
              <input name="test-${sectionIndex}-${rowIndex}-Tick" type="checkbox" ${testCheckedValue(row.values?.Tick) ? "checked" : ""}>
            </label>
          `).join("")}
        </div>
      </div>
      <div class="surface-prep-controls">
        <label>Substrate
          <select name="test-${sectionIndex}-0-Substrate">
            <option value=""></option>
            ${["Steel", "Aluminium", "Others"].map(value => `<option value="${value}" ${substrate === value ? "selected" : ""}>${value}</option>`).join("")}
          </select>
        </label>
        <label>Other Substrate
          <input name="test-${sectionIndex}-0-Other Substrate" value="${escape(otherSubstrate)}" placeholder="Type if Others is selected">
        </label>
        <label>Oil & Grease Contamination
          <select name="test-${sectionIndex}-0-Oil & Grease Contamination">
            ${["Yes", "No", "N/A"].map(value => `<option value="${value}" ${oilGrease === value ? "selected" : ""}>${value}</option>`).join("")}
          </select>
        </label>
      </div>
    </div>
  `;
}

function isTickGridSection(record, section) {
  return section.layout === "tick-grid" || (["PI-TRF-205", "PI-TRF-208"].includes(record.documentNumber) && section.id === "coatingEnvironment");
}

function editableFirstColumn(record, section) {
  return ["PI-TRF-207", "PI-TRF-208"].includes(record.documentNumber) && ["weatherConditions", "ambientSurfaceConditions"].includes(section.id);
}

function firstColumnInputValue(column, value) {
  return value;
}

function normalizeDateInputValue(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) {
    const [, day, month, year] = match;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return text;
}

function normalizeTimeInputValue(value) {
  const text = String(value || "").trim();
  if (!text) return "";
  const twentyFourHour = text.match(/^(\d{1,2}):(\d{2})$/);
  if (twentyFourHour) {
    const hour = Math.max(0, Math.min(23, Number(twentyFourHour[1])));
    return `${String(hour).padStart(2, "0")}:${twentyFourHour[2]}`;
  }
  const twelveHour = text.match(/^(\d{1,2}):(\d{2})\s*([AP]M)$/i);
  if (twelveHour) {
    let hour = Number(twelveHour[1]);
    const minute = twelveHour[2];
    const suffix = twelveHour[3].toUpperCase();
    if (suffix === "PM" && hour < 12) hour += 12;
    if (suffix === "AM" && hour === 12) hour = 0;
    return `${String(hour).padStart(2, "0")}:${minute}`;
  }
  return text;
}

function testValueColumns(section) {
  return [...(section.columns || []), ...(section.optionalColumns || [])]
    .filter((column, index, columns) => index > 0 && columns.indexOf(column) === index);
}

function testCheckedValue(value) {
  if (value === true) return true;
  return ["true", "checked", "yes", "on", "pass"].includes(String(value || "").trim().toLowerCase());
}

function copyDownColumn(section, column) {
  return (section.copyDownColumns || []).includes(column);
}

function ductorReadingDropdown(record, section, column) {
  if (record.documentNumber !== "PI-TRF-105") return false;
  if (column === "Result" || commentLikeColumn(column)) return false;
  if (!/phase top bar|neutral incomer|neutral top bar|phase incomer|earth/i.test(section.title || "")) return false;
  return /joint|tier|^\d{2}[fr]$|^\d[fr]$|^00f$/i.test(column);
}

function testVoltageOptions(record, section, column) {
  if (column !== "Test Voltage") return [];
  if (record.documentNumber === "PI-TRF-110" && /insulation resistance/i.test(section.title || "")) {
    return ["500 V", "1000 V", "N/A"];
  }
  if (record.documentNumber === "PI-TRF-117" && /insulation resistance/i.test(section.title || "")) {
    return ["500 V", "1000 V", "N/A"];
  }
  if (record.documentNumber === "PI-TRF-117" && /hi-?pot/i.test(section.title || "")) {
    return ["1000 V", "2000 V", "2500 V", "3000 V", "N/A"];
  }
  return [];
}

function testColumnOptions(record, section, column) {
  if ((record.documentNumber === "PI-TRF-206" || (record.documentNumber === "PI-TRF-208" && section.id === "coatingDftSummary")) && column === "Result") return ["Pass", "Fail", "Repair", "N/A"];
  if (!["PI-TRF-207", "PI-TRF-208"].includes(record.documentNumber)) return [];
  if (section.id === "weatherConditions") {
    if (["Clear / Sunny", "Overcast", "Fog", "Dew"].includes(column)) return ["Yes", "No", "N/A"];
    if (column === "Rain") return ["Light", "Mod", "Heavy", "Shower", "N/A"];
    if (column === "Wind") return ["Light", "Mod", "Strong", "N/A"];
  }
  if (section.id === "ambientSurfaceConditions" && column === "OK to Paint (Y/N)") return ["Yes", "No", "N/A"];
  return [];
}

function calculatePercentError(expected, actual) {
  const expectedValue = Number(String(expected || "").replace(/,/g, ""));
  const actualValue = Number(String(actual || "").replace(/,/g, ""));
  if (!Number.isFinite(expectedValue) || !Number.isFinite(actualValue) || expectedValue === 0) return "";
  return (((actualValue - expectedValue) / expectedValue) * 100).toFixed(2);
}

function calculateReadingAverage(values = []) {
  const numbers = values
    .map(value => String(value || "").trim())
    .filter(value => value && !/^n\/?a$/i.test(value))
    .map(value => Number(value.replace(/,/g, "")))
    .filter(value => Number.isFinite(value));
  if (!numbers.length) return "";
  const average = numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  return Number.isInteger(average) ? String(average) : average.toFixed(2);
}

function allReadingValuesNa(values = {}) {
  const readings = ["Reading 1", "Reading 2", "Reading 3", "Reading 4"].map(column => String(values[column] || "").trim());
  return readings.length > 0 && readings.every(value => /^n\/?a$/i.test(value));
}

function expectedReadingColumn(columns = []) {
  return (columns || []).find(column => /^Expected Reading/i.test(column));
}

function actualReadingColumn(columns = []) {
  return (columns || []).find(column => /^Actual Reading/i.test(column));
}

function blank(value) {
  return String(value ?? "").trim() === "";
}

function commentLikeColumn(column = "") {
  return /comment|remark|note/i.test(column);
}

function optionalCustomField(field = {}) {
  return /comment|remark|note|punch|witness|signature/i.test(`${field.key || ""} ${field.label || ""}`);
}

function visibleCustomFieldForDone(field = {}, template = {}) {
  const showProjectEquipmentDescription = template.documentNumber === "PI-TRF-102" && field.key === "equipmentDescription";
  if (field.section === "Header Information" || field.section === "Instrument Data") return false;
  if (projectHeaderFieldKeys.has(field.key) && !showProjectEquipmentDescription) return false;
  return !optionalCustomField(field);
}

function validateDonePayload(record, payload) {
  const errors = [];
  const template = record.template || {};
  const recordLabel = `${record.documentNumber || "ITR"} ${record.title || ""}`.trim();

  (record.results || []).forEach((item, index) => {
    const result = payload.results?.[index] || {};
    const label = item.item || `Checklist item ${index + 1}`;
    if (!result.checked) errors.push(`${label} must be ticked as Checked.`);
    if (blank(result.result)) errors.push(`${label} needs a Pass / Fail / N/A result.`);
    if (result.result === "Fail" && blank(result.comment)) errors.push(`${label} is Fail, so a comment is required.`);
  });

  for (const field of template.fieldDefinitions || []) {
    if (!visibleCustomFieldForDone(field, template)) continue;
    if (blank(payload.customFields?.[field.key])) errors.push(`${field.label || field.key} is required.`);
  }

  const instrumentFields = (template.fieldDefinitions || []).filter(field => field.section === "Instrument Data");
  if (instrumentFields.length) {
    const rows = Array.isArray(payload.customFields?.instrumentData) ? payload.customFields.instrumentData : [];
    rows.forEach((row, rowIndex) => {
      instrumentFields.forEach(field => {
        if (blank(row?.[field.key])) errors.push(`Instrument ${rowIndex + 1} ${field.label || field.key} is required.`);
      });
    });
  }

  (payload.testSections || []).forEach(section => {
    if (record.documentNumber === "PI-TRF-208" && section.id === "surfacePreparationMethod") {
      errors.push(...validateSurfacePreparationMethod(section));
      return;
    }
    (section.rows || []).forEach(row => {
      if (row.group) return;
      if (skipOptionalTestRowForDone(record, section, row)) return;
      const rowLabel = row.label || "Row";
      const hasCommentsColumn = (section.columns || []).some(commentLikeColumn);
      let rowHasFail = false;
      (section.columns || []).slice(1).forEach(column => {
        if (skipRequiredTestCell(record, section, row, column)) return;
        if (commentLikeColumn(column) || column === "% Error") return;
        const value = row.values?.[column];
        if (blank(value)) errors.push(`${section.title} / ${rowLabel} / ${column} is required.`);
        if (value === "Fail") rowHasFail = true;
      });
      if (rowHasFail && hasCommentsColumn) {
        const commentsColumn = (section.columns || []).find(commentLikeColumn);
        if (blank(row.values?.[commentsColumn])) errors.push(`${section.title} / ${rowLabel} is Fail, so comments are required.`);
      }
    });
  });

  const testedBy = payload.signOff?.testedBy || {};
  const registeredSignature = testedBy.signatoryId
    ? (state.data.signatories || []).find(item => item.id === testedBy.signatoryId && item.active !== false && item.signatureImage)
    : null;
  const existingSnapshot = record.signOff?.testedBy?.signatureImageSnapshot;
  if (blank(testedBy.name)) errors.push("Tested By name is required.");
  if (blank(testedBy.signedDate)) errors.push("Tested By date is required.");
  if (!registeredSignature && blank(testedBy.manualSignatureImage) && blank(existingSnapshot)) {
    errors.push("Tester signature is required before marking the ITR as Done.");
  }

  return errors.map(error => `${recordLabel}: ${error}`);
}

function skipOptionalTestRowForDone(record, section, row) {
  if (record.documentNumber !== "PI-TRF-102" || section.id !== "moduleTestRegister") return false;
  const values = row.values || {};
  const ignoredDefaults = new Set(["Function Sheet No", "With RLMU", "Result"]);
  return !(section.columns || []).some(column => {
    if (ignoredDefaults.has(column) || commentLikeColumn(column)) return false;
    return !blank(values[column]);
  }) && blank(values.Comments);
}

function skipRequiredTestCell(record, section, row, column) {
  if (row.group) return true;
  if (record.documentNumber === "PI-TRF-208" && section.id === "surfacePreparationMethod") return true;
  if (record.documentNumber === "PI-TRF-208" && section.id === "surfacePreparationReadings" && column === "Average" && allReadingValuesNa(row.values || {})) return true;
  if (record.documentNumber === "PI-TRF-208" && section.id === "paintCoatingChecklist" && column === "Tick" && /^\d+\.\s+/.test(row.label || "")) {
    return true;
  }
  return false;
}

function validateSurfacePreparationMethod(section) {
  const values = (section.rows || []).find(row => !row.group)?.values || {};
  const errors = [];
  if (blank(values.Substrate)) errors.push("Surface Preparation Method / Substrate is required.");
  if (values.Substrate === "Others" && blank(values["Other Substrate"])) errors.push("Surface Preparation Method / Other Substrate is required when Substrate is Others.");
  if (blank(values["Oil & Grease Contamination"])) errors.push("Surface Preparation Method / Oil & Grease Contamination is required.");
  return errors;
}

function formatDoneValidationErrors(errors) {
  const shown = errors.slice(0, 12).map(error => `- ${error}`).join("\n");
  const more = errors.length > 12 ? `\n- and ${errors.length - 12} more item(s)` : "";
  return `Cannot mark this ITR as Done yet. Please complete the missing information first:\n\n${shown}${more}`;
}

function forcedSignOffKeyForRole(role = state.user?.role) {
  return {
    Tester: "testedBy",
    Supervisor: "qaApprovedBy",
    "Project Controller": "projectController",
    Client: "clientWitness"
  }[role] || "";
}

function signOffSelector(record, key, label) {
  const forcedKey = forcedSignOffKeyForRole();
  const ownSignature = registeredSignatureForCurrentUser();
  const signatories = (state.data.signatories || []).filter(item => item.active !== false && (!forcedKey || key !== forcedKey || item.id === ownSignature?.id));
  const signOff = record.signOff?.[key] || {};
  const locked = record.status === "Done";
  const forceOwnSignature = Boolean(forcedKey && key === forcedKey && ownSignature);
  const selectedSignatoryId = forceOwnSignature ? ownSignature.id : signOff.signatoryId;
  const signedDateValue = forceOwnSignature && !signOff.signedDate ? new Date().toISOString().slice(0, 10) : signOff.signedDate || "";
  return `
    <div class="signoff-card">
      <label>${label}
        <select name="signoff-${key}-signatoryId" data-signoff-select="${key}" ${locked || forceOwnSignature ? "disabled" : ""}>
          ${forceOwnSignature ? `<option value="${ownSignature.id}" selected>${escape(ownSignature.fullName)} - ${escape(ownSignature.role || ownSignature.company || "")}</option>` : `<option value="">Manual / No registered signature</option>`}
          ${!forceOwnSignature ? signatories.map(item => `<option value="${item.id}" ${selectedSignatoryId === item.id ? "selected" : ""}>${escape(item.fullName)} - ${escape(item.role || item.company || "")}</option>`).join("") : ""}
        </select>
        ${forceOwnSignature ? `<input type="hidden" name="signoff-${key}-signatoryId" value="${escape(ownSignature.id)}">` : ""}
      </label>
      <label>Name
        <input name="signoff-${key}-name" value="${escape(forceOwnSignature ? ownSignature.fullName : signOff.name || "")}" placeholder="Select or enter name" ${locked || forceOwnSignature ? "readonly" : ""}>
      </label>
      <label>Date
        <input name="signoff-${key}-signedDate" type="date" value="${escape(signedDateValue)}" ${locked ? "readonly" : ""}>
      </label>
      <label>One-Time Signature Image
        <input name="signoff-${key}-manualFile" data-signoff-file="${key}" type="file" accept="image/png,image/jpeg" ${locked ? "disabled" : ""}>
      </label>
      <label>Draw One-Time Signature</label>
      <canvas class="signoff-canvas" data-signoff-canvas="${key}" width="360" height="90"></canvas>
      <button class="secondary" type="button" data-clear-signoff-canvas="${key}" ${locked ? "disabled" : ""}>Clear One-Time Signature</button>
      <input name="signoff-${key}-manualSignatureImage" type="hidden" value="">
      <div class="signature-preview-box">
        ${forceOwnSignature ? `<img class="signature-preview" src="${escape(ownSignature.signatureImage)}" alt="${escape(label)} signature">` : signOff.signatureImageSnapshot ? `<img class="signature-preview" src="${escape(signOff.signatureImageSnapshot)}" alt="${escape(label)} signature">` : `<span class="muted">No signature applied</span>`}
      </div>
    </div>
  `;
}

function collectRecord(record, status) {
  const form = document.querySelector("#recordForm");
  const data = new FormData(form);
  const fields = { ...record.fields };
  ["drawingNumber", "drawingRevision", "inspectionDate", "testEquipment", "calibrationDueDate", "testedBy", "clientWitness", "comments", "punchList"].forEach(key => {
    if (data.has(key)) fields[key] = data.get(key) || "";
  });
  const results = record.results.map((item, index) => ({
    ...item,
    checked: data.get(`checked-${index}`) === "on",
    result: data.get(`result-${index}`),
    comment: data.get(`comment-${index}`) || ""
  }));
  const customFields = { ...(record.customFields || {}) };
  Object.keys(customFields).forEach(key => {
    if (data.has(`custom-${key}`)) customFields[key] = data.get(`custom-${key}`) || "";
  });
  if (data.has("custom-photoEvidence")) {
    try {
      customFields.photoEvidence = JSON.parse(data.get("custom-photoEvidence") || "[]");
    } catch {
      customFields.photoEvidence = [];
    }
  }
  const instrumentFields = (record.template?.fieldDefinitions || []).filter(field => field.section === "Instrument Data");
  if (instrumentFields.length) {
    const instrumentData = Array.from(document.querySelectorAll("[data-instrument-row]")).map((row, rowIndex) => {
      const values = {};
      for (const field of instrumentFields) {
        values[field.key] = data.get(`instrument-${rowIndex}-${field.key}`) || "";
      }
      return values;
    });
    while (instrumentData.length < 1) {
      instrumentData.push(Object.fromEntries(instrumentFields.map(field => [field.key, ""])));
    }
    customFields.instrumentData = instrumentData;
    for (const field of instrumentFields) {
      customFields[field.key] = instrumentData[0]?.[field.key] || "";
    }
  }
  const testSections = (record.testSections || []).map((section, sectionIndex) => ({
    ...section,
    enabledOptionalColumns: (section.enabledOptionalColumns || []).filter(column => (section.optionalColumns || []).includes(column)),
    rows: section.rows.map((row, rowIndex) => row.group ? {
      ...row,
      values: {}
    } : {
      ...row,
      values: {
        ...(row.values || {}),
        ...(editableFirstColumn(record, section) ? (() => {
          const firstColumn = visibleTestColumns(section)[0];
          const input = document.querySelector(`[data-test-first-column="true"][data-section-index="${sectionIndex}"][data-row-index="${rowIndex}"]`);
          const rawValue = input ? input.value : data.get(`test-${sectionIndex}-${rowIndex}-${firstColumn}`) || "";
          const cleanedValue = rawValue === row.label ? "" : rawValue;
          return { [firstColumn]: firstColumnInputValue(firstColumn, cleanedValue) };
        })() : {}),
        ...Object.fromEntries(visibleTestColumns(section).slice(1).map(column => [
          column,
          column === "Checked" || column === "Tick"
            ? data.has(`test-${sectionIndex}-${rowIndex}-${column}`)
            : data.get(`test-${sectionIndex}-${rowIndex}-${column}`) || ""
        ]))
      }
    })
  }));
  const signatures = { ...record.signatures };
  const signOff = {};
  ["testedBy", "projectController", "clientWitness", "qaApprovedBy"].forEach(key => {
    signOff[key] = {
      signatoryId: data.get(`signoff-${key}-signatoryId`) || "",
      name: data.get(`signoff-${key}-name`) || "",
      signedDate: data.get(`signoff-${key}-signedDate`) || "",
      manualSignatureImage: data.get(`signoff-${key}-manualSignatureImage`) || ""
    };
    signatures[key] = signOff[key].name;
  });
  fields.testedBy = signOff.testedBy.name;
  fields.projectController = signOff.projectController.name;
  fields.clientWitness = signOff.clientWitness.name;
  return {
    category: data.get("category") || record.category,
    fields,
    customFields,
    results,
    testSections,
    signatures,
    signOff,
    status,
    reviewComment: data.get("reviewComment") || ""
  };
}

function bindRecordEditor() {
  const record = state.data.records.find(item => item.id === state.selectedRecord);
  document.querySelector("#backToRecords").addEventListener("click", () => {
    state.selectedRecord = null;
    render();
  });
  document.querySelector("#exportCurrent")?.addEventListener("click", () => exportCurrentRecordPdf(record));
  const createQualityItemFromRecord = async type => {
    const issueTitle = window.prompt(type === "NCR" ? "NCR title" : "Punch list title", `${record.documentNumber} ${record.title} issue`);
    if (!issueTitle?.trim()) return;
    const payload = {
      type,
      plummersJobNo: record.customFields?.plummersJobNo || record.project?.plummersJobNo || record.project?.projectNumber || "",
      equipment: record.customFields?.equipmentDescription || record.project?.equipmentDescription || record.project?.equipmentName || "",
      relatedRecordId: record.id,
      relatedItrDocumentNo: record.documentNumber,
      issueTitle,
      issueDescription: "Created from linked ITR record. Please complete details and close-out requirements.",
      locationArea: record.customFields?.switchboardNumber || record.project?.switchboardNumber || "",
      priority: "Medium",
      status: type === "NCR" ? "Raised" : "Open",
      category: type === "Punch List" ? "Testing" : "",
      visibleToClient: false
    };
    const item = await api("/api/ncr", { method: "POST", body: JSON.stringify(payload) });
    await loadData();
    state.selectedRecord = null;
    state.view = "ncr";
    state.ncrActiveTab = type;
    state.editingNcrId = item.id;
    state.showCreateNcr = false;
    state.message = `Linked ${type} created from ITR record.`;
    render();
  };
  document.querySelector("#createNcrFromRecord")?.addEventListener("click", () => createQualityItemFromRecord("NCR"));
  document.querySelector("#createPunchFromRecord")?.addEventListener("click", () => createQualityItemFromRecord("Punch List"));
  document.querySelectorAll("[data-workflow-status]").forEach(button => {
    button.addEventListener("click", () => saveRecord(record, button.dataset.workflowStatus));
  });
  bindSignOffControls();
  bindInstrumentDataControls();
  bindTestSectionControls();
  bindPhotoEvidenceControls();
  bindPercentErrorCalculations();
  bindReadingAverageCalculations();
}

function renderPhotoEvidence(record) {
  const photos = Array.isArray(record.customFields?.photoEvidence) ? record.customFields.photoEvidence : [];
  return `
    <section class="panel">
      <h2>Photo Evidence</h2>
      <p class="muted">Use the tablet camera or upload photos of the coating test setup, readings, and equipment.</p>
      <div class="photo-actions">
        <label class="button-like secondary">Take / Upload Photo
          <input data-photo-input type="file" accept="image/*" capture="environment" multiple hidden>
        </label>
      </div>
      <input type="hidden" name="custom-photoEvidence" data-photo-json value="${escape(JSON.stringify(photos))}">
      <div class="photo-grid" data-photo-list>
        ${photos.map((photo, index) => renderPhotoEvidenceItem(photo, index)).join("") || `<span class="muted">No photos attached yet.</span>`}
      </div>
    </section>
  `;
}

function renderPhotoEvidenceItem(photo, index) {
  return `
    <div class="photo-card" data-photo-index="${index}">
      ${photo.image ? `<img src="${escape(photo.image)}" alt="Photo evidence ${index + 1}">` : ""}
      <label>Caption
        <input data-photo-caption="${index}" value="${escape(photo.caption || "")}" placeholder="Photo description">
      </label>
      <button class="secondary danger" type="button" data-remove-photo="${index}">Remove</button>
    </div>
  `;
}

function bindPhotoEvidenceControls() {
  const input = document.querySelector("[data-photo-input]");
  const hidden = document.querySelector("[data-photo-json]");
  const list = document.querySelector("[data-photo-list]");
  if (!input || !hidden || !list) return;
  const getPhotos = () => {
    try {
      return JSON.parse(hidden.value || "[]");
    } catch {
      return [];
    }
  };
  const setPhotos = photos => {
    hidden.value = JSON.stringify(photos);
    list.innerHTML = photos.map((photo, index) => renderPhotoEvidenceItem(photo, index)).join("") || `<span class="muted">No photos attached yet.</span>`;
  };
  input.addEventListener("change", async () => {
    const photos = getPhotos();
    for (const file of Array.from(input.files || [])) {
      const image = await fileToPngDataUrl(file, 1200);
      photos.push({ image, caption: file.name || `Photo ${photos.length + 1}` });
    }
    input.value = "";
    setPhotos(photos);
  });
  list.addEventListener("input", event => {
    const caption = event.target.closest("[data-photo-caption]");
    if (!caption) return;
    const photos = getPhotos();
    const index = Number(caption.dataset.photoCaption);
    if (photos[index]) {
      photos[index].caption = caption.value;
      hidden.value = JSON.stringify(photos);
    }
  });
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-remove-photo]");
    if (!button) return;
    const photos = getPhotos();
    photos.splice(Number(button.dataset.removePhoto), 1);
    setPhotos(photos);
  });
}

function fileToPngDataUrl(file, maxSize = 1200) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("Unable to read image"));
      image.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/png"));
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function bindTestSectionControls() {
  const record = state.data.records.find(item => item.id === state.selectedRecord);
  if (!record) return;
  document.querySelectorAll("[data-add-test-row]").forEach(button => {
    button.addEventListener("click", () => {
      Object.assign(record, collectRecord(record, record.status));
      const sectionIndex = Number(button.dataset.addTestRow);
      const section = record.testSections?.[sectionIndex];
      if (!section) return;
      const nextLabel = String((section.rows || []).length + 1);
      const sectionColumns = visibleTestColumns(section);
      section.rows = section.rows || [];
      section.rows.push({
        label: nextLabel,
        values: Object.fromEntries(sectionColumns.slice(1).map(column => [column, column === "Result" ? "N/A" : ""]))
      });
      render();
    });
  });
  document.querySelectorAll("[data-test-first-column]").forEach(input => {
    input.addEventListener("input", () => {
      const sectionIndex = Number(input.dataset.sectionIndex);
      const rowIndex = Number(input.dataset.rowIndex);
      const column = input.dataset.column || "";
      const row = record.testSections?.[sectionIndex]?.rows?.[rowIndex];
      if (!row || !column) return;
      row.values = row.values || {};
      row.values[column] = input.value;
    });
  });
  document.querySelectorAll("[data-add-test-set]").forEach(button => {
    button.addEventListener("click", () => {
      Object.assign(record, collectRecord(record, record.status));
      const weatherSection = record.testSections?.find(section => section.id === "weatherConditions");
      const ambientSection = record.testSections?.find(section => section.id === "ambientSurfaceConditions");
      if (!weatherSection || !ambientSection) return;
      const setNumber = (weatherSection.rows || []).length + 1;
      weatherSection.rows = weatherSection.rows || [];
      weatherSection.rows.push({
        label: `Coating Set ${setNumber}`,
        values: Object.fromEntries((weatherSection.columns || []).map(column => [column, testColumnOptions(record, weatherSection, column).length ? "N/A" : ""]))
      });
      ambientSection.rows = ambientSection.rows || [];
      ["Start Time", "End Time"].forEach(label => {
        ambientSection.rows.push({
          label: `Set ${setNumber} - ${label}`,
          values: Object.fromEntries((ambientSection.columns || []).map(column => [column, testColumnOptions(record, ambientSection, column).length ? "N/A" : ""]))
        });
      });
      render();
    });
  });
  document.querySelectorAll("[data-add-test-column]").forEach(button => {
    button.addEventListener("click", () => {
      Object.assign(record, collectRecord(record, record.status));
      const sectionIndex = Number(button.dataset.addTestColumn);
      const column = button.dataset.column || "";
      const section = record.testSections?.[sectionIndex];
      if (!section || !(section.optionalColumns || []).includes(column)) return;
      const syncedCoatSectionIds = record.documentNumber === "PI-TRF-208"
        ? ["paintDftReadings", "coatingSystemDetails", "coatingDftSummary"]
        : ["coatingSystemDetails", "coatingDftSummary"];
      const targetSections = ["PI-TRF-206", "PI-TRF-208"].includes(record.documentNumber)
        ? (record.testSections || []).filter(item => syncedCoatSectionIds.includes(item.id) && (item.optionalColumns || []).includes(column))
        : [section];
      for (const targetSection of targetSections) {
        targetSection.enabledOptionalColumns = targetSection.enabledOptionalColumns || [];
        if (!targetSection.enabledOptionalColumns.includes(column)) targetSection.enabledOptionalColumns.push(column);
        for (const row of targetSection.rows || []) {
          row.values = row.values || {};
          if (!(column in row.values)) row.values[column] = "";
        }
      }
      for (const row of section.rows || []) {
        row.values = row.values || {};
        if (!(column in row.values)) row.values[column] = "";
      }
      render();
    });
  });
  document.querySelectorAll("[data-copy-down-column]").forEach(input => {
    input.addEventListener("input", () => {
      const [sectionIndex, column] = input.dataset.copyDownColumn.split("|");
      const selectorNamePrefix = `test-${sectionIndex}-`;
      const targets = Array.from(document.querySelectorAll("input[name]")).filter(target => {
        const name = target.getAttribute("name") || "";
        return name.startsWith(selectorNamePrefix) && name.endsWith(`-${column}`) && target !== input;
      });
      for (const target of targets) {
        if (!target.value || target.dataset.autoCopied === "true") {
          target.value = input.value;
          target.dataset.autoCopied = "true";
        }
      }
    });
  });
}

function bindPercentErrorCalculations() {
  const recalculate = key => {
    const [sectionIndex, rowIndex] = key.split("-");
    const section = state.data.records.find(item => item.id === state.selectedRecord)?.testSections?.[Number(sectionIndex)] || {};
    const expectedColumn = expectedReadingColumn(section.columns);
    const actualColumn = actualReadingColumn(section.columns);
    const expected = expectedColumn ? document.getElementsByName(`test-${sectionIndex}-${rowIndex}-${expectedColumn}`)[0]?.value || "" : "";
    const actual = actualColumn ? document.getElementsByName(`test-${sectionIndex}-${rowIndex}-${actualColumn}`)[0]?.value || "" : "";
    const output = document.querySelector(`[data-percent-error="${key}"]`);
    if (output) output.value = calculatePercentError(expected, actual);
  };
  document.querySelectorAll("[data-error-source]").forEach(input => {
    input.addEventListener("input", () => recalculate(input.dataset.errorSource));
    recalculate(input.dataset.errorSource);
  });
}

function bindReadingAverageCalculations() {
  const recalculate = key => {
    const [sectionIndex, rowIndex] = key.split("-");
    const section = state.data.records.find(item => item.id === state.selectedRecord)?.testSections?.[Number(sectionIndex)] || {};
    const readingColumns = (section.columns || []).filter(column => /^Reading \d+$/i.test(column));
    const values = readingColumns.map(column => document.getElementsByName(`test-${sectionIndex}-${rowIndex}-${column}`)[0]?.value || "");
    const output = document.querySelector(`[data-reading-average="${key}"]`);
    if (output) output.value = calculateReadingAverage(values);
  };
  document.querySelectorAll("[data-reading-average-source]").forEach(input => {
    input.addEventListener("input", () => recalculate(input.dataset.readingAverageSource));
    recalculate(input.dataset.readingAverageSource);
  });
}

function bindInstrumentDataControls() {
  document.querySelectorAll("[data-instrument-data]").forEach(container => {
    const fields = JSON.parse(container.dataset.instrumentFields || "[]");
    const instruments = state.data.instruments || [];
    const rows = container.querySelector("[data-instrument-rows]");
    const reindex = () => {
      rows.querySelectorAll("[data-instrument-row]").forEach((row, index) => {
        row.dataset.instrumentRow = String(index);
        const number = row.querySelector("strong");
        if (number) number.textContent = String(index + 1);
        row.querySelectorAll("[data-instrument-select]").forEach(select => {
          select.name = `instrument-${index}-register`;
        });
        row.querySelectorAll("input").forEach(input => {
          const key = input.name.split("-").slice(2).join("-");
          input.name = `instrument-${index}-${key}`;
        });
        const remove = row.querySelector("[data-remove-instrument]");
        if (remove) {
          remove.dataset.removeInstrument = String(index);
          remove.disabled = index < 1;
        }
      });
    };
    rows.addEventListener("change", event => {
      const select = event.target.closest("[data-instrument-select]");
      if (!select) return;
      const row = select.closest("[data-instrument-row]");
      const instrument = instruments[Number(select.value)];
      if (!row || !instrument) return;
      for (const field of fields) {
        const input = row.querySelector(`[data-instrument-field="${CSS.escape(field.key)}"]`);
        if (input) input.value = instrumentValueForField(instrument, field);
      }
    });
    container.querySelector("[data-add-instrument]")?.addEventListener("click", () => {
      rows.insertAdjacentHTML("beforeend", renderInstrumentDataRow(fields, {}, rows.querySelectorAll("[data-instrument-row]").length));
      reindex();
    });
    rows.addEventListener("click", event => {
      const button = event.target.closest("[data-remove-instrument]");
      if (!button) return;
      if (rows.querySelectorAll("[data-instrument-row]").length <= 2) return;
      button.closest("[data-instrument-row]")?.remove();
      reindex();
    });
    reindex();
  });
}

function bindSignOffControls() {
  const signatories = state.data.signatories || [];
  document.querySelectorAll("[data-signoff-canvas]").forEach(canvas => {
    const key = canvas.dataset.signoffCanvas;
    const hidden = document.querySelector(`[name="signoff-${key}-manualSignatureImage"]`);
    const preview = canvas.closest(".signoff-card").querySelector(".signature-preview-box");
    const ctx = canvas.getContext("2d");
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111827";
    let drawing = false;
    const point = event => {
      const rect = canvas.getBoundingClientRect();
      const touch = event.touches?.[0];
      return {
        x: (touch?.clientX ?? event.clientX) - rect.left,
        y: (touch?.clientY ?? event.clientY) - rect.top
      };
    };
    const start = event => {
      if (canvas.closest(".signoff-card").querySelector("[data-signoff-select]")?.disabled) return;
      event.preventDefault();
      drawing = true;
      const p = point(event);
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    };
    const move = event => {
      if (!drawing) return;
      event.preventDefault();
      const p = point(event);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    };
    const end = () => {
      if (!drawing) return;
      drawing = false;
      hidden.value = canvas.toDataURL("image/png");
      preview.innerHTML = `<img class="signature-preview" src="${hidden.value}" alt="One-time signature">`;
    };
    canvas.addEventListener("mousedown", start);
    canvas.addEventListener("mousemove", move);
    window.addEventListener("mouseup", end);
    canvas.addEventListener("touchstart", start, { passive: false });
    canvas.addEventListener("touchmove", move, { passive: false });
    canvas.addEventListener("touchend", end);
  });
  document.querySelectorAll("[data-clear-signoff-canvas]").forEach(button => {
    button.addEventListener("click", () => {
      const key = button.dataset.clearSignoffCanvas;
      const canvas = document.querySelector(`[data-signoff-canvas="${key}"]`);
      const hidden = document.querySelector(`[name="signoff-${key}-manualSignatureImage"]`);
      const preview = button.closest(".signoff-card").querySelector(".signature-preview-box");
      canvas.getContext("2d").clearRect(0, 0, canvas.width, canvas.height);
      hidden.value = "";
      preview.innerHTML = `<span class="muted">No signature applied</span>`;
    });
  });
  document.querySelectorAll("[data-signoff-select]").forEach(select => {
    select.addEventListener("change", () => {
      const key = select.dataset.signoffSelect;
      const signatory = signatories.find(item => item.id === select.value);
      const nameInput = document.querySelector(`[name="signoff-${key}-name"]`);
      const dateInput = document.querySelector(`[name="signoff-${key}-signedDate"]`);
      const manualInput = document.querySelector(`[name="signoff-${key}-manualSignatureImage"]`);
      const preview = select.closest(".signoff-card").querySelector(".signature-preview-box");
      if (signatory) {
        nameInput.value = signatory.fullName;
        if (!dateInput.value) dateInput.value = new Date().toISOString().slice(0, 10);
        manualInput.value = "";
        preview.innerHTML = signatory.signatureImage
          ? `<img class="signature-preview" src="${escape(signatory.signatureImage)}" alt="${escape(signatory.fullName)} signature">`
          : `<span class="muted">Registered user has no signature image</span>`;
      } else {
        preview.innerHTML = `<span class="muted">No signature applied</span>`;
      }
    });
  });
  document.querySelectorAll("[data-signoff-file]").forEach(input => {
    input.addEventListener("change", event => {
      const file = event.target.files?.[0];
      if (!file) return;
      const key = input.dataset.signoffFile;
      const hidden = document.querySelector(`[name="signoff-${key}-manualSignatureImage"]`);
      const preview = input.closest(".signoff-card").querySelector(".signature-preview-box");
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = 560;
          canvas.height = 150;
          const ctx = canvas.getContext("2d");
          const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
          const w = image.width * scale;
          const h = image.height * scale;
          ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
          hidden.value = canvas.toDataURL("image/png");
          preview.innerHTML = `<img class="signature-preview" src="${hidden.value}" alt="One-time signature">`;
        };
        image.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  });
}

async function saveRecord(record, status) {
  const payload = collectRecord(record, status);
  stampPi208DateTime(record, payload, status);
  if (status === "Done") {
    const errors = validateDonePayload(record, payload);
    if (errors.length) {
      window.alert(formatDoneValidationErrors(errors));
      return;
    }
  }
  await api(`/api/records/${record.id}`, { method: "PUT", body: JSON.stringify(payload) });
  await loadData();
  state.selectedRecord = record.id;
  render();
}

async function exportCurrentRecordPdf(record) {
  if (!can("pdf:export")) {
    window.alert("PDF export access required.");
    return;
  }
  const payload = collectRecord(record, record.status);
  stampPi208DateTime(record, payload, record.status);
  await api(`/api/records/${record.id}`, { method: "PUT", body: JSON.stringify(payload) });
  await loadData();
  window.open(`/api/records/${record.id}/pdf?token=${encodeURIComponent(state.token)}`, "_blank");
}

function localDateStamp() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function localTimeStamp() {
  const date = new Date();
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function stampPi208DateTime(record, payload, status) {
  return;
}

function exportPdf(recordId) {
  if (!can("pdf:export")) {
    window.alert("PDF export access required.");
    return;
  }
  window.open(`/api/records/${recordId}/pdf?token=${encodeURIComponent(state.token)}`, "_blank");
}

async function render() {
  if (!state.token) return renderLogin();
  await refreshSession();
  if (!state.data.projects) {
    await loadData();
  }
  if (!canPage(state.view)) {
    if (!state.explicitViewRequested && state.view === "dashboard") {
      state.view = firstAllowedView();
    } else {
      return shell(accessDeniedPage(state.view));
    }
  }
  const views = {
    dashboard: renderDashboard,
    projects: renderProjects,
    templates: renderTemplates,
    records: renderRecords,
    ncr: renderNcrModule,
    signatures: renderSignatures,
    users: renderUsers
  };
  if (!views[state.view]) {
    state.view = firstAllowedView();
  }
  shell(views[state.view]());
  if (state.selectedItp) {
    bindItpEditor();
  } else {
  if (state.view === "templates") bindTemplates();
  if (state.view === "projects") bindProjects();
  if (state.view === "records") bindRecords();
  if (state.view === "ncr") bindNcr();
  if (state.view === "signatures") bindSignatures();
  if (state.view === "users") bindUsers();
  }
  const forceLogout = document.querySelector("#forceLogout");
  if (forceLogout) forceLogout.addEventListener("click", logout);
}

render().catch(error => {
  app.innerHTML = `<main class="panel"><p class="error">${escape(error.message)}</p></main>`;
});
