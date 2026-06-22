const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 8040);
const HOST = process.env.HOST || "0.0.0.0";
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, "data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(ROOT, "public");
const LOGO_PATH = path.join(PUBLIC_DIR, "assets", "plummers-logo.png");

const sessions = new Map();

const categories = ["MCC", "SWR Fabrication", "Electrical Equipment Installation", "Kiosk Substation"];
const mergedIntoPi208DocumentNumbers = new Set(["PI-TRF-204", "PI-TRF-205", "PI-TRF-206", "PI-TRF-207", "PI-TRF-323"]);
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
const legacyCategoryNames = {
  "Electrical Installation": "Electrical Equipment Installation"
};

const legacyRecordStatuses = {
  "Save Draft": "Draft",
  "On going": "Ongoing",
  Draft: "Draft",
  Submitted: "Ongoing",
  Approved: "Project Controller Approved",
  Done: "Done",
  "Project Controller Reviewed": "Supervisor Approved",
  "QA Inspector Approved": "Project Controller Approved",
  "Ready for Client Review": "Client Review",
  "Under Client Review": "Client Review",
  "Approved by Client": "Client Signed",
  "Final Signed Package": "Final PDF Generated"
};

const itrStatuses = [
  "Draft",
  "Ongoing",
  "Done",
  "Supervisor Approved",
  "Project Controller Approved",
  "Client Review",
  "Client Signed",
  "Rejected / Revision Required",
  "Final PDF Generated"
];

const ncrTypes = ["NCR", "Punch List"];
const ncrPriorities = ["Low", "Medium", "High", "Critical"];
const ncrStatuses = ["Raised", "Under Review", "Accepted as NCR", "Action Required", "In Progress", "Ready for QA Review", "QA Accepted", "Ready for Client Review", "Client Accepted", "Closed", "Rejected / Not Accepted"];
const punchStatuses = ["Open", "In Progress", "Ready for Review", "Closed", "Rejected / Rework Required"];
const punchCategories = ["Documentation", "Electrical", "Mechanical", "Fabrication", "Painting / Coating", "Testing", "Labelling", "Client Comment", "Other"];

const roleNames = ["Admin", "Management", "Project Controller", "Supervisor", "Tester", "Doc Control", "Client"];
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
    jobRestriction: "Required"
  }
};

function cloneRolePermissions(config) {
  return JSON.parse(JSON.stringify(config || {}));
}

function normalizeRolePermissionsConfig(config = {}) {
  const normalized = cloneRolePermissions(rolePermissions);
  for (const role of roleNames) {
    const source = config[role] || {};
    const defaultRole = rolePermissions[role] || {};
    normalized[role] = {
      pages: [...new Set(Array.isArray(source.pages) ? source.pages : normalized[role].pages)].filter(Boolean),
      permissions: [...new Set([
        ...(Array.isArray(source.permissions) ? source.permissions : normalized[role].permissions)
      ])].filter(Boolean),
      jobRestriction: ["No", "Optional", "Required"].includes(source.jobRestriction)
        ? source.jobRestriction
        : defaultRole.jobRestriction || "No"
    };
  }
  if (!normalized.Admin.pages.includes("users")) normalized.Admin.pages.push("users");
  if (!normalized.Admin.permissions.includes("users:manage")) normalized.Admin.permissions.push("users:manage");
  if (!normalized.Admin.permissions.includes("view")) normalized.Admin.permissions.push("view");
  if (normalized.Management) {
    const blockedManagementPermissions = new Set([
      "users:manage",
      "project:write",
      "templates:write",
      "templates:delete",
      "itr:write",
      "itr:pc-review",
      "itr:approve",
      "itr:delete",
      "itp:write",
      "itp:approve",
      "itp:issue",
      "package:client-review",
      "package:client-sign",
      "ncr:write",
      "ncr:close",
      "ncr:delete",
      "signatures:write",
      "signatures:approve"
    ]);
    normalized.Management.permissions = [...new Set([...(normalized.Management.permissions || []), "pdf:export", "view"])]
      .filter(permission => !blockedManagementPermissions.has(permission));
  }
  return normalized;
}

function buildRoles(config) {
  return Object.fromEntries(Object.entries(normalizeRolePermissionsConfig(config)).map(([role, roleConfig]) => [
    role,
    [...new Set([...(roleConfig.permissions || []), ...(roleConfig.pages || []).map(page => `page:${page}`)])]
  ]));
}

let activeRolePermissions = normalizeRolePermissionsConfig(rolePermissions);
let roles = buildRoles(activeRolePermissions);

function jobRestrictionForRole(role) {
  return activeRolePermissions?.[role]?.jobRestriction || rolePermissions?.[role]?.jobRestriction || "No";
}

function roleUsesJobRestriction(role) {
  return jobRestrictionForRole(role) !== "No";
}

function roleRequiresJobNumbers(role) {
  return jobRestrictionForRole(role) === "Required";
}

const legacyRoleNames = {
  admin: "Admin",
  ADMIN: "Admin",
  administrator: "Admin",
  Administrator: "Admin",
  QA: "Project Controller",
  qa: "Project Controller",
  "QA Inspector": "Project Controller",
  "qa inspector": "Project Controller",
  "QA Manager": "Project Controller",
  "qa manager": "Project Controller",
  Testing: "Tester",
  testing: "Tester",
  Tester: "Tester",
  tester: "Tester",
  Production: "Tester",
  production: "Tester",
  "Project Manager": "Supervisor",
  "project manager": "Supervisor",
  "Client Reviewer": "Client",
  "client reviewer": "Client",
  Viewer: "Client",
  viewer: "Client",
  client: "Client",
  "Doc Controll": "Doc Control",
  "doc controll": "Doc Control"
};

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.pbkdf2Sync(String(password || ""), salt, 100000, 32, "sha256").toString("hex");
  return `pbkdf2$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored) return false;
  if (!String(stored).startsWith("pbkdf2$")) return stored === password;
  const [, salt] = String(stored).split("$");
  return hashPassword(password, salt) === stored;
}

function safeUser(user) {
  const { password, passwordHash, ...output } = user;
  return output;
}

function normalizeJobNumbers(value) {
  const items = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
  return [...new Set(items.map(item => String(item || "").trim()).filter(Boolean))];
}

function plummersPiTrf110Template() {
  return {
    id: "tpl-pi-trf-110-acb-test-records",
    name: "ACB Test Records",
    documentNumber: "PI-TRF-110",
    revision: "1",
    discipline: "Electrical",
    category: "MCC",
    status: "Master",
    type: "ITR Template / Test Record",
    purpose: "Used for recording ACB inspection and testing results as part of MCC / switchboard testing.",
    acceptanceCriteria: "ACB inspection and test results are satisfactory, no physical damage or missing components are present, insulation resistance is minimum 1 MΩ, contact resistance is within the manufacturer's specified limit, and ACB operation, auxiliary contacts, and safety interlocks function correctly.",
    verificationReference: "PI-TRF-110 ACB Test Records; AS/NZS 3000:2018; AS/NZS 61439.1:2016; IEC 60947-2; approved project drawings and manufacturer specifications.",
    fieldDefinitions: [
      { key: "projectName", label: "Project Name", section: "Header Information", type: "text" },
      { key: "customer", label: "Customer / Client", section: "Header Information", type: "text" },
      { key: "orderRefNo", label: "Order Ref No", section: "Header Information", type: "text" },
      { key: "plummersJobNo", label: "Plummers Job No", section: "Header Information", type: "text" },
      { key: "plummersDocNo", label: "Plummers Doc No", section: "Header Information", type: "text" },
      { key: "customerDocNo", label: "Customer Doc No", section: "Header Information", type: "text" },
      { key: "equipmentDescription", label: "Equipment Description", section: "Equipment Details", type: "text" },
      { key: "switchboardNumber", label: "Switchboard / MCC Number", section: "Equipment Details", type: "text" },
      { key: "ratedCurrent", label: "Rated Current", section: "ACB Details", type: "text" },
      { key: "ratedVoltage", label: "Rated Voltage", section: "ACB Details", type: "text" },
      { key: "ratedFrequency", label: "Rated Frequency", section: "ACB Details", type: "text" },
      { key: "serialNo", label: "Serial No", section: "ACB Details", type: "text" },
      { key: "mccDescription", label: "MCC Description", section: "ACB Details", type: "text" },
      { key: "referenceDrawing", label: "Reference Drawing", section: "ACB Details", type: "text" },
      { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
      { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
      { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" },
      { key: "instrumentSerialNo", label: "Instrument Serial No", section: "Instrument Data", type: "text" }
    ],
    checklist: [
      "Visual inspection of the ACB and its components.",
      "Ensure all components are present, correctly installed, and free from physical damage.",
      "Measure the insulation resistance of the ACB.",
      "Apply a test voltage between each pole and ground using an insulation resistance tester.",
      "Use a micro-ohmmeter to measure contact resistance.",
      "Measure the resistance across the main contacts.",
      "Verify the manual and electrical racking mechanisms.",
      "Rack the breaker in and out manually and observe for smooth operation.",
      "Use control power to electrically rack the breaker in and out.",
      "Open and close the ACB using its remote control circuit where applicable.",
      "Verify the mechanical operation of the ACB.",
      "Manually operate the breaker open and close several times.",
      "Perform manual/electrical charging where applicable and confirm mechanism operation.",
      "Verify the operation of auxiliary contacts.",
      "Operate the breaker and check auxiliary contacts using a continuity tester or multimeter.",
      "Ensure safety interlocks function properly.",
      "Check mechanical and electrical interlocks for proper operation."
    ],
    summaryRows: [
      { activity: "Visual Inspection of Enclosure", remarks: "No physical damage or missing components." },
      { activity: "Insulation Resistance Test", remarks: "Ensure values are above 1 MΩ." },
      { activity: "Contact Resistance Test", remarks: "Contact resistance should be within the manufacturer's specified limits." },
      { activity: "Operational Test (Manual and Electrical)", remarks: "Smooth operation without binding or excessive force." },
      { activity: "Mechanical Operation Test", remarks: "Smooth and reliable operation, proper latching, and unlatching." },
      { activity: "Auxiliary Contact Test", remarks: "Auxiliary contacts operate correctly with the main contacts." },
      { activity: "Safety Interlocks Test", remarks: "Interlocks prevent operation as intended, ensuring safety." }
    ],
    testSections: [
      {
        id: "insulationClose",
        title: "Insulation Resistance Test - Breaker @ Close Position",
        criteria: "Minimum insulation resistance should be 1 MΩ.",
        reference: "AS/NZS 3000:2018, AS/NZS 61439.1:2016",
        columns: ["Test Connection", "Test Voltage", "Reading in MΩ", "Result", "Comments"],
        rows: ["L1 - Ground", "L2 - Ground", "L3 - Ground", "L1 - Neutral", "L2 - Neutral", "L3 - Neutral", "L1 - L2", "L1 - L3", "L2 - L3"]
      },
      {
        id: "insulationOpen",
        title: "Insulation Resistance Test - Breaker @ Open Position",
        criteria: "Minimum insulation resistance should be 1 MΩ.",
        reference: "AS/NZS 3000:2018, AS/NZS 61439.1:2016",
        columns: ["Test Connection", "Test Voltage", "Reading in MΩ", "Result", "Comments"],
        rows: ["L1 - Load 1", "L2 - Load 2", "L3 - Load 3"]
      },
      {
        id: "ductor",
        title: "Ductor Test - Breaker Close Position",
        criteria: "Contact resistance should be within the manufacturer's specified limit.",
        reference: "IEC 60947-2",
        columns: ["Test Mode", "Test Ampere", "L1 Micro-Ohms", "L2 Micro-Ohms", "L3 Micro-Ohms", "N Micro-Ohms", "Result", "Comments"],
        rows: ["Breaker Close Position"]
      }
    ],
    signatureRoles: ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: "PI-TRF-110_1.xlsx",
    revisionHistory: [{ revision: "1", date: "2026-05-27", description: "Created from PI-TRF-110 ACB Test Records reference workbook" }]
  };
}

function plummersPiTrf118Template() {
  return {
    id: "tpl-pi-trf-118-lv-switchgear-checklist",
    name: "LV Switchgear Checklist",
    documentNumber: "PI-TRF-118",
    revision: "0",
    discipline: "Electrical",
    category: "MCC",
    status: "Master",
    type: "ITR Template / Checklist",
    purpose: "Used for recording LV switchgear inspection checks as part of MCC / switchboard quality inspection and testing.",
    acceptanceCriteria: "LV switchgear inspection activities are complete, documented, and compliant with project requirements, AS/NZS 3000, AS/NZS 3008, AS/NZS 61439, AS 4506, AS 1319, and AS/NZS ISO 9001 requirements where applicable.",
    verificationReference: "PI-TRF-118 LV Switchgear Checklist; project scope and specifications; AS/NZS 3000; AS/NZS 3008; AS/NZS 61439; AS 4506; AS 1319; AS/NZS ISO 9001.",
    fieldDefinitions: [
      { key: "projectName", label: "Project Name", section: "Header Information", type: "text" },
      { key: "customer", label: "Customer / Client", section: "Header Information", type: "text" },
      { key: "orderRefNo", label: "Order Ref No", section: "Header Information", type: "text" },
      { key: "plummersJobNo", label: "Plummers Job No", section: "Header Information", type: "text" },
      { key: "plummersDocNo", label: "Plummers Doc No", section: "Header Information", type: "text" },
      { key: "customerDocNo", label: "Customer Doc No", section: "Header Information", type: "text" }
    ],
    checklist: [
      "Contract Review - All project scope and specifications reviewed.",
      "Contract Review - Contractual and client-specific requirements understood and documented.",
      "Incoming Material Inspection - MCC components (switchgear, busbars, relays, VSDs) verified for compliance with AS/NZS 61439.",
      "Incoming Material Inspection - Visual inspection of parts completed and free from damage.",
      "Incoming Material Inspection - Certificates and accompanying documentation reviewed and approved.",
      "Internal Wiring Inspection - Internal wiring routed neatly, and terminations properly crimped/labeled.",
      "Internal Wiring Inspection - Compliance with AS/NZS 3008 for cable sizing and routing.",
      "Internal Wiring Inspection - Continuity testing of wiring completed and results documented.",
      "Busbar Inspection - Busbars securely mounted and insulated as per AS/NZS 61439.",
      "Busbar Inspection - Joint connections tight, with appropriate torque applied.",
      "Busbar Inspection - Clearance and creepage distances meet design and standards.",
      "Paint and Coating Inspection - Verify uniformity of the paint finish, free from defects like bubbles or drips.",
      "Paint and Coating Inspection - Confirm paint thickness measurements are as specified and compliant with AS 4506.",
      "Paint and Coating Inspection - Ensure protective coatings are applied to all necessary areas.",
      "Grounding and Bonding Check - Grounding connections inspected and meet AS/NZS 3000.",
      "Grounding and Bonding Check - All metal enclosures and components bonded effectively.",
      "Insulation Resistance & Hi-Pot Testing - Insulation resistance measured between phases and ground.",
      "Insulation Resistance & Hi-Pot Testing - No breakdown or significant leakage current should be observed.",
      "Insulation Resistance & Hi-Pot Testing - Test results meet minimum standards and documented.",
      "Protection Device Verification - Breakers, fuses, arc sensors and relays tested for proper operation.",
      "Protection Device Verification - Test results reviewed and approved by client or inspector.",
      "Functional Testing - MCC modules, including DOL starters and relays, were tested for operational functionality (through bench testing only).",
      "Functional Testing - Motor starting and stopping sequences verified.",
      "Functional Testing - Emergency stop, alarms, and overload protection tested and operational.",
      "Labeling and Signage Check - All components labeled clearly per AS 1319 and project standards.",
      "Labeling and Signage Check - Safety signage installed in visible and appropriate locations.",
      "Labeling and Signage Check - Labels durable and resistant to environmental conditions.",
      "Final Visual Inspection - MCC installation checked for cleanliness and proper alignment.",
      "Final Visual Inspection - No loose wires, debris, or unfinished tasks present.",
      "Final Visual Inspection - Inspection signed off by responsible parties.",
      "Documentation Review and Final Handover - Test reports, manuals, and as-built drawings compiled and reviewed.",
      "Documentation Review and Final Handover - Documentation complete as per AS/NZS ISO 9001 requirements.",
      "Documentation Review and Final Handover - Final handover approved by client and quality assurance team."
    ],
    summaryRows: [
      { activity: "Contract Review", remarks: "Project scope, specifications, and client-specific requirements reviewed." },
      { activity: "Incoming Material Inspection", remarks: "MCC components, certificates, and accompanying documentation reviewed." },
      { activity: "Internal Wiring Inspection", remarks: "Wiring, terminations, labelling, cable sizing, routing, and continuity verified." },
      { activity: "Busbar Inspection", remarks: "Busbar mounting, insulation, torque, clearance, and creepage checked." },
      { activity: "Paint and Coating Inspection", remarks: "Paint finish, coating condition, and thickness verified." },
      { activity: "Grounding and Bonding Check", remarks: "Grounding and bonding inspected against AS/NZS 3000." },
      { activity: "Insulation Resistance & Hi-Pot Testing", remarks: "Insulation resistance and leakage condition reviewed." },
      { activity: "Protection Device Verification", remarks: "Breakers, fuses, arc sensors, and relays checked for operation." },
      { activity: "Functional Testing", remarks: "MCC modules, motor sequences, emergency stops, alarms, and overload protection verified." },
      { activity: "Labeling and Signage Check", remarks: "Labels and safety signage checked for clarity, durability, and location." },
      { activity: "Final Visual Inspection", remarks: "Cleanliness, alignment, loose wiring, debris, and completion status inspected." },
      { activity: "Documentation Review and Final Handover", remarks: "Reports, manuals, as-built drawings, and handover documentation reviewed." }
    ],
    testSections: [],
    signatureRoles: ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: "PI-TRF-118_0.xlsx",
    revisionHistory: [{ revision: "0", date: "2026-05-27", description: "Created from PI-TRF-118 LV Switchgear Checklist reference workbook" }]
  };
}

function plummersPiTrf105Template() {
  const headerFields = [
    { key: "projectName", label: "Project Name", section: "Header Information", type: "text" },
    { key: "customer", label: "Customer / Client", section: "Header Information", type: "text" },
    { key: "orderRefNo", label: "Order Ref No", section: "Header Information", type: "text" },
    { key: "plummersJobNo", label: "Plummers Job No", section: "Header Information", type: "text" },
    { key: "plummersDocNo", label: "Plummers Doc No", section: "Header Information", type: "text" },
    { key: "customerDocNo", label: "Customer Doc No", section: "Header Information", type: "text" }
  ];
  return {
    id: "tpl-pi-trf-105-mcc-ductor-test",
    name: "MCC Ductor Test Record",
    documentNumber: "PI-TRF-105",
    revision: "0",
    discipline: "Electrical",
    category: "MCC",
    status: "Master",
    type: "ITR Template / Test Record",
    purpose: "Used for recording MCC busbar ductor test readings, including phase, neutral, incomer, and earth joint measurements.",
    acceptanceCriteria: "Using a micro-ohmmeter, recorded ductor readings are acceptable at <= 10 µΩ for busbars 50 x 6.3 mm and above, unless otherwise specified by the approved project requirements.",
    verificationReference: "PI-TRF-105 MCC Ductor Test; approved project drawings; project specifications; AS/NZS 61439; manufacturer requirements.",
    fieldDefinitions: [
      ...headerFields,
      { key: "equipmentDescription", label: "Equipment Description", section: "Equipment Details", type: "text" },
      { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
      { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
      { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" },
      { key: "instrumentSerialNo", label: "Instrument Serial No", section: "Instrument Data", type: "text" },
    ],
    checklist: [
      "Micro-ohmmeter and calibration status verified before testing.",
      "Phase top bar ductor readings recorded for red, white, and blue phase joints.",
      "Neutral incomer ductor readings recorded.",
      "Neutral top bar ductor readings recorded.",
      "Phase incomer ductor readings recorded for red, white, and blue phase joints.",
      "Earth ductor readings recorded.",
      "Readings reviewed against the acceptance criteria.",
      "Top bar, incomer, and witness sign-off completed."
    ],
    summaryRows: [
      { activity: "Phase Top Bar Test", remarks: "Red, white, and blue phase top bar joint readings recorded." },
      { activity: "Neutral Incomer Test", remarks: "Neutral incomer joint readings recorded." },
      { activity: "Neutral Top Bar Test", remarks: "Neutral top bar readings recorded by tier." },
      { activity: "Phase Incomer Test", remarks: "Red, white, and blue phase incomer readings recorded." },
      { activity: "Earth Test", remarks: "Earth joint readings recorded." }
    ],
    testSections: [
      {
        id: "phaseTopBarFront",
        title: "Phase Top Bar - Front Tiers",
        criteria: "Acceptable reading: <= 10 µΩ for busbars 50 x 6.3 mm and above.",
        reference: "PI-TRF-105",
        columns: ["Tier", "Red Joint 1", "Red Joint 2", "White Joint 1", "White Joint 2", "Blue Joint 1", "Blue Joint 2", "Result"],
        rows: ["09F", "08F", "07F", "06F", "05F", "04F", "03F", "02F", "01F", "1F", "2F", "3F", "4F", "5F", "6F", "7F", "8F", "9F"]
      },
      {
        id: "phaseTopBarRear",
        title: "Phase Top Bar - Rear Tiers",
        criteria: "Acceptable reading: <= 10 µΩ for busbars 50 x 6.3 mm and above.",
        reference: "PI-TRF-105",
        columns: ["Tier", "Red Joint 1", "Red Joint 2", "White Joint 1", "White Joint 2", "Blue Joint 1", "Blue Joint 2", "Result"],
        rows: ["09R", "08R", "07R", "06R", "05R", "04R", "03R", "02R", "01R", "1R", "2R", "3R", "4R", "5R", "6R", "7R", "8R", "9R"]
      },
      {
        id: "neutralIncomer",
        title: "Neutral Incomer",
        criteria: "Record neutral incomer joint readings.",
        reference: "PI-TRF-105",
        columns: ["Tier", "Joint 1", "Joint 2", "Joint 3", "Joint 4", "Joint 5", "Joint 6", "Joint 7", "Joint 8", "Joint 9", "Joint 10", "Joint 11", "Result"],
        rows: ["Neutral Incomer"]
      },
      {
        id: "neutralTopBar",
        title: "Neutral Top Bar",
        criteria: "Record neutral top bar readings by tier.",
        reference: "PI-TRF-105",
        columns: ["Tier", "Joint 1", "Joint 2", "Joint 3", "Joint 4", "Joint 5", "Result"],
        rows: ["09F", "08F", "07F", "06F", "05F", "04F", "03F", "02F", "01F", "9F", "8F", "7F", "6F", "5F", "4F", "3F", "2F", "1F", "09R", "08R", "07R", "06R", "05R", "04R", "03R", "02R", "01R", "9R", "8R", "7R", "6R", "5R", "4R", "3R", "2R", "1R"]
      },
      {
        id: "phaseIncomer",
        title: "Phase Incomer",
        criteria: "Record red, white, and blue phase incomer joint readings.",
        reference: "PI-TRF-105",
        columns: ["Tier", "Red Joint 1", "Red Joint 2", "Red Joint 3", "Red Joint 4", "Red Joint 5", "Red Joint 6", "Red Joint 7", "White Joint 1", "White Joint 2", "White Joint 3", "White Joint 4", "White Joint 5", "White Joint 6", "White Joint 7", "Blue Joint 1", "Blue Joint 2", "Blue Joint 3", "Blue Joint 4", "Blue Joint 5", "Blue Joint 6", "Blue Joint 7", "Blue Joint 8", "Result"],
        rows: ["Phase Incomer"]
      },
      {
        id: "earth",
        title: "Earth",
        criteria: "Record earth joint readings.",
        reference: "PI-TRF-105",
        columns: ["Joint", "09F", "08F", "07F", "06F", "05F", "04F", "03F", "02F", "01F", "00F", "1F", "2F", "3F", "4F", "5F", "6F", "7F", "8F", "9F", "Result"],
        rows: ["1", "2", "3", "4"]
      }
    ],
    signatureRoles: ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: "PI-TRF-105_0.xlsx",
    revisionHistory: [{ revision: "0", date: "2026-05-27", description: "Created from PI-TRF-105 MCC Ductor Test reference workbook" }]
  };
}

function standardMccFieldDefinitions(extra = []) {
  return [
    { key: "projectName", label: "Project Name", section: "Header Information", type: "text" },
    { key: "customer", label: "Customer / Client", section: "Header Information", type: "text" },
    { key: "orderRefNo", label: "Order Ref No", section: "Header Information", type: "text" },
    { key: "plummersJobNo", label: "Plummers Job No", section: "Header Information", type: "text" },
    { key: "plummersDocNo", label: "Plummers Doc No", section: "Header Information", type: "text" },
    { key: "customerDocNo", label: "Customer Doc No", section: "Header Information", type: "text" },
    { key: "equipmentDescription", label: "Equipment Description", section: "Equipment Details", type: "text" },
    { key: "switchboardNumber", label: "Switchboard / MCC Number", section: "Equipment Details", type: "text" },
    { key: "referenceDrawing", label: "Drawing Reference", section: "Equipment Details", type: "text" },
    ...extra
  ];
}

function simpleMccTemplate(config) {
  return {
    id: `tpl-${slug(config.documentNumber)}-${slug(config.name)}`,
    discipline: "Electrical",
    category: "MCC",
    status: "Master",
    type: config.type || "ITR Template / Test Record",
    purpose: config.purpose,
    acceptanceCriteria: config.acceptanceCriteria,
    verificationReference: config.verificationReference,
    fieldDefinitions: standardMccFieldDefinitions(config.fields || []),
    checklist: config.checklist,
    summaryRows: config.summaryRows || [],
    testSections: config.testSections || [],
    signatureRoles: config.signatureRoles || ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: config.sourceFile,
    revisionHistory: [{ revision: config.revision, date: "2026-05-27", description: `Created from ${config.sourceFile} reference workbook` }],
    ...config
  };
}

function atsTemplateFieldDefinitions() {
  return [
    ...standardMccFieldDefinitions().filter(field => field.section === "Header Information"),
    { key: "atsDescription", label: "ATS Description", section: "Equipment Data", type: "text" },
    { key: "atsSerialNo", label: "Serial No", section: "Equipment Data", type: "text" },
    { key: "atsRating", label: "ATS Rating", section: "Equipment Data", type: "text" }
  ];
}

function atsChecklistItems() {
  return [];
}

function atsSummaryRows() {
  return [
    { activity: "Visual Inspection", remarks: "No physical damage, proper labelling, and correct configuration." },
    { activity: "Manual Operation Test", remarks: "ATS should operate smoothly without excessive force or misalignment." },
    { activity: "Simulated Power Failure Test", remarks: "ATS should transfer to emergency power within specified time delay." },
    { activity: "Return to Normal Power Test", remarks: "ATS should return to normal power within specified retransfer delay." }
  ];
}

function atsTestSections() {
  return [
    {
      id: "atsVisualInspection",
      title: "1. Visual Inspection",
      criteria: "ATS visual inspection checks are complete and acceptable.",
      reference: "",
      columns: ["Inspection Item", "Checked", "Result", "Comments"],
      rows: [
        "Check for physical condition, damage, corrosion, or loose components.",
        "Verify proper labelling of terminals, control circuits, and wiring.",
        "Ensure correct ATS model, rating, and specifications as per design.",
        "Inspect the enclosure for proper sealing and protection.",
        "Check indicator lights, control panel, and mechanical interlocks."
      ]
    },
    {
      id: "atsManualOperation",
      title: "2.1 Manual Operation Test",
      criteria: "ATS manually transfers between normal and emergency power sources smoothly.",
      reference: "",
      columns: ["Test Step", "Checked", "Result", "Comments"],
      rows: [
        "Manually transfer the ATS between the normal and emergency power sources.",
        "Verify smooth mechanical movement and correct contact engagement."
      ]
    },
    {
      id: "atsAutomaticTransfer",
      title: "2.2 Automatic Transfer Test - Simulated Power Failure",
      criteria: "ATS detects power failure and transfers to emergency power in accordance with project requirements.",
      reference: "",
      columns: ["Test Step", "Checked", "Result", "Comments"],
      rows: [
        "Simulate a power failure by turning off the normal source.",
        "Observe ATS response.",
        "ATS detects failure and initiates transfer sequence.",
        "ATS sends start command to backup generator.",
        "ATS transfers load to emergency power when generator stabilises."
      ]
    },
    {
      id: "atsReturnToNormal",
      title: "2.3 Return to Normal Power Test",
      criteria: "ATS returns to normal power and sends stop signal to generator after the applicable delay.",
      reference: "",
      columns: ["Test Step", "Checked", "Result", "Comments"],
      rows: [
        "Restore the normal power source.",
        "Observe ATS response.",
        "ATS detects normal power restoration.",
        "ATS waits for a stable period or transfer delay.",
        "ATS switches back to the normal power source.",
        "ATS sends stop signal to the generator."
      ]
    },
  ];
}

function relayTemplateFieldDefinitions() {
  return [
    ...standardMccFieldDefinitions().filter(field => field.section === "Header Information"),
    { key: "relayDescription", label: "Description", section: "Equipment Data", type: "text" },
    { key: "relayDrawingReference", label: "Drawing Reference", section: "Equipment Data", type: "text" },
    { key: "relaySerialNo", label: "Serial No", section: "Equipment Data", type: "text" }
  ];
}

function relayChecklistItems() {
  return [];
}

function relaySummaryRows() {
  return [
    { activity: "Visual Inspection", remarks: "No visible damage and correct labelling." },
    { activity: "Power-On Test", remarks: "Relay powers on correctly with no error messages." },
    { activity: "Wiring and Terminal Verification", remarks: "Wiring matches the schematic, with no loose or incorrect connections." }
  ];
}

function relayTestSections() {
  return [
    {
      id: "relayVisualInspection",
      title: "1. Visual Inspection",
      criteria: "Protection relay visual inspection checks are complete and acceptable.",
      reference: "",
      columns: ["Inspection Item", "Checked", "Result", "Comments"],
      rows: [
        "Check for physical condition, damage, scratches, loose parts, or defects.",
        "Verify relay model and serial number against project specifications.",
        "Confirm proper labelling of terminals and connections."
      ]
    },
    {
      id: "relayPowerOnTest",
      title: "2. Power-On Test",
      criteria: "Protection relay powers on and displays normal startup indications.",
      reference: "",
      columns: ["Test Step", "Checked", "Result", "Comments"],
      rows: [
        "Apply the rated AC/DC power supply to the relay.",
        "Verify relay power on without errors.",
        "Check LED indications and display operation.",
        "Confirm the startup sequence and default screen display.",
        "Verify relay settings match the settings provided by the client, if applicable."
      ]
    },
    {
      id: "relayWiringTerminalVerification",
      title: "3. Wiring and Terminal Verification",
      criteria: "Protection relay wiring and terminal connections match approved schematics.",
      reference: "",
      columns: ["Check Item", "Checked", "Result", "Comments"],
      rows: [
        "Inspect control wiring connections against the wiring diagram.",
        "Check continuity of power supply terminals.",
        "Check continuity of trip and alarm ports.",
        "Check continuity of communication ports.",
        "Ensure correct polarity and grounding."
      ]
    }
  ];
}

function pi115FieldDefinitions() {
  return [
    ...standardMccFieldDefinitions().filter(field => field.section === "Header Information"),
    { key: "serialNo", label: "Serial No", section: "Equipment Data", type: "text" },
    { key: "schematicReference", label: "Schematic and Drawing Reference", section: "Equipment Data", type: "text" },
    { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
    { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
    { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" },
    { key: "instrumentSerialNo", label: "Instrument Serial No", section: "Instrument Data", type: "text" }
  ];
}

function pi115TestSections() {
  return [
    {
      id: "arcFlashAcceptance",
      title: "Acceptance Criteria",
      criteria: "Arc flash system meets manufacturer and project requirements.",
      reference: "PI-TRF-115",
      columns: ["Test Item", "Acceptance Criteria", "Result", "Comments"],
      defaultValues: {
        "Sensor Installation": {
          "Acceptance Criteria": "Sensor must be correctly mounted, labeled, and free from damage or obstructions."
        },
        "Detection & Response": {
          "Acceptance Criteria": "The arc flash sensor must detect the simulated arc and activate the trip signal within <10ms."
        },
        "Protection Relay Activation": {
          "Acceptance Criteria": "The protection relay must receive and process the trip signal correctly."
        },
        "Breaker Operation": {
          "Acceptance Criteria": "Associated breakers must receive the trip command and operate per design."
        },
        "Communication & Logging": {
          "Acceptance Criteria": "The system must log events accurately, with correct timestamp and event details."
        },
        "System Reset": {
          "Acceptance Criteria": "The system must return to normal conditions without residual alarms or unintended trips."
        }
      },
      rows: ["Sensor Installation", "Detection & Response", "Protection Relay Activation", "Breaker Operation", "Communication & Logging", "System Reset"]
    },
    {
      id: "arcFlashTripTime",
      title: "Arc Flash Trip Time Test",
      criteria: "Within manufacturer's specified values, typically <10ms.",
      reference: "IEC 60255 & Manufacturer Data Sheet",
      columns: ["MCC Tier / Cable Zone", "Test Current With Arc Flash", "Expected Trip Time (s)", "Actual Trip Time (s)", "Result", "Comments"],
      rows: Array.from({ length: 10 }, (_, index) => String(index + 1)),
      allowAddRows: true,
      copyDownColumns: ["Test Current With Arc Flash"]
    }
  ];
}

function pi117FieldDefinitions() {
  return [
    ...standardMccFieldDefinitions().filter(field => field.section === "Header Information"),
    { key: "mccDescription", label: "MCC Description", section: "Equipment Data", type: "text" },
    { key: "rating", label: "Rating", section: "Equipment Data", type: "text" },
    { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
    { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
    { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" },
    { key: "instrumentSerialNo", label: "Instrument Serial No", section: "Instrument Data", type: "text" }
  ];
}

function pi117TestSections() {
  return [
    {
      id: "insulationResistance",
      title: "Insulation Resistance Test",
      criteria: "Minimum 1 MΩ for circuits up to 500V.",
      reference: "AS/NZS 61439.1:2016 and AS/NZS 61439.2:2016",
      columns: ["Test Connection", "Test Voltage", "Reading in MΩ", "Result", "Comments"],
      rows: ["L1 - Ground", "L2 - Ground", "L3 - Ground", "Neutral - Ground", "L1 - Neutral", "L2 - Neutral", "L3 - Neutral", "L1 - L2", "L1 - L3", "L2 - L3"]
    },
    {
      id: "hiPot",
      title: "Hi-Pot Test",
      criteria: "No insulation breakdown or flashover during the test.",
      reference: "AS/NZS 61439.1:2016 and AS/NZS 61439.2:2016",
      columns: ["Test Item", "Test Voltage", "Duration", "Leakage Current", "Result", "Comments"],
      rows: ["Phase R - GND", "Phase W - GND", "Phase B - GND", "N - GND"],
      defaultValues: {
        "Phase R - GND": { Duration: "1 MIN" },
        "Phase W - GND": { Duration: "1 MIN" },
        "Phase B - GND": { Duration: "1 MIN" },
        "N - GND": { Duration: "1 MIN" }
      }
    }
  ];
}

function instantiateTestSections(template, sections = template.testSections || []) {
  return applyCalculatedTestValues((sections || []).map(section => ({
    id: section.id,
    title: section.title,
    criteria: section.criteria || "",
    reference: section.reference || "",
    columns: section.columns,
    optionalColumns: section.optionalColumns || [],
    enabledOptionalColumns: section.enabledOptionalColumns || [],
    columnWidths: section.columnWidths,
    pdfFontSize: section.pdfFontSize,
    allowAddRows: section.allowAddRows,
    addSetControl: section.addSetControl,
    copyDownColumns: section.copyDownColumns,
    rows: (section.rows || []).map(rowDefinition => {
      const rowLabel = typeof rowDefinition === "string" ? rowDefinition : rowDefinition.label;
      const rowMeta = typeof rowDefinition === "string" ? {} : rowDefinition;
      const defaults = section.defaultValues?.[rowLabel] || {};
      return {
        ...rowMeta,
        label: rowLabel,
        values: rowMeta.group ? {} : Object.fromEntries(testValueColumns(section).map(column => [
          column,
          defaults[column] ?? (column === "Checked" ? false : column === "Result" || /^\d+$/.test(column) || ductorReadingColumn(template, section, column) ? "N/A" : "")
        ]))
      };
    })
  })));
}

function mergeTemplateSectionsIntoRecord(record, template) {
  const previousValues = new Map();
  for (const section of record.testSections || []) {
    for (const row of section.rows || []) {
      for (const [column, value] of Object.entries(row.values || {})) {
        if (!blank(value)) previousValues.set(`${section.id || section.title}||${row.label}||${column}`, value);
      }
    }
  }
  const nextSections = instantiateTestSections(template);
  for (const section of nextSections) {
    const enabledOptionalColumns = new Set(section.enabledOptionalColumns || []);
    for (const row of section.rows || []) {
      for (const column of mergeValueColumnsForSection(record, section)) {
        const oldValue = previousValues.get(`${section.id || section.title}||${row.label}||${column}`);
        if (oldValue !== undefined) {
          row.values[column] = oldValue;
          if ((section.optionalColumns || []).includes(column)) enabledOptionalColumns.add(column);
        }
      }
    }
    section.enabledOptionalColumns = [...enabledOptionalColumns].filter(column => (section.optionalColumns || []).includes(column));
  }
  return nextSections;
}

function mergeValueColumnsForSection(record, section) {
  const columns = testValueColumns(section);
  if (["PI-TRF-207", "PI-TRF-208"].includes(record.documentNumber) && ["weatherConditions", "ambientSurfaceConditions"].includes(section.id)) {
    const firstColumn = (section.columns || [])[0];
    if (firstColumn && !columns.includes(firstColumn)) return [firstColumn, ...columns];
  }
  return columns;
}

function testValueColumns(section) {
  return [...(section.columns || []), ...(section.optionalColumns || [])]
    .filter((column, index, columns) => index > 0 && columns.indexOf(column) === index);
}

function visibleTestColumns(section) {
  const columns = section.columns || [];
  const enabled = (section.enabledOptionalColumns || []).filter(column => (section.optionalColumns || []).includes(column));
  if (!enabled.length) return columns;
  const insertIndex = columns.findIndex(column => column === "Result" || commentLikeColumn(column));
  if (insertIndex < 0) return [...columns, ...enabled];
  return [...columns.slice(0, insertIndex), ...enabled, ...columns.slice(insertIndex)];
}

function additionalMccTemplates() {
  const functionSheetColumns = ["Inspection Item", ...Array.from({ length: 20 }, (_, index) => String(index + 1))];
  const functionSheetColumnWidths = Object.fromEntries(functionSheetColumns.map(column => [column, column === "Inspection Item" ? 20 : 4]));
  const functionSheetInspectionSection = {
    id: "functionSheetChecks",
    title: "Function Sheet Inspection Items",
    criteria: "Each inspection item is checked against Function Sheet Nos. 1 to 20.",
    reference: "",
    columns: functionSheetColumns,
    columnWidths: functionSheetColumnWidths,
    pdfFontSize: 5.8,
    rows: ["Equipment Check", "Connection Check", "Control Start", "Control Stop", "Run Lamp", "Ready Lamp", "Fault Lamp", "Remote Start/Stop", "Auxiliary Check (Cont)", "Auxiliary Check (O/L)", "Auxiliary Check (Relays)", "Auxiliary Check (MCCB)", "Shunt Trip Check", "Earth Leakage Check", "Overload Trip", "Thermistor Trip", "C.T. Check Ratio", "Ammeter Check", "Transducer 20mA Check", "Label Check", "Terminal Check", "M.C.C.B. Check", "Phase Check", "Overload Communication Module", "REM Live Indicator Unit"]
  };
  return [
    simpleMccTemplate({
      name: "MCC Module Test",
      documentNumber: "PI-TRF-102",
      revision: "1",
      sourceFile: "PI-TRF-102_1.xlsx",
      purpose: "Used for recording MCC module test details, module layout references, schematic drawing revisions, ratings, RLMU details, and function sheet inspection results.",
      acceptanceCriteria: "MCC module details and function sheet inspection items are recorded, tested, and accepted against approved module layout drawings, schematic drawings, function sheets, and project requirements.",
      verificationReference: "PI-TRF-102 MCC Module Test; approved module layout drawings; approved schematic drawings; approved function sheets; project specifications.",
      fieldDefinitions: standardMccFieldDefinitions().filter(field => !["switchboardNumber", "referenceDrawing"].includes(field.key)),
      checklist: [
        "Function sheet number recorded.",
        "Tier and module number recorded.",
        "kW and amp rating recorded.",
        "Module size recorded.",
        "Module layout drawing and schematic diagram references recorded.",
        "Drawing revision recorded.",
        "RLMU requirement recorded where applicable.",
        "Function sheet inspection items checked against Function Sheet Nos. 1 to 20.",
        "Tested by, client, and witness sign-off completed."
      ],
      testSections: [
        {
          id: "moduleTestRegister",
          title: "MCC Module Test Register",
          criteria: "Module test details are complete and match approved drawings.",
          reference: "PI-TRF-102",
          columns: ["Function Sheet No", "Description", "Tier / Module No", "kW", "A", "Size", "Module Layout & Schematic", "Rev", "With RLMU", "Result", "Comments"],
          columnWidths: {
            "Function Sheet No": 9,
            Description: 24,
            "Tier / Module No": 8,
            kW: 4,
            A: 4,
            Size: 5,
            "Module Layout & Schematic": 22,
            Rev: 4,
            "With RLMU": 7,
            Result: 6,
            Comments: 7
          },
          pdfFontSize: 6.4,
          rows: Array.from({ length: 20 }, (_, index) => String(index + 1))
        },
        functionSheetInspectionSection
      ]
    }),
    simpleMccTemplate({
      name: "Final Release / Practical Completion Certificate",
      documentNumber: "PI-TRF-111",
      revision: "2",
      sourceFile: "PI-TRF-111_2.xlsx",
      type: "ITR Template / Certificate",
      purpose: "Used for final release and practical completion sign-off prior to delivery or handover.",
      acceptanceCriteria: "Required documentation, checklists, supplied goods, and release details are complete and accepted by the purchaser and Plummers representative.",
      verificationReference: "PI-TRF-111 Final Release / Practical Completion Certificate; purchase order or contract requirements; project MDR requirements.",
      fields: [
        { key: "purchaserRepresentative", label: "Purchaser Representative", section: "Release Details", type: "text" },
        { key: "plummersRepresentative", label: "Plummers Representative", section: "Release Details", type: "text" },
        { key: "deliveryDetails", label: "Delivery Details", section: "Release Details", type: "text" }
      ],
      checklist: ["Red-line as-built workshop schematic drawings", "Red-line as-built workshop single line drawings", "Red-line as-built workshop termination drawings", "Red-line as-built workshop layout drawings", "Test reports filled out and signed", "Photos taken", "Client inspection", "Plummers stickers", "Fish plate kit supplied", "Tie down brackets supplied", "Delivery note supplied", "Packing / tie down instructions supplied", "Copy of test reports supplied", "Copy of installation manuals supplied", "Copy of workshop schematic drawings supplied", "Other supplied goods checked"],
      testSections: [
        {
          id: "releaseItems",
          title: "Item Details",
          criteria: "Items listed for final release are complete and accepted.",
          reference: "PI-TRF-111",
          columns: ["Item No", "Qty", "Description / Remarks", "Result", "Comments"],
          rows: ["1", "2", "3", "4", "5"]
        },
        {
          id: "releaseChecklist",
          title: "Final Release Checklist",
          criteria: "All applicable release checklist items are completed.",
          reference: "PI-TRF-111",
          columns: ["Checklist Item", "Yes / N/A", "Result", "Remarks"],
          rows: ["Red-line as-built workshop schematic drawings", "Red-line as-built workshop single line drawings", "Red-line as-built workshop termination drawings", "Red-line as-built workshop layout drawings", "Test reports filled out and signed", "Photos taken", "Client inspection", "Plummers stickers"]
        },
        {
          id: "suppliedWithGoods",
          title: "Supplied With Goods",
          criteria: "Applicable supplied goods and documents are included.",
          reference: "PI-TRF-111",
          columns: ["Supplied Item", "Yes / N/A", "Result", "Remarks"],
          rows: ["Fish plate kit", "Tie down brackets", "Delivery details", "Delivery note", "Copy of packing / tie down instructions", "Copy of test reports", "Copy of installation manuals", "Copy of workshop schematic drawings", "Others"]
        }
      ]
    }),
    simpleMccTemplate({
      name: "ATS Test Report",
      documentNumber: "PI-TRF-112",
      revision: "1",
      sourceFile: "PI-TRF-112_1.xlsx",
      purpose: "Used for automatic transfer switch visual inspection, manual operation, automatic transfer, and return-to-normal testing.",
      acceptanceCriteria: "ATS is visually acceptable, correctly identified, mechanically sound, transfers to emergency power, returns to normal power, and meets project timing requirements.",
      verificationReference: "PI-TRF-112 ATS Test Report; approved drawings; manufacturer requirements; project specifications.",
      fieldDefinitions: atsTemplateFieldDefinitions(),
      checklist: atsChecklistItems(),
      summaryRows: atsSummaryRows(),
      testSections: atsTestSections()
    }),
    simpleMccTemplate({
      name: "MCC Protection Relay Test Report",
      documentNumber: "PI-TRF-113",
      revision: "1",
      sourceFile: "PI-TRF-113_1.xlsx",
      purpose: "Used for recording protection relay visual inspection, power-on testing, and wiring/terminal verification.",
      acceptanceCriteria: "Protection relay is free from visible damage, correctly identified, powers on correctly, and wiring/terminal checks match approved schematics.",
      verificationReference: "PI-TRF-113 MCC Protection Relay Test Report; approved schematics; relay settings; manufacturer requirements.",
      fieldDefinitions: relayTemplateFieldDefinitions(),
      checklist: relayChecklistItems(),
      summaryRows: relaySummaryRows(),
      testSections: relayTestSections()
    }),
    simpleMccTemplate({
      name: "MCC CT Current Transformer Test",
      documentNumber: "PI-TRF-114",
      revision: "2",
      sourceFile: "PI-TRF-114_2.xlsx",
      purpose: "Used for recording current transformer equipment data, ratio/polarity tests, and insulation resistance tests.",
      acceptanceCriteria: "CTs are visually acceptable, ratio readings are within specified tolerance, polarity is correct, and insulation resistance is minimum 1 MΩ.",
      verificationReference: "PI-TRF-114 MCC CT Current Transformer; IEC 61869-2; AS/NZS 60044.1; approved drawings and specifications.",
      fieldDefinitions: [
        ...standardMccFieldDefinitions().filter(field => field.section === "Header Information"),
        { key: "manufacturer", label: "Manufacturer", section: "Equipment Data", type: "text" },
        { key: "ctType", label: "Type", section: "Equipment Data", type: "text" },
        { key: "standards", label: "Standards", section: "Equipment Data", type: "text" },
        { key: "ratio", label: "Ratio", section: "Equipment Data", type: "text" },
        { key: "class", label: "Class", section: "Equipment Data", type: "text" },
        { key: "ctSerialPhaseR", label: "CT Serial No - Phase R", section: "CT Serial Numbers", type: "text" },
        { key: "ctSerialPhaseW", label: "CT Serial No - Phase W", section: "CT Serial Numbers", type: "text" },
        { key: "ctSerialPhaseB", label: "CT Serial No - Phase B", section: "CT Serial Numbers", type: "text" },
        { key: "ctSerialPhaseN", label: "CT Serial No - Phase N", section: "CT Serial Numbers", type: "text" },
        { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
        { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
        { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" },
        { key: "instrumentSerialNo", label: "Instrument Serial No", section: "Instrument Data", type: "text" }
      ],
      checklist: ["Visual inspection completed.", "CT physical condition and labelling verified.", "Insulation resistance test completed.", "Turns ratio test completed.", "Polarity test completed.", "Instrument data and calibration recorded."],
      summaryRows: [
        { activity: "Visual Inspection", remarks: "No physical damage, correct labelling, and all components present." },
        { activity: "Insulation Resistance Test", remarks: "Minimum insulation resistance of 1 MΩ." },
        { activity: "Turns Ratio Test", remarks: "Measured ratio within specified tolerance of nameplate ratio." },
        { activity: "Polarity Test", remarks: "Correct polarity as indicated by manufacturer." }
      ],
      testSections: [
        {
          id: "ctRatioPolarity",
          title: "Ratio and Polarity",
          criteria: "Measured ratio within specified tolerance of the nameplate ratio.",
          reference: "IEC 61869-2",
          columns: ["Phase", "Test Current", "Expected Reading (mA)", "Actual Reading (mA)", "% Error", "Polarity", "Result", "Comments"],
          rows: ["Phase R", "Phase W", "Phase B", "Phase N"]
        },
        {
          id: "ctInsulation",
          title: "Insulation Resistance Test",
          criteria: "Minimum insulation resistance of 1 MΩ.",
          reference: "AS/NZS 60044.1, IEC 61869-2",
          columns: ["Test Item", "Injected Voltage", "Actual Measurement MΩ", "Result", "Comments"],
          defaultValues: {
            "Phase R Current Transformer": { "Injected Voltage": "500 V" },
            "Phase W Current Transformer": { "Injected Voltage": "500 V" },
            "Phase B Current Transformer": { "Injected Voltage": "500 V" },
            "Phase N Current Transformer": { "Injected Voltage": "500 V" }
          },
          rows: ["Phase R Current Transformer", "Phase W Current Transformer", "Phase B Current Transformer", "Phase N Current Transformer"]
        }
      ]
    }),
    simpleMccTemplate({
      name: "Arc Flash Test Record",
      documentNumber: "PI-TRF-115",
      revision: "1",
      sourceFile: "PI-TRF-115_1.xlsx",
      purpose: "Used for recording arc flash sensor inspection, response testing, relay activation, breaker operation, communication/logging, and reset checks.",
      acceptanceCriteria: "Arc flash sensors are correctly installed, detect simulated arc flash events, activate trip signals within manufacturer specified values, and reset without residual alarms.",
      verificationReference: "PI-TRF-115 Arc Flash; IEC 60255; manufacturer data sheet; approved drawings and project specifications.",
      fieldDefinitions: pi115FieldDefinitions(),
      checklist: ["Arc flash sensors correctly installed.", "Sensors free from damage, loose mounting, and obstruction.", "Sensor labels and wiring checked.", "Functional response test completed.", "Protection relay trip indication verified.", "Breaker trip command verified.", "Communication and event logging checked.", "System reset and restoration verified."],
      testSections: pi115TestSections()
    }),
    simpleMccTemplate({
      name: "LV Insulation Resistance and Hi-Pot Test Record",
      documentNumber: "PI-TRF-117",
      revision: "2",
      sourceFile: "PI-TRF-117_2.xlsx",
      purpose: "Used for recording low voltage insulation resistance and hi-pot test results for MCC / switchboard assemblies.",
      acceptanceCriteria: "Insulation resistance is minimum 1 MΩ for circuits up to 500V and hi-pot test shows no insulation breakdown or flashover.",
      verificationReference: "PI-TRF-117 LV Insulation Resistance & Hi-Pot Test; AS/NZS 61439.1:2016; AS/NZS 61439.2:2016; approved drawings and specifications.",
      fieldDefinitions: pi117FieldDefinitions(),
      checklist: ["Equipment data recorded.", "Insulation resistance test completed.", "Hi-pot test completed.", "Instrument data and calibration recorded.", "Results reviewed against criteria."],
      testSections: pi117TestSections()
    })
  ];
}

function standardSwrFieldDefinitions(extra = []) {
  return [
    { key: "projectName", label: "Project Name", section: "Header Information", type: "text" },
    { key: "customer", label: "Customer / Client", section: "Header Information", type: "text" },
    { key: "orderRefNo", label: "Order Ref No", section: "Header Information", type: "text" },
    { key: "plummersJobNo", label: "Plummers Job No", section: "Header Information", type: "text" },
    { key: "plummersDocNo", label: "Plummers Doc No", section: "Header Information", type: "text" },
    { key: "customerDocNo", label: "Customer Doc No", section: "Header Information", type: "text" },
    { key: "equipmentDescription", label: "Equipment Description", section: "Equipment Details", type: "text" },
    { key: "switchroomNumber", label: "Switchroom Number", section: "Equipment Details", type: "text" },
    { key: "referenceDrawing", label: "Drawing Reference", section: "Equipment Details", type: "text" },
    ...extra
  ];
}

function simpleSwrTemplate(config) {
  return {
    id: `tpl-${slug(config.documentNumber)}-${slug(config.name)}`,
    discipline: "Fabrication",
    category: "SWR Fabrication",
    status: "Master",
    type: config.type || "ITR Template / Inspection Record",
    purpose: config.purpose,
    acceptanceCriteria: config.acceptanceCriteria,
    verificationReference: config.verificationReference,
    fieldDefinitions: standardSwrFieldDefinitions(config.fields || []),
    checklist: config.checklist || [],
    summaryRows: config.summaryRows || [],
    testSections: config.testSections || [],
    signatureRoles: config.signatureRoles || ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: config.sourceFile,
    revisionHistory: [{ revision: config.revision, date: "2026-05-28", description: `Created from ${config.sourceFile} reference workbook` }],
    ...config
  };
}

function pi202FieldDefinitions() {
  return standardSwrFieldDefinitions().filter(field => field.key !== "referenceDrawing");
}

function pi202ChecklistRows() {
  return [
    "1. Safety Compliance",
    "PPE Usage: Confirm all personnel used appropriate PPE (e.g., welding helmets, gloves, and aprons).",
    "Ventilation: Ensure proper ventilation or fume extraction systems were in place.",
    "Fire Hazards: Inspect for fire prevention measures, including fire blankets and extinguishers.",
    "2. Pre-Welding Checks",
    "Material Verification: Confirm all materials are as specified (e.g., type, grade, and thickness).",
    "Welding Procedure Specification (WPS): Ensure the WPS aligns with design and compliance requirements.",
    "Welder Certification: Verify that welders are certified and competent for the specified process and position.",
    "Confirm welding environment is free from contaminants (e.g., dust, moisture) and within acceptable temperature/humidity ranges.",
    "Joint Preparation: Inspect for correct edge preparation (e.g., bevel angle, surface cleanliness, and fit-up).",
    "Alignment and Fit-Up: Check for proper alignment and gaps as per the design and standards.",
    "3. Welding Process Monitoring",
    "Welding Machine Settings: Verify current, voltage, and travel speed meet WPS requirements.",
    "Consumables: Check welding rods, wires, and shielding gases match WPS specifications and are stored appropriately.",
    "Tack Welding: Inspect tack welds for proper placement, size, and integrity.",
    "Interpass Cleaning: Confirm cleaning between passes to remove slag, spatter, and contaminants.",
    "Heat Input: Ensure heat input is within allowable limits to avoid distortion or defects.",
    "4. Visual Inspection of Welds",
    "Weld Appearance: Confirm welds are free of visible defects (e.g., cracks, porosity, or undercuts).",
    "Weld Size and Length: Verify that weld dimensions match design requirements.",
    "Surface Irregularities: Inspect for uniform bead profile and smooth transitions.",
    "Overlap and Fusion: Ensure proper fusion at the joint with no overlaps or cold laps.",
    "5. Non-Destructive Testing (NDT) (Weld Integrity)",
    "Inspection Type: Confirm the specified NDT methods are performed (e.g., visual, magnetic particle, ultrasonic, or radiographic testing).",
    "Defect Identification: Ensure no defects exceed the permissible limits as per AS/NZS 1554.",
    "Testing Records: Record and review NDT results for compliance.",
    "6. Post-Welding Inspection",
    "Dimensional Compliance: Verify no distortion or warping of the structure due to welding.",
    "Surface Treatment: Ensure weld areas are cleaned and protected (e.g., grinding, painting, or galvanizing).",
    "Joint Integrity: Inspect all welded joints for structural soundness.",
    "Documentation: Maintain records of welding logs, NDT reports, and inspector approvals.",
    "7. Final Sign-Off",
    "Client Approval: Obtain approval for completed welds from the client representative.",
    "Inspector Sign-Off: Ensure the welding inspector signs off on all completed stages."
  ];
}

function pi202TestSections() {
  return [{
    id: "steelWeldingChecklist",
    title: "Steel and Welding Checklist",
    criteria: "Steel and welding checklist items are complete and acceptable.",
    reference: "",
    columns: ["Checklist Item", "Checked", "Result", "Comments"],
    rows: pi202ChecklistRows()
  }];
}

function pi323FieldDefinitions() {
  return standardSwrFieldDefinitions().filter(field => field.key !== "referenceDrawing");
}

function pi323ChecklistRows() {
  return [
    { label: "1. Defects and Damage", group: true },
    "Check for cracks, weld porosity, or other imperfections that may impact coating performance.",
    "Ensure all repairs are completed prior to further preparation.",
    { label: "2. Rust and Scale Removal", group: true },
    "Confirm rust and scale have been removed via abrasive blasting or other approved methods as per AS 1627.",
    "Inspect for remaining mill scale, weld splatter, or defects.",
    { label: "3. Surface Profile", group: true },
    "Measure the roughness of the surface to confirm it meets the required profile for paint/coating adhesion.",
    "Verify uniformity of the surface profile across all treated areas.",
    { label: "4. Surface Cleanliness", group: true },
    "Check for cracks.",
    "Ensure surfaces are dry and free from moisture or standing water.",
    "Welder Certification: Verify that welders are certified and competent for the specified process and materials.",
    { label: "5. Surface Condition Prior to Painting", group: true },
    "Ensure surfaces are free from dust, grease, and other contaminants.",
    "Confirm surface profile is suitable for the specific coating system.",
    { label: "6. Application Method and Equipment", group: true },
    "Verify equipment is appropriate for the paint/coating type (e.g., spray guns, rollers).",
    "Ensure uniform application without runs, sags, or uneven thickness.",
    { label: "7. Paint/Coating Material Verification", group: true },
    "Check paint/coating materials against specifications and approved submittals.",
    "Verify batch numbers, expiry dates, and Material Safety Data Sheets (MSDS).",
    { label: "8. Paint/Coating Thickness", group: true },
    "Measure dry film thickness (DFT) using a thickness gauge.",
    "Compare DFT values to project specifications.",
    { label: "9. Environmental Conditions", group: true },
    "Check temperature, humidity, and dew point during application and curing.",
    "Confirm conditions are within allowable limits specified by the coating manufacturer.",
    { label: "10. Documentation and Sign-off", group: true },
    "Record type of coating, application method, environmental conditions, and thickness measurements.",
    "Obtain client or inspector approval after final inspection."
  ];
}

function pi323TestSections() {
  return [{
    id: "paintCoatingChecklist",
    title: "Paint and Coating Checklist",
    criteria: "Paint and coating checklist items are complete and acceptable.",
    reference: "",
    columns: ["Checklist Item", "Tick"],
    columnWidths: {
      "Checklist Item": 92,
      "Tick": 8
    },
    rows: pi323ChecklistRows()
  }];
}

function pi204FieldDefinitions() {
  return [
    ...standardSwrFieldDefinitions().filter(field => field.key !== "referenceDrawing"),
    { key: "recordedBy", label: "Recorded By", section: "Coating Record Details", type: "text" },
    { key: "coatingDate", label: "Date", section: "Coating Record Details", type: "date" },
    { key: "dftRequiredPrimeStripe", label: "DFT Required - Prime / Stripe Coat", section: "DFT Value Required", type: "text" },
    { key: "dftRequiredSecondCoat", label: "DFT Required - 2nd Coat", section: "DFT Value Required", type: "text" },
    { key: "dftRequiredThirdCoat", label: "DFT Required - 3rd Coat", section: "DFT Value Required", type: "text" },
    { key: "dftRequiredFourthCoat", label: "DFT Required - 4th Coat", section: "DFT Value Required", type: "text" }
  ];
}

function pi204TestSections() {
  return [{
    id: "paintDftReadings",
    title: "Protective Coating DFT Record",
    criteria: "Recorded DFT values comply with project coating specification.",
    reference: "PI-TRF-204",
    columns: ["Position", "Prime / Stripe Coat", "2nd Coat", "Comments"],
    optionalColumns: ["3rd Coat", "4th Coat"],
    columnWidths: {
      "Position": 12,
      "Prime / Stripe Coat": 22,
      "2nd Coat": 22,
      "3rd Coat": 22,
      "4th Coat": 22,
      "Comments": 14
    },
    rows: Array.from({ length: 20 }, (_, index) => `Position ${index + 1}`)
  }];
}

function pi205FieldDefinitions() {
  return standardSwrFieldDefinitions().filter(field => field.key !== "referenceDrawing");
}

function pi205TestSections() {
  return [
    {
      id: "coatingEnvironment",
      title: "Coating Application Environment",
      criteria: "Environment is suitable for coating application.",
      reference: "",
      layout: "tick-grid",
      columns: ["Condition", "Tick"],
      rows: ["Totally enclosed", "Roofed", "Fully exposed", "Clean", "Well ventilated", "Sealed Floor", "Dusty", "Clear access", "Cramped access", "Marine, on-shore", "Marine, offshore", "Ground level", "At Height", "Scaffold required", "Hazardous"]
    },
    {
      id: "applicationMethodEquipment",
      title: "Application Method and Equipment",
      criteria: "Application method and equipment are suitable and recorded.",
      reference: "",
      columns: ["Item", "Details", "Comments"],
      rows: ["Application Method", "Pump", "Gun", "Tip Size"]
    },
    {
      id: "airSupplyEquipment",
      title: "Air Supply Equipment",
      criteria: "Air supply equipment is suitable and recorded.",
      reference: "",
      columns: ["Item", "Details", "Comments"],
      rows: ["Air Supply", "Compressor Model", "Capacity", "Air Pressure", "Water Trap / Dryer Fitted (Y/N)"]
    },
    {
      id: "coatingTestEquipment",
      title: "Test Equipment",
      criteria: "Required coating test equipment is available and suitable.",
      reference: "",
      columns: ["Test Description", "Type / Model / Method", "Comments"],
      defaultValues: {
        "Surface Profile - AS 3894.5": { "Type / Model / Method": "Testex Tape" },
        "Wet Film Thickness": { "Type / Model / Method": "International Paints Wet Film Comb" },
        "Dry Film Thickness": { "Type / Model / Method": "Elcometer 345F (Calibrated Daily)" },
        "Temperature / Humidity": { "Type / Model / Method": "Elcometer 319 S&T (Calibrated Daily)" },
        "Cure Testing": { "Type / Model / Method": "M.E.K. \"Rub\" Method" }
      },
      rows: ["Surface Profile - AS 3894.5", "Wet Film Thickness", "Dry Film Thickness", "Temperature / Humidity", "Cure Testing"]
    }
  ];
}

function pi206FieldDefinitions() {
  return standardSwrFieldDefinitions();
}

function pi206TestSections() {
  const coatColumns = ["Detail", "Prime / Stripe Coat", "2nd Coat", "Comments"];
  const optionalCoats = ["3rd Coat", "4th Coat"];
  const coatingWidths = {
    "Detail": 18,
    "Prime / Stripe Coat": 20,
    "2nd Coat": 20,
    "3rd Coat": 18,
    "4th Coat": 18,
    "Comments": 14
  };
  const dftWidths = {
    "DFT Item": 18,
    "Prime / Stripe Coat": 17,
    "2nd Coat": 17,
    "3rd Coat": 15,
    "4th Coat": 15,
    "Result": 9,
    "Comments": 9
  };
  return [
    {
      id: "coatingSystemDetails",
      title: "Coating System Details",
      criteria: "Coating system details are complete for each coat.",
      reference: "PI-TRF-206",
      columns: coatColumns,
      optionalColumns: optionalCoats,
      columnWidths: coatingWidths,
      rows: ["Coat Description", "Product", "Batch Part A", "Batch Part B", "Colour", "Thinner", "% Thinner Used", "Application Method", "Date and Time of Application"]
    },
    {
      id: "coatingDftSummary",
      title: "Dry Film Thickness (µm)",
      criteria: "DFT readings and MEK rub method comply with project requirements.",
      reference: "PI-TRF-206",
      columns: ["DFT Item", "Prime / Stripe Coat", "2nd Coat", "Result", "Comments"],
      optionalColumns: optionalCoats,
      columnWidths: dftWidths,
      rows: ["Specified", "Average", "Number of Readings Taken", "MEK Rub Method"]
    }
  ];
}

function pi207TestSections() {
  return [
    {
      id: "weatherConditions",
      title: "Weather Conditions",
      criteria: "Weather conditions are recorded for the coating work period.",
      reference: "PI-TRF-207",
      columns: ["Date", "Description / Coat", "Clear / Sunny", "Overcast", "Fog", "Dew", "Rain", "Wind", "Comments"],
      rows: ["Coating Set 1"],
      addSetControl: true
    },
    {
      id: "ambientSurfaceConditions",
      title: "Ambient / Surface Conditions",
      criteria: "Start and end ambient/surface conditions are recorded.",
      reference: "PI-TRF-207",
      columns: ["Time", "Ambient Temp °C (TA)", "Humidity % (RH)", "Substrate Temp (Ts)", "Dew Point (TD)", "OK to Paint (Y/N)", "Comments"],
      rows: ["Set 1 - Start Time", "Set 1 - End Time"]
    }
  ];
}

function pi208FieldDefinitions() {
  return standardSwrFieldDefinitions().filter(field => field.key !== "referenceDrawing");
}

function pi208SurfacePreparationSections() {
  return [
    {
      id: "surfacePreparationMethod",
      title: "Surface Preparation Method",
      criteria: "Surface preparation method, substrate, and oil/grease contamination inspection are recorded.",
      reference: "",
      layout: "surface-prep",
      columns: ["Item", "Tick", "Substrate", "Other Substrate", "Oil & Grease Contamination"],
      rows: [
        "UHPWJ",
        "Grit Blasting",
        "Power Tools",
        "Hand Tools",
        "Other",
        "Fresh Water",
        "Shot Blasting",
        "Degrease",
        "Grinding"
      ]
    },
    {
      id: "surfacePreparationReadings",
      title: "Surface Profile / Contamination Readings",
      criteria: "Surface profile, soluble salts, and dust contamination readings are recorded before coating.",
      reference: "",
      columns: ["Test", "Reading 1", "Reading 2", "Reading 3", "Reading 4", "Average"],
      columnWidths: {
        "Test": 24,
        "Reading 1": 15,
        "Reading 2": 15,
        "Reading 3": 15,
        "Reading 4": 15,
        "Average": 16
      },
      rows: ["Surface Profile", "Soluble Salts", "Dust Contamination"]
    },
    {
      id: "surfacePreparationAssessment",
      title: "Surface Preparation Assessment",
      criteria: "Surface preparation assessment result is recorded.",
      reference: "",
      layout: "tick-grid",
      columns: ["Assessment", "Tick"],
      rows: ["Pass", "Reject", "Repair"]
    }
  ];
}

function clonedSections(sections = []) {
  return JSON.parse(JSON.stringify(sections));
}

function pi208TestSections() {
  const pi205Sections = clonedSections(pi205TestSections());
  const testEquipment = pi205Sections.find(section => section.id === "coatingTestEquipment");
  if (testEquipment) {
    testEquipment.columns = ["Test Description", "Type / Model / Method"];
    testEquipment.columnWidths = {
      "Test Description": 42,
      "Type / Model / Method": 58
    };
    for (const row of testEquipment.rows || []) {
      if (testEquipment.defaultValues?.[row]?.Comments !== undefined) delete testEquipment.defaultValues[row].Comments;
    }
  }
  const coatingSections = clonedSections(pi206TestSections());
  const coatingSystemDetails = coatingSections.find(section => section.id === "coatingSystemDetails");
  const coatingDftSummary = coatingSections.find(section => section.id === "coatingDftSummary");
  const sections = [
    ...clonedSections(pi323TestSections()),
    ...pi208SurfacePreparationSections(),
    ...pi205Sections.filter(section => section.id !== "coatingTestEquipment"),
    ...clonedSections(pi207TestSections()),
    ...(coatingSystemDetails ? [coatingSystemDetails] : []),
    ...clonedSections(pi204TestSections()),
    ...(coatingDftSummary ? [coatingDftSummary] : []),
    ...(testEquipment ? [testEquipment] : [])
  ];
  return sections.map(section => ({
    ...section,
    reference: ""
  }));
}

function standardElectricalInstallationFieldDefinitions(extra = []) {
  return [
    { key: "projectName", label: "Project Name", section: "Header Information", type: "text" },
    { key: "customer", label: "Customer / Client", section: "Header Information", type: "text" },
    { key: "orderRefNo", label: "Order Ref No", section: "Header Information", type: "text" },
    { key: "plummersJobNo", label: "Plummers Job No", section: "Header Information", type: "text" },
    { key: "plummersDocNo", label: "Plummers Doc No", section: "Header Information", type: "text" },
    { key: "customerDocNo", label: "Customer Doc No", section: "Header Information", type: "text" },
    { key: "equipmentDescription", label: "Equipment Description", section: "Equipment Details", type: "text" },
    { key: "equipmentManufacturer", label: "Equipment Manufacturer", section: "Equipment Details", type: "text" },
    { key: "modelType", label: "Model / Type", section: "Equipment Details", type: "text" },
    { key: "voltageRating", label: "Voltage Rating", section: "Equipment Details", type: "text" },
    { key: "currentRating", label: "Current Rating", section: "Equipment Details", type: "text" },
    { key: "serialNo", label: "Serial No", section: "Equipment Details", type: "text" },
    { key: "frequencyRating", label: "Frequency Rating", section: "Equipment Details", type: "text" },
    { key: "drawingReference", label: "Drawing Reference", section: "Equipment Details", type: "text" },
    ...extra
  ];
}

function standardInstrumentFields() {
  return [
    { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
    { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
    { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" },
    { key: "instrumentSerialNo", label: "Instrument Serial No", section: "Instrument Data", type: "text" }
  ];
}

function checklistSection(id, title, rows, criteria, reference) {
  return {
    id,
    title,
    criteria,
    reference,
    columns: ["Checklist Item", "Checked", "Result", "Comments"],
    rows
  };
}

function summaryRowsFrom(items) {
  return items.map(item => ({ activity: item[0], remarks: item[1] }));
}

function simpleElectricalInstallationTemplate(config) {
  return {
    id: `tpl-${slug(config.documentNumber)}-${slug(config.name)}`,
    discipline: "Electrical",
    category: "Electrical Equipment Installation",
    status: "Master",
    type: config.type || "ITR Template / Test Record",
    purpose: config.purpose,
    acceptanceCriteria: config.acceptanceCriteria,
    verificationReference: config.verificationReference,
    fieldDefinitions: standardElectricalInstallationFieldDefinitions(config.fields || []),
    checklist: config.checklist || [],
    summaryRows: config.summaryRows || [],
    testSections: config.testSections || [],
    signatureRoles: config.signatureRoles || ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: config.sourceFile,
    revisionHistory: [{ revision: config.revision, date: "2026-06-11", description: `Created from ${config.sourceFile} reference workbook` }],
    ...config
  };
}

function additionalElectricalInstallationTemplates() {
  const instrumentFields = standardInstrumentFields();
  return [
    simpleElectricalInstallationTemplate({
      name: "VT Test Report",
      documentNumber: "PI-TRF-116",
      revision: "0",
      sourceFile: "PI-TRF-116_0.xlsx",
      purpose: "Used for recording voltage transformer visual inspection, insulation resistance, turns ratio, polarity, and winding resistance test results.",
      acceptanceCriteria: "VT is free from visible damage, correctly labelled, insulation resistance is acceptable, ratio and polarity are verified, and winding resistance is within manufacturer specified values.",
      verificationReference: "PI-TRF-116 VT Test Report; IEC 60044-2; IEC 61869-3; manufacturer test reports and approved drawings.",
      fields: [
        { key: "manufacturer", label: "Manufacturer", section: "VT Equipment Data", type: "text" },
        { key: "vtType", label: "Type", section: "VT Equipment Data", type: "text" },
        { key: "standard", label: "Standard", section: "VT Equipment Data", type: "text" },
        { key: "ratio", label: "Ratio", section: "VT Equipment Data", type: "text" },
        { key: "class", label: "Class", section: "VT Equipment Data", type: "text" },
        ...instrumentFields
      ],
      checklist: ["VT housing inspected for cracks, dents, and physical damage.", "Labelling and nameplate information checked.", "Connections and terminals verified secure.", "Insulation resistance test completed.", "Turns ratio and polarity verified.", "Winding resistance measured."],
      summaryRows: summaryRowsFrom([
        ["Visual Inspection", "No physical damage, correct labelling, and all components present."],
        ["Insulation Resistance Test", "Minimum insulation resistance of 1000 MΩ."],
        ["Turns Ratio Test", "Measured ratio within specified tolerance of the nameplate ratio."],
        ["Winding Resistance Test", "Within manufacturer's specified values."]
      ]),
      testSections: [
        checklistSection("vtChecklist", "VT Inspection Checklist", ["Inspect VT housing for cracks, dents, and physical damage.", "Check labelling and nameplate information.", "Verify all connections and terminals are secure."], "VT inspection checks are complete and acceptable.", "PI-TRF-116"),
        { id: "vtRatioPolarity", title: "Turns Ratio and Polarity", criteria: "Measured ratio within specified tolerance of the nameplate ratio.", reference: "IEC 60044-2 / IEC 61869-3", columns: ["Phase", "Test Voltage", "Expected Reading", "Actual Reading", "Polarity", "Result", "Comments"], rows: ["R", "W", "B"] },
        { id: "vtWindingResistance", title: "Winding Resistance", criteria: "Winding resistance is within manufacturer's specified values.", reference: "IEC 60044-2 / IEC 61869-3", columns: ["Winding", "Injected Current", "Measurement", "Result", "Comments"], rows: ["Primary - Phase R", "Primary - Phase W", "Primary - Phase B", "Secondary 1a - 1n"] },
        { id: "vtInsulationResistance", title: "Insulation Resistance", criteria: "Minimum insulation resistance should be 1000 MΩ for primary to secondary and primary to ground at 5 kV test voltage.", reference: "IEC 60044-2 / IEC 61869-3", columns: ["Connection", "Injected Voltage", "Actual Measurement MΩ", "Result", "Comments"], rows: ["PRI - SEC", "PRI - GND", "SEC - GND"] }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "Distribution Board Test Report",
      documentNumber: "PI-TRF-302",
      revision: "1",
      sourceFile: "PI-TRF-302_1.xlsx",
      purpose: "Used for distribution board inspection, component layout checks, earthing/bonding checks, labelling checks, and insulation resistance testing.",
      acceptanceCriteria: "Distribution board inspection and testing is completed, components match design requirements, earthing and bonding are secure, labels are correct, and insulation resistance is minimum 1 MΩ.",
      verificationReference: "PI-TRF-302 Distribution Board Test Report; AS/NZS 61439; AS/NZS 3000; approved drawings and project specifications.",
      fields: instrumentFields,
      checklist: ["Board rating plate matches design specifications.", "Warning labels are correctly placed and legible.", "Schedule matches the single line diagram.", "DB is clean and free from debris.", "Equipment layout follows design drawings.", "Earthing and bonding connections are secure.", "Labels match the design and are durable.", "Point-to-point, power-up, earth leakage, and insulation resistance tests completed."],
      summaryRows: summaryRowsFrom([
        ["General Inspection", "All components and conditions meet design specifications, and the DB is clean and free of contaminants."],
        ["Electrical Components and Layout", "Devices installed as per design; air clearance and layout meet safety requirements."],
        ["Earthing and Bonding", "Earthing and bonding connections are secure, with proper termination for each outgoing earth and neutral."],
        ["Labelling and Markings", "Labels are correctly fitted, durable, and match the design drawings."],
        ["Testing", "Point-to-point wiring, insulation resistance, power-up, and earth leakage checks completed."]
      ]),
      testSections: [
        checklistSection("dbInspection", "Distribution Board Inspection Checklist", ["Board rating plate matches design specifications.", "Warning labels correctly placed and legible.", "Schedule matches the single line diagram.", "DB is free of debris, dust, and dirt.", "Equipment layout follows design drawings.", "Minimum 12 mm clearance between phases, neutral, and earth.", "Earthing and bonding connections secure.", "Each outgoing earth and neutral has its own termination.", "Labels match the design and are durable."], "DB inspection checks are complete and acceptable.", "PI-TRF-302"),
        { id: "dbInsulationResistance", title: "Insulation Resistance Test", criteria: "Minimum acceptable insulation resistance of 1 MΩ.", reference: "AS/NZS 61439", columns: ["Test Connection", "Test Voltage", "Duration", "Reading MΩ", "Result", "Comments"], rows: ["R - Ground", "W - Ground", "B - Ground", "Neutral - Ground", "R - Neutral", "W - Neutral", "B - Neutral", "R - W", "R - B", "W - B"] }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "MV/HV SWG/RMU Inspection Report",
      documentNumber: "PI-TRF-305",
      revision: "1",
      sourceFile: "PI-TRF-305_1.xlsx",
      purpose: "Used for MV/HV switchgear or RMU inspection and test plan checks.",
      acceptanceCriteria: "MV/HV switchgear or RMU is visually acceptable, dimensions and components match approved drawings, wiring and earth continuity are satisfactory, contact resistance is within manufacturer requirements, insulation resistance is greater than 1000 MΩ or manufacturer acceptance value, and hi-pot test shows no breakdown.",
      verificationReference: "PI-TRF-305 MV/HV SWG/RMU Inspection Report; IEC 62271; AS 62271; AS/NZS 3000; AS/NZS 2067; approved drawings and manufacturer requirements.",
      fields: [{ key: "numberOfPanels", label: "Number of Panels", section: "Equipment Details", type: "text" }, ...instrumentFields],
      checklist: ["Visual inspection completed.", "Dimensions verified against approved drawings.", "Components verified against bill of materials.", "Wiring and terminations checked.", "Continuity and earth continuity tests completed.", "Contact resistance test completed.", "Insulation resistance test completed.", "High voltage hi-pot test completed."],
      summaryRows: summaryRowsFrom([
        ["Visual Inspection of Enclosure", "No physical damage or corrosion and secure connection."],
        ["Verification of Dimension", "As per approved design drawings."],
        ["Verification of Components", "As per bill of materials and design specifications."],
        ["Wiring and Connection Check", "Proper termination and tightness."],
        ["Continuity Test & Earth Continuity", "Continuity of circuits and earth continuity verified."],
        ["Contact Resistance Test", "Within manufacturer acceptance value."],
        ["Insulation Resistance Test", "Minimum insulation resistance should be > 1000 MΩ."],
        ["High Voltage Hi-Pot Test", "No breakdown or flashover."]
      ]),
      testSections: [checklistSection("mvhvInspectionChecklist", "MV/HV SWG/RMU Inspection Checklist", ["Check for physical damage on panel housing and components.", "Verify model, type, and serial numbers match design specifications.", "Confirm panel labelling complies with AS/NZS standards.", "Inspect insulation and busbars.", "Measure key dimensions and compare with design specifications.", "Cross-check installed components against bill of materials.", "Inspect wiring for correct termination and tightness.", "Perform torque testing on terminal connections.", "Check circuit continuity and earth continuity.", "Measure contact resistance of busbar, disconnect switch, earth switch, and breaker contacts.", "Measure insulation resistance.", "Apply high voltage between conductors and earth and monitor for flashover."], "Inspection and test procedures completed satisfactorily.", "PI-TRF-305")]
    }),
    simpleElectricalInstallationTemplate({
      name: "HV/MV Contact Resistance Test Report",
      documentNumber: "PI-TRF-308",
      revision: "1",
      sourceFile: "PI-TRF-308_1.xlsx",
      purpose: "Used for recording HV/MV contact resistance readings for panel-to-panel, earth switches, and earth bar checks.",
      acceptanceCriteria: "Contact resistance values comply with manufacturer specifications and are generally below 1 milliohm unless otherwise specified.",
      verificationReference: "PI-TRF-308 HV/MV Contact Resistance Test Report; AS 62271.1-2012; IEC 62271-1; manufacturer specifications.",
      fields: [{ key: "numberOfPanels", label: "Number of Panels", section: "Equipment Details", type: "text" }, ...instrumentFields],
      checklist: ["Panel-to-panel contact resistance recorded.", "Earth switch contact resistance recorded.", "Earth bar panel-to-panel readings recorded.", "Instrument and calibration data recorded."],
      testSections: [
        { id: "panelToPanelResistance", title: "Panel to Panel Contact Resistance", criteria: "Readings comply with manufacturer specified limits.", reference: "AS 62271.1 / IEC 62271-1", columns: ["Panel X", "Panel Y", "Injected Current", "Phase R μΩ", "Phase W μΩ", "Phase B μΩ", "Result", "Comments"], rows: Array.from({ length: 10 }, (_, index) => `Reading ${index + 1}`) },
        { id: "earthSwitchResistance", title: "Earth Switches", criteria: "Earth switch readings comply with manufacturer specified limits.", reference: "AS 62271.1 / IEC 62271-1", columns: ["Panel Description", "Phase R - E μΩ", "Phase W - E μΩ", "Phase B - E μΩ", "Result", "Comments"], rows: Array.from({ length: 8 }, (_, index) => `Earth Switch ${index + 1}`) },
        { id: "earthBarResistance", title: "Earth Bar Panel to Panel", criteria: "Earth bar panel-to-panel readings comply with manufacturer specified limits.", reference: "AS 62271.1 / IEC 62271-1", columns: ["Panel X", "Panel Y", "Reading μΩ", "Result", "Comments"], rows: Array.from({ length: 10 }, (_, index) => `Reading ${index + 1}`) }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "MV/HV Insulation Resistance and Hi-Pot Test Report",
      documentNumber: "PI-TRF-309",
      revision: "2",
      sourceFile: "PI-TRF-309_2.xlsx",
      purpose: "Used for recording MV/HV insulation resistance before and after testing and AC hi-pot test results.",
      acceptanceCriteria: "Insulation resistance is within the acceptance value and AC hi-pot testing has no insulation breakdown or flashover.",
      verificationReference: "PI-TRF-309 MV/HV Insulation Resistance & Hi-Pot Test Report; IEC 62271-200; IEC 62271-1; AS 62271.200; AS 2067; manufacturer test reports.",
      fields: [{ key: "numberOfPanels", label: "Number of Panels", section: "Equipment Details", type: "text" }, ...instrumentFields],
      checklist: ["Insulation resistance before test recorded.", "Insulation resistance after test recorded.", "AC hi-pot test voltage recorded.", "Leakage current recorded.", "No breakdown or flashover observed.", "Instrument data and calibration recorded."],
      testSections: [
        { id: "mvhvIrBeforeAfter", title: "Insulation Resistance", criteria: "Insulation resistance should be within the acceptance value.", reference: "IEC 62271 / AS 2067", columns: ["Test Connection", "Test Voltage", "Duration", "Before MΩ", "After MΩ", "Result", "Comments"], rows: ["L1 - L2+L3+G", "L2 - L1+L3+G", "L3 - L1+L2+G"] },
        { id: "acHiPot", title: "AC Hi-Pot", criteria: "No insulation breakdown or flashover during the test.", reference: "IEC 62271 / AS 2067", columns: ["Phase", "Test Voltage", "Leakage Current", "Duration", "Result", "Comments"], rows: ["L1", "L2", "L3"] }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "Substation Checklist",
      documentNumber: "PI-TRF-310",
      revision: "1",
      sourceFile: "PI-TRF-310_1.xlsx",
      purpose: "Used for substation inspection, installation, testing, and pre-commissioning checks.",
      acceptanceCriteria: "Substation works are complete, installed in accordance with approved drawings and AS/NZS requirements, tested, labelled, documented, and ready for energisation or handover.",
      verificationReference: "PI-TRF-310 Substation Checklist; approved drawings; client specifications; AS/NZS 3000; AS/NZS 2067; project requirements.",
      checklist: ["Contract review completed.", "Incoming materials checked.", "Site preparation inspected.", "Structural and mounting inspection completed.", "Equipment installation checked.", "Cable tray and conduit installation checked.", "Cable pulling and termination checked.", "Electrical testing completed.", "HVAC, lighting, fire protection, earthing, labelling, and documentation checked."],
      testSections: [checklistSection("substationChecklist", "Substation Checklist", ["Contract Review", "Incoming Materials Check", "Site Preparation Inspection", "Structural and Mounting Inspection", "Equipment Installation", "Cable Tray and Conduit Installation", "Cable Pulling and Termination", "Electrical Testing", "HVAC - Air Conditioning and Pressurisation Fan", "Lighting System", "Fire Protection System", "Earthing System", "Labelling and Documentation", "Pre-Energisation Checks"], "Substation checks are complete and acceptable.", "PI-TRF-310")]
    }),
    simpleElectricalInstallationTemplate({
      name: "Switchroom Pre-Energisation Safety Checklist",
      documentNumber: "PI-TRF-311",
      revision: "0",
      sourceFile: "PI-TRF-311_0.xlsx",
      purpose: "Used for switchroom pre-energisation safety checks prior to applying power.",
      acceptanceCriteria: "Pre-energisation checks are completed, isolations are controlled, equipment is inspected, protection and alarms are verified, and the switchroom is safe for energisation.",
      verificationReference: "PI-TRF-311 Switchroom Pre-Energisation Safety Checklist; approved drawings; AS/NZS 3000; project commissioning requirements.",
      checklist: ["Visual inspection completed.", "UPS/FAT or suitable 24V DC supply available.", "Power sources isolated and locked out before tests.", "Alarms and signals checked.", "Protection settings and trip circuits checked.", "Functional trip test completed."],
      testSections: [checklistSection("preEnergisationSafety", "Pre-Energisation Safety Checklist", ["Visual inspection carried out and wiring checked.", "UPS has completed FAT or suitable 24V DC supply is available.", "All power sources isolated and locked out prior to testing.", "Protection settings verified.", "Relay self-test completed.", "Secondary injection testing completed where applicable.", "Trip circuit supervision checked.", "Functional trip test completed."], "Pre-energisation checks are complete and acceptable.", "PI-TRF-311")]
    }),
    simpleElectricalInstallationTemplate({
      name: "Switchroom Power Cable Test Report",
      documentNumber: "PI-TRF-314-A",
      revision: "1",
      sourceFile: "PI-TRF-314_A_1.xlsx",
      purpose: "Used for recording switchroom power cable test results.",
      acceptanceCriteria: "Power cable identification, origin, destination, description, insulation resistance, continuity, and result are recorded and accepted.",
      verificationReference: "PI-TRF-314-A Switchroom Power Cable Test Report; AS/NZS 3000; AS/NZS 3017; approved cable schedule and drawings.",
      fields: instrumentFields,
      checklist: ["Cable tag number recorded.", "Origin and destination recorded.", "Cable description recorded.", "Continuity and insulation checks completed.", "Results recorded."],
      testSections: [{ id: "powerCableRegister", title: "Power Cable Test Register", criteria: "Power cable test results are complete and acceptable.", reference: "AS/NZS 3000 / AS/NZS 3017", columns: ["Cable Tag No", "Origin", "Destination", "Cable Description", "Continuity", "Insulation Resistance MΩ", "Result", "Comments"], rows: Array.from({ length: 20 }, (_, index) => String(index + 1)) }]
    }),
    simpleElectricalInstallationTemplate({
      name: "Switchroom Control Cable Test Report",
      documentNumber: "PI-TRF-314-B",
      revision: "1",
      sourceFile: "PI-TRF-314_B_1.xlsx",
      purpose: "Used for recording switchroom control cable continuity and insulation resistance test results.",
      acceptanceCriteria: "Control cable cores are checked, all-core shorting/continuity requirements are verified, and insulation resistance is greater than or equal to 1 MΩ.",
      verificationReference: "PI-TRF-314-B Switchroom Control Cable Test Report; AS/NZS 3000; AS/NZS 3017; approved cable schedule and drawings.",
      fields: instrumentFields,
      checklist: ["Cable tag number recorded.", "Origin and destination recorded.", "Cable description recorded.", "Core continuity checked.", "Insulation resistance checked.", "Results recorded."],
      testSections: [{ id: "controlCableRegister", title: "Control Cable Test Register", criteria: "Control cable test results are complete and acceptable.", reference: "AS/NZS 3000 / AS/NZS 3017", columns: ["Cable Tag No", "Origin", "Destination", "Cable Description", "All Core Shorted", "Insulation Resistance MΩ", "Result", "Comments"], rows: Array.from({ length: 30 }, (_, index) => String(index + 1)) }]
    }),
    simpleElectricalInstallationTemplate({
      name: "Switchroom CAT-6 Cable Test Report",
      documentNumber: "PI-TRF-314-C",
      revision: "1",
      sourceFile: "PI-TRF-314_C_1.xlsx",
      purpose: "Used for recording switchroom CAT-6 cable test results.",
      acceptanceCriteria: "CAT-6 cable identification, origin, destination, description, continuity, and test result are recorded and accepted.",
      verificationReference: "PI-TRF-314-C Switchroom CAT-6 Cable Test Report; approved cable schedule and project specifications.",
      checklist: ["Cable tag number recorded.", "Origin and destination recorded.", "Cable description recorded.", "CAT-6 cable test completed.", "Results recorded."],
      testSections: [{ id: "cat6CableRegister", title: "CAT-6 Cable Test Register", criteria: "CAT-6 cable test results are complete and acceptable.", reference: "PI-TRF-314-C", columns: ["Cable Tag No", "Origin", "Destination", "Cable Description", "Test Result", "Result", "Comments"], rows: Array.from({ length: 20 }, (_, index) => String(index + 1)) }]
    }),
    simpleElectricalInstallationTemplate({
      name: "Switchroom Earth Cable Test Report",
      documentNumber: "PI-TRF-314-D",
      revision: "1",
      sourceFile: "PI-TRF-314_D_1.xlsx",
      purpose: "Used for recording switchroom earth cable continuity and test results.",
      acceptanceCriteria: "Earth cable identification, origin, destination, description, continuity, and result are recorded and accepted.",
      verificationReference: "PI-TRF-314-D Switchroom Earth Cable Test Report; AS/NZS 3000; approved earthing drawings and cable schedule.",
      fields: instrumentFields,
      checklist: ["Cable tag number recorded.", "Origin and destination recorded.", "Cable description recorded.", "Earth continuity checked.", "Results recorded."],
      testSections: [{ id: "earthCableRegister", title: "Earth Cable Test Register", criteria: "Earth cable test results are complete and acceptable.", reference: "AS/NZS 3000", columns: ["Cable Tag No", "Origin", "Destination", "Cable Description", "Continuity", "Result", "Comments"], rows: Array.from({ length: 20 }, (_, index) => String(index + 1)) }]
    }),
    simpleElectricalInstallationTemplate({
      name: "VSD/SS Installation Report",
      documentNumber: "PI-TRF-315",
      revision: "1",
      sourceFile: "PI-TRF-315_1.xlsx",
      purpose: "Used for VSD/soft starter installation inspection, mechanical installation, electrical installation, and functional testing.",
      acceptanceCriteria: "VSD/SS is installed in accordance with approved drawings, mechanically secure, electrically terminated and earthed correctly, and functional checks are satisfactory.",
      verificationReference: "PI-TRF-315 VSD/SS Installation Report; approved drawings; manufacturer requirements; AS/NZS 3000; project specifications.",
      fields: instrumentFields,
      checklist: ["Pre-installation inspection completed.", "Mechanical installation checked.", "Electrical installation checked.", "Functional testing completed.", "Results reviewed and accepted."],
      summaryRows: summaryRowsFrom([
        ["Pre-Installation Inspection", "Conforms to specifications, sufficient clearance, no obstructions, and IP rating compliance."],
        ["Mechanical Installation", "Adequate support, alignment, access, and labelling."],
        ["Electrical Installation", "Continuity and polarity correct, no loose connections, and correct ratings."],
        ["Functional Testing", "Equipment operates correctly according to design and manufacturer requirements."]
      ]),
      testSections: [checklistSection("vsdSsInstallation", "VSD/SS Installation Checklist", ["Check for damage, correct type, and quantity.", "Ensure installation environment meets IP rating.", "Confirm correct routing and tray availability.", "Securely mounted, aligned, and level.", "Check ventilation and clearance.", "Verify correct phase sequence and secure connections.", "Verify correct termination as per wiring diagrams.", "Verify proper grounding to earth.", "Complete functional testing."], "VSD/SS installation checks are complete and acceptable.", "PI-TRF-315")]
    }),
    simpleElectricalInstallationTemplate({
      name: "CT Test Report",
      documentNumber: "PI-TRF-316",
      revision: "0",
      sourceFile: "PI-TRF-316_0.xlsx",
      purpose: "Used for current transformer visual inspection, insulation resistance, turns ratio, polarity, excitation/knee point, and winding resistance testing.",
      acceptanceCriteria: "CTs are visually acceptable, insulation resistance is satisfactory, ratio and polarity are correct, excitation/knee point results meet requirements, and winding resistance is within manufacturer specified values.",
      verificationReference: "PI-TRF-316 CT Test Report; IEC 61869-2; manufacturer test reports; approved drawings and specifications.",
      fields: [
        { key: "manufacturer", label: "Manufacturer", section: "CT Equipment Data", type: "text" },
        { key: "ctType", label: "Type", section: "CT Equipment Data", type: "text" },
        { key: "standard", label: "Standard", section: "CT Equipment Data", type: "text" },
        { key: "ratio", label: "Ratio", section: "CT Equipment Data", type: "text" },
        { key: "class", label: "Class", section: "CT Equipment Data", type: "text" },
        ...instrumentFields
      ],
      checklist: ["Visual inspection completed.", "Insulation resistance test completed.", "Turns ratio test completed.", "Polarity test completed.", "Excitation and knee point test completed.", "Winding resistance test completed."],
      summaryRows: summaryRowsFrom([
        ["Visual Inspection", "No physical damage, correct labelling, and all components present."],
        ["Insulation Resistance Test", "Minimum insulation resistance achieved."],
        ["Turns Ratio Test", "Measured ratio within specified tolerance of nameplate ratio."],
        ["Polarity Test", "Correct polarity as indicated by manufacturer."],
        ["Excitation and Knee Point Test", "Within manufacturer specified values."],
        ["Winding Resistance Test", "Within manufacturer specified values."]
      ]),
      testSections: [
        { id: "ctRatioPolarity", title: "Ratio and Polarity", criteria: "Measured ratio within specified tolerance of the nameplate ratio.", reference: "IEC 61869-2", columns: ["Phase", "Test Current", "Expected Reading (mA)", "Actual Reading (mA)", "% Error", "Polarity", "Result", "Comments"], rows: ["Phase R", "Phase W", "Phase B", "Phase N"] },
        { id: "ctInsulation", title: "Insulation Resistance", criteria: "Insulation resistance is within acceptance value.", reference: "IEC 61869-2", columns: ["Connection", "Injected Voltage", "Actual Measurement MΩ", "Result", "Comments"], rows: ["Primary - Secondary", "Primary - Ground", "Secondary - Ground"] },
        { id: "ctExcitation", title: "Excitation and Knee Point Test", criteria: "Excitation/knee point results meet manufacturer specified values.", reference: "IEC 61869-2", columns: ["Phase", "Voltage", "Current", "Knee Point", "Result", "Comments"], rows: ["Phase R", "Phase W", "Phase B"] },
        { id: "ctWindingResistance", title: "Winding Resistance", criteria: "Winding resistance is within manufacturer specified values.", reference: "IEC 61869-2", columns: ["Winding", "Injected Current", "Measurement", "Result", "Comments"], rows: ["Phase R", "Phase W", "Phase B", "Neutral"] }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "Protection Relay Test Report",
      documentNumber: "PI-TRF-318",
      revision: "1",
      sourceFile: "PI-TRF-318_1.xlsx",
      purpose: "Used for protection relay inspection, installation checks, wiring checks, functional testing, secondary injection, trip circuit supervision, and trip testing.",
      acceptanceCriteria: "Protection relay is installed, labelled, wired, earthed, configured, and tested in accordance with IEC 60255, approved schematics, relay settings, and manufacturer requirements.",
      verificationReference: "PI-TRF-318 Protection Relay Test Report; IEC 60255; approved schematics; relay settings; manufacturer requirements.",
      fields: [
        { key: "relayDescription", label: "Relay Description", section: "Relay Equipment Data", type: "text" },
        { key: "relayModel", label: "Relay Model", section: "Relay Equipment Data", type: "text" },
        { key: "relaySerialNo", label: "Relay Serial No", section: "Relay Equipment Data", type: "text" },
        { key: "settingsFile", label: "Settings File / Reference", section: "Relay Equipment Data", type: "text" },
        ...instrumentFields
      ],
      checklist: ["Visual inspection completed.", "Dimensions and location verified.", "Grounding system checked.", "Wiring and connections checked.", "Labelling and documentation verified.", "Protection settings verified.", "Relay self-test completed.", "Secondary injection testing completed.", "Trip circuit supervision checked.", "Functional trip test completed."],
      summaryRows: summaryRowsFrom([
        ["Visual Inspection", "No physical damage and correct relay identification."],
        ["Dimension and Location", "Installed as per approved drawings."],
        ["Grounding System", "Grounding is complete and secure."],
        ["Wiring and Connections", "Wiring and terminal connections match approved schematics."],
        ["Labelling and Documentation", "Labelling and documentation are correct and complete."],
        ["Functional Testing", "Relay functions operate as designed."]
      ]),
      testSections: [
        checklistSection("relayInspection", "Protection Relay Inspection", ["Visual Inspection", "Dimension and Location", "Grounding System", "Wiring and Connections", "Labelling and Documentation"], "Protection relay inspection checks are complete and acceptable.", "PI-TRF-318"),
        { id: "relayFunctionalTesting", title: "Protection Relay Functional Testing", criteria: "Relay functions and trip circuits operate as designed.", reference: "IEC 60255", columns: ["Test Item", "Setting / Injection", "Expected Operation", "Actual Operation", "Result", "Comments"], rows: ["Protection Settings Verification", "Relay Self-Test", "Secondary Injection Testing", "Trip Circuit Supervision", "Functional Trip Test"] }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "MV/HV Power Cable Test Report",
      documentNumber: "PI-TRF-319",
      revision: "1",
      sourceFile: "PI-TRF-319_1.xlsx",
      purpose: "Used for MV/HV power cable visual inspection, insulation resistance, and VLF hi-pot testing.",
      acceptanceCriteria: "Cable is free from damage, terminations are correctly installed, insulation resistance is acceptable before and after VLF testing, and VLF testing is completed with no breakdown.",
      verificationReference: "PI-TRF-319 MV/HV Power Cable Test Report; IEC 60502-2; AS 2067; approved cable schedule and project specifications.",
      fields: [
        { key: "swrDescription", label: "SWR Description", section: "Cable Data", type: "text" },
        { key: "manufacturer", label: "Manufacturer", section: "Cable Data", type: "text" },
        { key: "ratedVoltageKv", label: "Rated Voltage (kV)", section: "Cable Data", type: "text" },
        { key: "frequencyHz", label: "Frequency (Hz)", section: "Cable Data", type: "text" },
        ...instrumentFields
      ],
      checklist: ["Cable visual inspection completed.", "Cable terminations, connectors, and accessories checked.", "Insulation resistance test completed before VLF test.", "VLF test generator calibration/setup checked.", "VLF hi-pot test completed.", "Insulation resistance test completed after VLF test."],
      testSections: [
        checklistSection("mvhvCableChecklist", "MV/HV Power Cable Inspection Checklist", ["Cable free from physical damage, contamination, or moisture ingress.", "Cable terminations, connectors, and accessories correctly installed.", "VLF test equipment calibrated and functioning correctly."], "Cable inspection checks are complete and acceptable.", "PI-TRF-319"),
        { id: "vlfHiPot", title: "VLF Hi-Pot Test", criteria: "No breakdown during VLF testing.", reference: "IEC 60502-2 / AS 2067", columns: ["Cable / Phase", "Test Voltage", "Duration", "Leakage Current", "Result", "Comments"], rows: ["L1", "L2", "L3"] },
        { id: "mvhvCableIr", title: "Insulation Resistance Test", criteria: "Insulation resistance values are acceptable before and after VLF test.", reference: "IEC 60502-2 / AS 2067", columns: ["Test Connection", "Test Voltage", "Before MΩ", "After MΩ", "Result", "Comments"], rows: ["L1 - GND", "L2 - GND", "L3 - GND"] }
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "MV/HV SWG Interlocking Inspection Report",
      documentNumber: "PI-TRF-320",
      revision: "0",
      sourceFile: "PI-TRF-320_0.xlsx",
      purpose: "Used for MV/HV switchgear manual, electrical, mechanical, and key interlocking checks.",
      acceptanceCriteria: "Interlocking systems prevent unsafe operation, VCB/earth switch/bus tie functions operate correctly, fortress key locks operate in the required sequence, and electrical interlocks respond correctly.",
      verificationReference: "PI-TRF-320 MV/HV SWG Interlocking Inspection Report; approved interlocking scheme; manufacturer requirements; project specifications.",
      fields: [{ key: "panel", label: "Panel", section: "Equipment Details", type: "text" }],
      checklist: ["Manual interlocking checked.", "Electrical control check completed.", "Earth switch operation checked.", "Incomer and bus tie breaker interlock checked.", "Mechanical interlocking checked.", "Electrical interlocking checked.", "Fortress key interlock system checked where applicable."],
      summaryRows: summaryRowsFrom([
        ["Manual and Electrical Operation", "The interlocking system performs smoothly in manual and electrical operations."],
        ["Mechanical Interlocking Test", "Mechanical interlock prevents unsafe operation."],
        ["Electrical Interlocking Test", "Electrical interlock responds correctly to control inputs."],
        ["Fortress Key Interlock", "Key interlock system operates in the prescribed sequence."]
      ]),
      testSections: [
        checklistSection("mvhvSwgInterlock", "MV/HV SWG Interlocking Checklist", ["Manual racking of VCB checked.", "Electrical control check completed.", "Earth switch operation checked.", "Incomer and bus tie breaker interlock checked.", "VCB and earth switch mechanical interlock checked.", "Electrical interlock verification completed.", "Fortress key visual inspection completed.", "Fortress key mechanical functionality checked.", "Fortress key safety interlock testing completed.", "Key management checked."], "Interlocking checks are complete and acceptable.", "PI-TRF-320")
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "RMU Interlocking Inspection Report",
      documentNumber: "PI-TRF-321",
      revision: "0",
      sourceFile: "PI-TRF-321_0.xlsx",
      purpose: "Used for RMU mechanical and electrical interlocking inspection checks.",
      acceptanceCriteria: "Mechanical and electrical interlocks prevent unsafe circuit breaker, earth switch, and disconnect switch operations and function consistently across test cycles.",
      verificationReference: "PI-TRF-321 RMU Interlocking Inspection Report; approved interlocking scheme; manufacturer requirements; project specifications.",
      fields: [{ key: "panel", label: "Panel", section: "Equipment Details", type: "text" }],
      checklist: ["Circuit breaker mechanical interlock checked.", "Earth switch mechanical interlock checked.", "Disconnect switch mechanical interlock checked.", "Circuit breaker electrical interlock checked.", "Earth switch electrical interlock checked.", "Disconnect switch electrical interlock checked."],
      summaryRows: summaryRowsFrom([
        ["Mechanical Interlocks", "Mechanical interlocks prevent unsafe operations as specified."],
        ["Electrical Interlocks", "Electrical interlocks correctly inhibit unsafe operations."],
        ["Interlock Reliability", "All interlocks function consistently and reliably through multiple test cycles."]
      ]),
      testSections: [
        checklistSection("rmuMechanicalInterlock", "RMU Mechanical Interlock", ["Circuit breaker interlock checked.", "Earth switch interlock checked.", "Disconnect switch interlock checked."], "Mechanical interlocks operate correctly.", "PI-TRF-321"),
        checklistSection("rmuElectricalInterlock", "RMU Electrical Interlock", ["Circuit breaker electrical interlock checked.", "Earth switch electrical interlock checked.", "Disconnect switch electrical interlock checked."], "Electrical interlocks operate correctly.", "PI-TRF-321")
      ]
    }),
    simpleElectricalInstallationTemplate({
      name: "Equipment Installation Report",
      documentNumber: "PI-TRF-322",
      revision: "0",
      sourceFile: "PI-TRF-322_0.xlsx",
      purpose: "Used for equipment/panel installation inspection covering pre-installation, mechanical installation, and electrical installation checks.",
      acceptanceCriteria: "Equipment is the correct type and quantity, installation environment is suitable, mounting is secure and level, electrical terminations and earthing are correct, and ratings are verified.",
      verificationReference: "PI-TRF-322 Equipment Installation Report; approved drawings; AS/NZS 3000; project specifications.",
      checklist: ["Pre-installation inspection completed.", "Mechanical installation checked.", "Electrical installation checked.", "Labels and circuit identification checked.", "Grounding and ratings checked."],
      summaryRows: summaryRowsFrom([
        ["Pre-Installation Inspection", "Conforms to specifications, sufficient clearance, no obstructions, and IP rating compliance."],
        ["Mechanical Installation", "No visible gaps, adequate support, smooth operation, and labels are clear and accurate."],
        ["Electrical Installation", "Continuity and polarity correct, no loose connections, and correct ratings."]
      ]),
      testSections: [
        checklistSection("equipmentInstallation", "Equipment Installation Checklist", ["Check for damage, correct type, and quantity.", "Ensure installation environment meets IP rating.", "Confirm correct routing and tray availability.", "Ensure conditions meet IP rating and ventilation needs.", "Securely mounted, aligned, and level.", "Brackets and supports installed correctly.", "Door hinges, locks, and seals checked.", "Circuit and component labels verified.", "Correct phase sequence and secure connections.", "Terminations verified as per wiring diagrams.", "Grounding to earth completed as per AS/NZS 3000.", "Installation and rating checks completed."], "Equipment installation checks are complete and acceptable.", "PI-TRF-322")
      ]
    })
  ];
}

function simpleKioskTemplate(config) {
  return {
    id: `tpl-kiosk-${slug(config.documentNumber)}-${slug(config.name)}`,
    discipline: "Electrical",
    category: "Kiosk Substation",
    status: "Master",
    type: config.type || "ITR Template / Test Record",
    purpose: config.purpose,
    acceptanceCriteria: config.acceptanceCriteria,
    verificationReference: config.verificationReference,
    fieldDefinitions: standardElectricalInstallationFieldDefinitions(config.fields || []),
    checklist: config.checklist || [],
    summaryRows: config.summaryRows || [],
    testSections: config.testSections || [],
    signatureRoles: config.signatureRoles || ["Tested By", "Approved By", "Project Controller", "Client"],
    sourceFile: config.sourceFile,
    revisionHistory: [{ revision: config.revision, date: "2026-06-11", description: `Created from ${config.sourceFile} reference workbook` }],
    ...config
  };
}

function additionalKioskTemplates() {
  const sharedElectricalTemplates = additionalElectricalInstallationTemplates().map(template => ({
    ...template,
    id: `tpl-kiosk-${slug(template.documentNumber)}-${slug(template.name)}`,
    category: "Kiosk Substation",
    purpose: String(template.purpose || "").replace(/^Used for /, "Used for kiosk substation "),
    verificationReference: `${template.verificationReference || ""} Kiosk substation project requirements.`.trim(),
    revisionHistory: [{ revision: template.revision, date: "2026-06-11", description: `Created from ${template.sourceFile} kiosk substation reference workbook` }]
  }));

  return [
    ...sharedElectricalTemplates,
    simpleKioskTemplate({
      name: "Kiosk Secondary Steel Checklist",
      documentNumber: "PI-TRF-329",
      revision: "0",
      sourceFile: "PI-TRF-329_0.xlsx",
      type: "ITR Template / Inspection Checklist",
      purpose: "Used for inspecting kiosk secondary steel items including leg columns, stairs, landing, handrails, and gratings.",
      acceptanceCriteria: "Kiosk secondary steel components are free from damage, correctly fitted, structurally sound, protected, aligned, and compliant with approved drawings and project requirements.",
      verificationReference: "PI-TRF-329 Kiosk Secondary Steel Checklist; approved kiosk fabrication drawings; project specifications.",
      checklist: ["Leg columns checked.", "Stairs checked.", "Landing checked.", "Handrails checked.", "Gratings checked.", "Comments and sign-off completed."],
      testSections: [{
        id: "kioskSecondarySteelChecklist",
        title: "Kiosk Secondary Steel Checklist",
        criteria: "Secondary steel inspection items are acceptable.",
        reference: "PI-TRF-329",
        columns: ["Checklist Item", "Checked", "Result", "Comments"],
        rows: ["Leg Columns - surface condition", "Leg Columns - welds and joints", "Leg Columns - coating and protection", "Leg Columns - base plates and mounting holes", "Stairs - structural integrity", "Stairs - step uniformity", "Stairs - anti-slip surface", "Stairs - welds and fixing", "Landing - alignment and leveling", "Landing - surface condition", "Landing - fixing points", "Handrails - welds and joints", "Handrails - surface finish", "Handrails - coating and protection", "Handrails - mounting brackets", "Gratings - position and fastening", "Gratings - surface condition", "Gratings - slip resistance", "Gratings - coating and protection"]
      }]
    }),
    simpleKioskTemplate({
      name: "Kiosk Substation Checklist",
      documentNumber: "PI-TRF-402",
      revision: "0",
      sourceFile: "PI-TRF-402_0.xlsx",
      type: "ITR Template / Inspection Checklist",
      purpose: "Used for kiosk substation inspection covering fabrication, enclosure, internal layout, RMU, transformer, MCC, UPS, battery, distribution boards, communications, earthing, IP sealing, labels, signage, and accessories.",
      acceptanceCriteria: "Kiosk substation installation and assembly checks are complete, equipment is correctly installed, enclosure and sealing requirements are met, electrical and earthing works comply with approved drawings, and labelling/signage/accessories are complete.",
      verificationReference: "PI-TRF-402 Kiosk Substation Checklist; approved kiosk substation drawings; project specifications; AS/NZS 3000; AS/NZS 2067; manufacturer requirements.",
      checklist: ["General fabrication checked.", "Enclosure and doors checked.", "Internal layout and mechanical installations checked.", "RMU installation checked.", "Transformer installation checked.", "MCC installation checked.", "UPS installation checked.", "Battery cabinet installation checked.", "Lighting and small power DB installation checked.", "UPS distribution board installation checked.", "Communications cabinet installation checked.", "Electrical and earthing checked.", "IP rating and sealing checked.", "Labels, signage, and accessories checked."],
      testSections: [{
        id: "kioskSubstationChecklist",
        title: "Kiosk Substation Checklist",
        criteria: "Kiosk substation inspection items are complete and acceptable.",
        reference: "PI-TRF-402",
        columns: ["Checklist Item", "Checked", "Result", "Comments"],
        rows: ["General Fabrication", "Enclosure and Doors", "Internal Layout and Mechanical Installations", "RMU Installation", "Transformer Installation", "MCC Installation", "UPS Installation", "Battery Cabinet Installation", "L&SP Lighting and Small Power DB Installation", "UPS Distribution Board Installation", "Communications Cabinet Installation", "Electrical and Earthing", "IP Rating and Sealing", "Labels, Signage and Accessories"]
      }]
    }),
    simpleKioskTemplate({
      name: "Kiosk Fabrication Checklist",
      documentNumber: "PI-TRF-403",
      revision: "0",
      sourceFile: "PI-TRF-403_0.xlsx",
      type: "ITR Template / Fabrication Checklist",
      purpose: "Used for kiosk fabrication inspection covering base frame, enclosure, surface treatment, doors, IP rating compliance, cable ladder, and final visual/dimensional checks.",
      acceptanceCriteria: "Kiosk fabrication is completed to approved drawings, base frame and enclosure are dimensionally correct, coating and door hardware are acceptable, IP sealing requirements are met, cable ladder is installed correctly, and final visual/dimensional checks are satisfactory.",
      verificationReference: "PI-TRF-403 Kiosk Fabrication Checklist; approved kiosk fabrication drawings; coating specification; project specifications.",
      checklist: ["Base frame hot-dip galvanised checks completed.", "Metal enclosure zinc steel construction checked.", "Powder coated finish checked.", "Swing doors with three-point locking handles checked.", "IP rating compliance checked.", "Cable ladder checked.", "Final visual and dimensional check completed."],
      testSections: [{
        id: "kioskFabricationChecklist",
        title: "Kiosk Fabrication Checklist",
        criteria: "Kiosk fabrication inspection items are complete and acceptable.",
        reference: "PI-TRF-403",
        columns: ["Checklist Item", "Checked", "Result", "Comments"],
        rows: ["Base Frame - Hot-Dip Galvanised", "Metal Enclosure - Zinc Steel Construction", "Surface Treatment - Powder Coated Finish", "Doors - Swing with Three-Point Locking Handles", "IP Rating Compliance", "Cable Ladder", "Final Visual and Dimensional Check"]
      }]
    })
  ];
}

function additionalSwrTemplates() {
  const passFailComments = ["Item", "Result", "Comments"];
  return [
    simpleSwrTemplate({
      name: "Steel and Welding Checklist",
      documentNumber: "PI-TRF-202",
      revision: "2",
      sourceFile: "PI-TRF-202_2.xlsx",
      purpose: "Used for recording switchroom steel fabrication and welding inspection checks.",
      acceptanceCriteria: "Steel and welding activities are completed safely, materials and WPS requirements are verified, welds are visually acceptable, NDT requirements are satisfied, and sign-off is completed.",
      verificationReference: "PI-TRF-202 Steel and Welding Checklist; AS/NZS 1554; approved fabrication drawings and project specifications.",
      fieldDefinitions: pi202FieldDefinitions(),
      checklist: [],
      testSections: pi202TestSections()
    }),
    simpleSwrTemplate({
      name: "Paint DFT Record",
      documentNumber: "PI-TRF-204",
      revision: "0",
      sourceFile: "PI-TRF-204_0.xlsx",
      purpose: "Used for recording protective coating dry film thickness readings across coating stages.",
      acceptanceCriteria: "DFT readings are recorded for each coating stage and comply with the specified coating system requirements.",
      verificationReference: "PI-TRF-204 Paint DFT Record; coating specification; AS 3894 where applicable.",
      fieldDefinitions: pi204FieldDefinitions(),
      checklist: ["Prime/stripe coat DFT readings recorded.", "Second coat DFT readings recorded.", "Third coat DFT readings recorded where applicable.", "Fourth coat DFT readings recorded where applicable.", "Compliance confirmed for recorded DFT values."],
      testSections: pi204TestSections()
    }),
    simpleSwrTemplate({
      name: "Coating Application Equipment and Environment Report",
      documentNumber: "PI-TRF-205",
      revision: "0",
      sourceFile: "PI-TRF-205_0.xlsx",
      purpose: "Used for recording coating application environment, method, equipment, air supply, and test equipment details.",
      acceptanceCriteria: "Coating application environment, equipment, air supply, and test equipment are suitable and documented before application.",
      verificationReference: "PI-TRF-205 Coating Application Equipment & Environment Report; coating specification; manufacturer requirements.",
      fieldDefinitions: pi205FieldDefinitions(),
      checklist: ["Application environment checked.", "Application method and equipment recorded.", "Air supply equipment recorded.", "Test equipment type/model/method recorded.", "Supervisor and client sign-off completed."],
      testSections: pi205TestSections()
    }),
    simpleSwrTemplate({
      name: "Coating Inspection Report",
      documentNumber: "PI-TRF-206",
      revision: "0",
      sourceFile: "PI-TRF-206_0.xlsx",
      purpose: "Used for recording coating system details, DFT summary, cure checks, and final coating assessment.",
      acceptanceCriteria: "Coating system details are documented, DFT readings comply with specification, cure checks pass, and final coating assessment is acceptable.",
      verificationReference: "PI-TRF-206 Coating Inspection Report; coating specification; AS 3894 where applicable.",
      fieldDefinitions: pi206FieldDefinitions(),
      checklist: ["Coating system details recorded.", "Dry film thickness values recorded.", "MEK rub method completed.", "Comments and sign-off completed."],
      testSections: pi206TestSections()
    }),
    simpleSwrTemplate({
      name: "Applicators Records",
      documentNumber: "PI-TRF-207",
      revision: "0",
      sourceFile: "PI-TRF-207_0.xlsx",
      purpose: "Used for recording weather, ambient, and surface conditions during coating application.",
      acceptanceCriteria: "Weather and ambient/surface conditions are recorded and confirmed acceptable for coating application.",
      verificationReference: "PI-TRF-207 Applicators Records; coating specification; manufacturer environmental limits.",
      checklist: ["Weather conditions recorded.", "Ambient and surface conditions recorded at start and end.", "OK to paint assessment completed.", "Supervisor and client sign-off completed."],
      testSections: pi207TestSections()
    }),
    simpleSwrTemplate({
      name: "Paint and Coating Inspection Report",
      documentNumber: "PI-TRF-208",
      revision: "0",
      sourceFile: "Merged from PI-TRF-323, PI-TRF-205, PI-TRF-207, PI-TRF-204, and PI-TRF-206",
      purpose: "Used as a consolidated paint and coating inspection report covering paint/coating inspection, environmental and surface preparation records, coating application records, dry film thickness records, and final coating inspection records.",
      acceptanceCriteria: "Paint and coating inspections, environmental conditions, application records, DFT readings, MEK rub method, comments, and sign-off are completed and comply with project coating specifications, approved procedures, and manufacturer requirements.",
      verificationReference: "PI-TRF-208 Paint and Coating Inspection Report; PI-TRF-323; PI-TRF-205; PI-TRF-207; PI-TRF-204; PI-TRF-206; coating specification; AS 1627; AS 3894; manufacturer requirements.",
      fieldDefinitions: pi208FieldDefinitions(),
      checklist: [],
      testSections: pi208TestSections()
    }),
    simpleSwrTemplate({
      name: "Paint and Coating Checklist",
      documentNumber: "PI-TRF-323",
      revision: "0",
      sourceFile: "PI-TRF-323_0.xlsx",
      purpose: "Used for paint and coating inspection checks including surface preparation, material verification, DFT, environment, and sign-off.",
      acceptanceCriteria: "Surface preparation, coating application, materials, DFT, environmental conditions, documentation, and final sign-off comply with project and coating requirements.",
      verificationReference: "PI-TRF-323 Paint and Coating Checklist; AS 1627; coating specification; manufacturer requirements.",
      fieldDefinitions: pi323FieldDefinitions(),
      checklist: [],
      testSections: pi323TestSections()
    }),
    simpleSwrTemplate({
      name: "Switchroom Heavy Fabrication Checklist",
      documentNumber: "PI-TRF-327",
      revision: "0",
      sourceFile: "PI-TRF-327_0.xlsx",
      purpose: "Used for inspecting switchroom heavy fabrication components.",
      acceptanceCriteria: "Heavy fabrication items are dimensionally correct, aligned, structurally sound, and compliant with approved drawings and project requirements.",
      verificationReference: "PI-TRF-327 Switchroom Heavy Fabrication Checklist; approved fabrication drawings; project specifications.",
      checklist: ["Base frame checked.", "Floor joist checked.", "Portal frame checked.", "Framework elevation, purlins, cross braces, and door frame checked.", "Lifting lugs checked.", "Comments and sign-off completed."],
      testSections: [{
        id: "heavyFabricationChecklist",
        title: "Switchroom Heavy Fabrication Checklist",
        criteria: "Heavy fabrication inspection items are acceptable.",
        reference: "PI-TRF-327",
        columns: passFailComments,
        rows: ["Base Frame - dimensions and alignment", "Base Frame - welding connections", "Base Frame - structural integrity", "Floor Joist - spacing and alignment", "Floor Joist - welding", "Portal Frame - alignment and positioning", "Portal Frame - welds and connections", "Framework - high / low / plan views", "Purlins", "Cross Brace", "Door Frame", "Lifting Lugs - position and number", "Lifting Lugs - welds and reinforcement", "Lifting Lugs - size and thickness"]
      }]
    }),
    simpleSwrTemplate({
      name: "Switchroom Light Fabrication Checklist",
      documentNumber: "PI-TRF-328",
      revision: "0",
      sourceFile: "PI-TRF-328_0.xlsx",
      purpose: "Used for inspecting switchroom light fabrication and fit-out components.",
      acceptanceCriteria: "Light fabrication items are installed, aligned, secured, sealed, finished, and compliant with approved drawings and project requirements.",
      verificationReference: "PI-TRF-328 Switchroom Light Fabrication Checklist; approved drawings; project specifications.",
      checklist: ["Cable ladders checked.", "Dropped boxes checked.", "Flooring and penetrations checked.", "Walls, insulation, cladding, doors, and painting checked.", "Roofing and insulation checked.", "Kick plates checked.", "AC and wall mounting plates checked.", "Comments and sign-off completed."],
      testSections: [{
        id: "lightFabricationChecklist",
        title: "Switchroom Light Fabrication Checklist",
        criteria: "Light fabrication inspection items are acceptable.",
        reference: "PI-TRF-328",
        columns: passFailComments,
        rows: ["Cable Ladder", "Dropped Box", "Flooring - cut-outs and penetrations", "Flooring - main flooring", "Flooring Cover", "Walls - insulation", "Walls - cladding", "Walls - doors", "Walls - painting", "Roofing - insulation", "Roofing - cladding", "Kick Plate", "AC Mounting Plate and Wall Mounting Plate"]
      }]
    }),
    simpleSwrTemplate({
      name: "Switchroom Secondary Steel Checklist",
      documentNumber: "PI-TRF-329",
      revision: "0",
      sourceFile: "PI-TRF-329_0.xlsx",
      purpose: "Used for inspecting switchroom secondary steel items.",
      acceptanceCriteria: "Secondary steel components are free from damage, correctly welded/fixed, protected, aligned, and compliant with approved drawings and project requirements.",
      verificationReference: "PI-TRF-329 Switchroom Secondary Steel Checklist; approved drawings; project specifications.",
      checklist: ["Leg columns checked.", "Stairs checked.", "Landing checked.", "Handrails checked.", "Gratings checked.", "Comments and sign-off completed."],
      testSections: [{
        id: "secondarySteelChecklist",
        title: "Switchroom Secondary Steel Checklist",
        criteria: "Secondary steel inspection items are acceptable.",
        reference: "PI-TRF-329",
        columns: passFailComments,
        rows: ["Leg Columns - surface condition", "Leg Columns - welds and joints", "Leg Columns - coating and protection", "Leg Columns - base plates and mounting holes", "Stairs - structural integrity", "Stairs - step uniformity", "Stairs - anti-slip surface", "Stairs - welds and fixing", "Landing - alignment and leveling", "Landing - surface condition", "Landing - fixing points", "Handrails - welds and joints", "Handrails - surface finish", "Handrails - coating and protection", "Handrails - mounting brackets", "Gratings - position and fastening", "Gratings - surface condition", "Gratings - slip resistance", "Gratings - coating and protection"]
      }]
    })
  ];
}

const defaultTemplates = [
  plummersPiTrf110Template(),
  plummersPiTrf118Template(),
  plummersPiTrf105Template(),
  ...additionalMccTemplates(),
  ...additionalElectricalInstallationTemplates(),
  ...additionalKioskTemplates(),
  ...additionalSwrTemplates()
];

const seed = {
  users: [
    { id: "u-admin", name: "Admin User", email: "admin@company.local", passwordHash: hashPassword("password"), role: "Admin", company: "Plummers Industries", position: "System Administrator", department: "QA", status: "Active" },
    { id: "u-management", name: "Management User", email: "management@company.local", passwordHash: hashPassword("password"), role: "Management", company: "Plummers Industries", position: "Management", department: "Management", status: "Active" },
    { id: "u-qa", name: "Project Controller", email: "qa@company.local", passwordHash: hashPassword("password"), role: "Project Controller", company: "Plummers Industries", position: "Project Controller", department: "Quality", status: "Active" },
    { id: "u-tester", name: "Tester User", email: "tester@company.local", passwordHash: hashPassword("password"), role: "Tester", company: "Plummers Industries", position: "Test Technician", department: "Testing", status: "Active" },
    { id: "u-production", name: "Testing Support", email: "production@company.local", passwordHash: hashPassword("password"), role: "Tester", company: "Plummers Industries", position: "Production Testing", department: "Workshop", status: "Active" },
    { id: "u-pm", name: "Supervisor", email: "pm@company.local", passwordHash: hashPassword("password"), role: "Supervisor", company: "Plummers Industries", position: "Supervisor", department: "Projects", status: "Active" },
    { id: "u-client", name: "Client", email: "client@company.local", passwordHash: hashPassword("password"), role: "Client", company: "Client Company", position: "Client", department: "Client Review", status: "Active" },
    { id: "u-doc-control", name: "Doc Control", email: "doccontrol@company.local", passwordHash: hashPassword("password"), role: "Doc Control", company: "Plummers Industries", position: "Document Controller", department: "Document Control", status: "Active" }
  ],
  projects: [
    {
      id: "p-1001",
      projectNumber: "PRJ-1001",
      clientName: "Example Mining Client",
      purchaseOrder: "PO-45821",
      equipmentName: "Main Switchboard MSB-01",
      location: "Perth Workshop",
      drawingList: "DWG-E-100, DWG-E-101",
      specifications: "AS/NZS 61439, Client Electrical Specification Rev 3",
      requiredItrList: ["Switchboard Inspection ITR"],
      createdAt: new Date().toISOString()
    }
  ],
  templates: defaultTemplates,
  records: [],
  signatories: [],
  packages: [],
  itps: [],
  ncrItems: [],
  rolePermissions: cloneRolePermissions(rolePermissions),
  audit: []
};

function ensureDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    fs.writeFileSync(DB_PATH, JSON.stringify(seed, null, 2));
  }
}

function readDb() {
  ensureDb();
  const db = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  let changed = false;
  if (db.roleMigrationVersion !== "20260606-new-roles") {
    const oneTimeRoleMap = {
      "QA Inspector": "Project Controller",
      "QA Manager": "Project Controller",
      QA: "Project Controller",
      Testing: "Tester",
      Tester: "Tester",
      Production: "Tester",
      "Project Controller": "Supervisor",
      "Project Manager": "Supervisor",
      "Client Reviewer": "Client",
      Viewer: "Client"
    };
    for (const user of db.users || []) {
      const mappedRole = oneTimeRoleMap[user.role];
      if (mappedRole) {
        user.role = mappedRole;
        if (mappedRole === "Project Controller" && /qa inspector/i.test(user.position || "")) user.position = "Project Controller";
        if (mappedRole === "Supervisor" && /project controller/i.test(user.position || "")) user.position = "Supervisor";
        if (mappedRole === "Tester" && /testing/i.test(user.position || "")) user.position = "Tester";
        changed = true;
      }
    }
    db.roleMigrationVersion = "20260606-new-roles";
    changed = true;
  }
  if (db.rolePermissionMigrationVersion !== "20260606-new-role-permissions") {
    db.rolePermissions = cloneRolePermissions(rolePermissions);
    db.rolePermissionMigrationVersion = "20260606-new-role-permissions";
    changed = true;
  }
  const normalizedRolePermissions = normalizeRolePermissionsConfig(db.rolePermissions);
  if (JSON.stringify(db.rolePermissions || {}) !== JSON.stringify(normalizedRolePermissions)) {
    db.rolePermissions = normalizedRolePermissions;
    changed = true;
  }
  activeRolePermissions = db.rolePermissions;
  roles = buildRoles(db.rolePermissions);
  if (!Array.isArray(db.signatories)) {
    db.signatories = [];
    changed = true;
  }
  if (!Array.isArray(db.packages)) {
    db.packages = [];
    changed = true;
  }
  if (!Array.isArray(db.itps)) {
    db.itps = [];
    changed = true;
  }
  if (!Array.isArray(db.ncrItems)) {
    db.ncrItems = [];
    changed = true;
  }
  if (!Array.isArray(db.users)) {
    db.users = [];
    changed = true;
  }
  for (const user of db.users || []) {
    if (legacyRoleNames[user.role]) {
      user.role = legacyRoleNames[user.role];
      changed = true;
    }
    if (!roleNames.includes(user.role)) {
      user.role = "Client";
      changed = true;
    }
    if (user.fullName && !user.name) {
      user.name = user.fullName;
      changed = true;
    }
    if (user.status === undefined) {
      user.status = user.active === false ? "Inactive" : "Active";
      changed = true;
    }
    if (user.active === undefined) {
      user.active = user.status !== "Inactive";
      changed = true;
    }
    for (const [key, value] of Object.entries({
      company: user.role === "Client" ? "Client Company" : "Plummers Industries",
      position: user.role,
      department: "",
      jobNumber: "",
      jobNumbers: normalizeJobNumbers(user.jobNumber),
      createdAt: new Date().toISOString(),
      lastLogin: ""
    })) {
      if (user[key] === undefined) {
        user[key] = value;
        changed = true;
      }
    }
    if (!Array.isArray(user.jobNumbers)) {
      user.jobNumbers = normalizeJobNumbers(user.jobNumber);
      changed = true;
    }
    const normalizedUserJobs = roleUsesJobRestriction(user.role)
      ? normalizeJobNumbers(user.jobNumbers.length ? user.jobNumbers : user.jobNumber)
      : [];
    if (JSON.stringify(user.jobNumbers) !== JSON.stringify(normalizedUserJobs)) {
      user.jobNumbers = normalizedUserJobs;
      changed = true;
    }
    if (user.jobNumber !== user.jobNumbers.join(", ")) {
      user.jobNumber = user.jobNumbers.join(", ");
      changed = true;
    }
    if (user.passwordHash === undefined && user.password !== undefined) {
      user.passwordHash = user.password;
      delete user.password;
      changed = true;
    }
    if (user.passwordHash && !String(user.passwordHash).startsWith("pbkdf2$")) {
      user.passwordHash = hashPassword(user.passwordHash);
      changed = true;
    }
  }
  const defaultExtraUsers = [
    { id: "u-client", name: "Client", email: "client@company.local", role: "Client", company: "Client Company", position: "Client", department: "Client Review" },
    { id: "u-management", name: "Management User", email: "management@company.local", role: "Management", company: "Plummers Industries", position: "Management", department: "Management" },
    { id: "u-project-controller", name: "Project Controller", email: "inspector@company.local", role: "Project Controller", company: "Plummers Industries", position: "Project Controller", department: "Quality" },
    { id: "u-testing", name: "Tester User", email: "tester@company.local", role: "Tester", company: "Plummers Industries", position: "Tester", department: "Testing" },
    { id: "u-supervisor", name: "Supervisor", email: "pm@company.local", role: "Supervisor", company: "Plummers Industries", position: "Supervisor", department: "Projects" },
    { id: "u-doc-control", name: "Doc Control", email: "doccontrol@company.local", role: "Doc Control", company: "Plummers Industries", position: "Document Controller", department: "Document Control" }
  ];
  for (const defaultUser of defaultExtraUsers) {
    if (!(db.users || []).some(user => user.email.toLowerCase() === defaultUser.email.toLowerCase())) {
      db.users.push({
        ...defaultUser,
        passwordHash: hashPassword("password"),
        status: "Active",
        active: true,
        createdAt: new Date().toISOString(),
        lastLogin: "",
        updatedAt: new Date().toISOString()
      });
      changed = true;
    }
  }
  for (const project of db.projects || []) {
    if (legacyCategoryNames[project.category]) {
      project.category = legacyCategoryNames[project.category];
      changed = true;
    }
    if (!categories.includes(project.category)) {
      project.category = "MCC";
      changed = true;
    }
    if (project.projectName === undefined) {
      project.projectName = project.projectNumber || "";
      changed = true;
    }
    if (project.orderRefNo === undefined) {
      project.orderRefNo = project.purchaseOrder || "";
      changed = true;
    }
    if (project.plummersJobNo === undefined) {
      project.plummersJobNo = /^\d+$/.test(String(project.projectNumber || "")) ? String(project.projectNumber) : "";
      changed = true;
    }
    if (project.plummersDocNo === undefined) {
      project.plummersDocNo = "";
      changed = true;
    }
    if (project.customerDocNo === undefined) {
      project.customerDocNo = "";
      changed = true;
    }
    if (project.equipmentDescription === undefined) {
      project.equipmentDescription = project.equipmentName || "";
      changed = true;
    }
    if (project.switchboardNumber === undefined) {
      project.switchboardNumber = "";
      changed = true;
    }
    if (project.projectController === undefined) {
      project.projectController = "";
      changed = true;
    }
  }
  const existingProjectJobNumbers = [
    ...new Set((db.projects || []).flatMap(project => normalizeJobNumbers(project.plummersJobNo || project.projectNumber)))
  ];
  for (const user of db.users || []) {
    if (user.role === "Client" && !assignedJobNumbers(user).length && existingProjectJobNumbers.length) {
      user.jobNumbers = existingProjectJobNumbers;
      user.jobNumber = existingProjectJobNumbers.join(", ");
      changed = true;
    }
  }
  for (const template of db.templates || []) {
    if (legacyCategoryNames[template.category]) {
      template.category = legacyCategoryNames[template.category];
      changed = true;
    }
    if (!categories.includes(template.category)) {
      template.category = template.id === "tpl-switchboard" ? "MCC" : "Electrical Equipment Installation";
      changed = true;
    }
    if (!template.status) {
      template.status = template.id === "tpl-switchboard" ? "Master" : "Active";
      changed = true;
    }
    const normalizedTemplateSections = normalizeCtMilliampColumns(template.testSections || []);
    if (normalizedTemplateSections.changed) {
      template.testSections = normalizedTemplateSections.sections;
      changed = true;
    }
    if (template.documentNumber === "PI-TRF-105") {
      const nextFields = (template.fieldDefinitions || []).filter(field => !["switchboardNumber", "referenceDrawing", "microOhmmeter", "calibrationCertificate", "calibrationExpiryDate"].includes(field.key));
      const hasInstrumentUsed = nextFields.some(field => field.key === "instrumentUsed");
      const hasMakeBrand = nextFields.some(field => field.key === "makeBrand");
      const hasCalibrationDate = nextFields.some(field => field.key === "calibrationDate");
      const instrumentIndex = nextFields.findIndex(field => field.section === "Instrument Data");
      const standardFields = [
        { key: "instrumentUsed", label: "Instrument Used", section: "Instrument Data", type: "text" },
        { key: "makeBrand", label: "Make / Brand", section: "Instrument Data", type: "text" },
        { key: "calibrationDate", label: "Calibration Date", section: "Instrument Data", type: "date" }
      ].filter(field => !(
        (field.key === "instrumentUsed" && hasInstrumentUsed) ||
        (field.key === "makeBrand" && hasMakeBrand) ||
        (field.key === "calibrationDate" && hasCalibrationDate)
      ));
      if (standardFields.length) {
        nextFields.splice(instrumentIndex >= 0 ? instrumentIndex : nextFields.length, 0, ...standardFields);
      }
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-112") {
      const nextFields = atsTemplateFieldDefinitions();
      const nextChecklist = atsChecklistItems();
      const nextSummaryRows = atsSummaryRows();
      const nextTestSections = atsTestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.checklist || []) !== JSON.stringify(nextChecklist)) {
        template.checklist = nextChecklist;
        changed = true;
      }
      if (JSON.stringify(template.summaryRows || []) !== JSON.stringify(nextSummaryRows)) {
        template.summaryRows = nextSummaryRows;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-113") {
      const nextFields = relayTemplateFieldDefinitions();
      const nextChecklist = relayChecklistItems();
      const nextSummaryRows = relaySummaryRows();
      const nextTestSections = relayTestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.checklist || []) !== JSON.stringify(nextChecklist)) {
        template.checklist = nextChecklist;
        changed = true;
      }
      if (JSON.stringify(template.summaryRows || []) !== JSON.stringify(nextSummaryRows)) {
        template.summaryRows = nextSummaryRows;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-118") {
      const nextFields = (template.fieldDefinitions || []).filter(field => field.section !== "Equipment Details");
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-114") {
      const nextFields = (template.fieldDefinitions || []).filter(field => field.section !== "Equipment Details");
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      for (const section of template.testSections || []) {
        if (section.id === "ctInsulation") {
          section.defaultValues = section.defaultValues || {};
          for (const row of section.rows || []) {
            const label = typeof row === "string" ? row : row?.label || "";
            if (label) section.defaultValues[label] = { ...(section.defaultValues[label] || {}), "Injected Voltage": "500 V" };
          }
          changed = true;
        }
      }
    }
    if (template.documentNumber === "PI-TRF-115") {
      const nextFields = pi115FieldDefinitions();
      const nextTestSections = pi115TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-202") {
      const nextFields = pi202FieldDefinitions();
      const nextTestSections = pi202TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if ((template.checklist || []).length) {
        template.checklist = [];
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-204") {
      const nextFields = pi204FieldDefinitions();
      const nextTestSections = pi204TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-205") {
      const nextFields = pi205FieldDefinitions();
      const nextTestSections = pi205TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-206") {
      const nextFields = pi206FieldDefinitions();
      const nextTestSections = pi206TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        template.checklist = ["Coating system details recorded.", "Dry film thickness values recorded.", "MEK rub method completed.", "Comments and sign-off completed."];
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-207") {
      const nextTestSections = pi207TestSections();
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        template.checklist = ["Weather conditions recorded.", "Ambient and surface conditions recorded at start and end.", "OK to paint assessment completed.", "Supervisor and client sign-off completed."];
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-208") {
      const nextFields = pi208FieldDefinitions();
      const nextTestSections = pi208TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if ((template.checklist || []).length) {
        template.checklist = [];
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-323") {
      const nextFields = pi323FieldDefinitions();
      const nextTestSections = pi323TestSections();
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if ((template.checklist || []).length) {
        template.checklist = [];
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
    if (template.documentNumber === "PI-TRF-117") {
      const nextFields = pi117FieldDefinitions();
      const nextTestSections = pi117TestSections();
      const nextChecklist = (template.checklist || []).filter(item => !/tester,\s*witness,\s*and\s*client representative sign-off completed/i.test(item || ""));
      if (JSON.stringify(template.fieldDefinitions || []) !== JSON.stringify(nextFields)) {
        template.fieldDefinitions = nextFields;
        changed = true;
      }
      if (JSON.stringify(template.checklist || []) !== JSON.stringify(nextChecklist)) {
        template.checklist = nextChecklist;
        changed = true;
      }
      if (JSON.stringify(template.testSections || []) !== JSON.stringify(nextTestSections)) {
        template.testSections = nextTestSections;
        changed = true;
      }
    }
  }
  const existingTemplateIds = new Set((db.templates || []).map(template => template.id));
  for (const template of defaultTemplates) {
    if (mergedIntoPi208DocumentNumbers.has(template.documentNumber)) continue;
    if (!existingTemplateIds.has(template.id)) {
      db.templates.push(template);
      changed = true;
    }
  }
  const templatesBeforeMergedCleanup = (db.templates || []).length;
  db.templates = (db.templates || []).filter(template => !mergedIntoPi208DocumentNumbers.has(template.documentNumber));
  if (db.templates.length !== templatesBeforeMergedCleanup) changed = true;
  const recordsBeforeMergedCleanup = (db.records || []).length;
  db.records = (db.records || []).filter(record => !mergedIntoPi208DocumentNumbers.has(record.documentNumber));
  if (db.records.length !== recordsBeforeMergedCleanup) changed = true;
  for (const record of db.records || []) {
    const normalizedStatus = normalizeItrStatus(record.status);
    if (record.status !== normalizedStatus) {
      record.status = normalizedStatus;
      changed = true;
    }
    if (legacyCategoryNames[record.category]) {
      record.category = legacyCategoryNames[record.category];
      changed = true;
    }
    if (!categories.includes(record.category)) {
      const template = (db.templates || []).find(item => item.id === record.templateId);
      record.category = categories.includes(template?.category) ? template.category : "MCC";
      changed = true;
    }
    if (!record.signOff) {
      record.signOff = defaultSignOff(record);
      changed = true;
    }
    const defaults = defaultSignOff(record);
    for (const [key, value] of Object.entries(defaults)) {
      if (!record.signOff[key]) {
        record.signOff[key] = value;
        changed = true;
      }
      if (record.signOff[key].role !== signOffRoles[key]) {
        record.signOff[key].role = signOffRoles[key];
        changed = true;
      }
    }
    if (record.signOff.checkedBy) {
      delete record.signOff.checkedBy;
      changed = true;
    }
    const template = (db.templates || []).find(item => item.id === record.templateId) || {};
    const instrumentFields = instrumentFieldDefinitions(template);
    if (instrumentFields.length && Array.isArray(record.customFields?.instrumentData)) {
      const compactRows = record.customFields.instrumentData.filter((row, index) => {
        if (index === 0) return true;
        return Object.values(row || {}).some(value => !blank(value));
      });
      if (compactRows.length !== record.customFields.instrumentData.length) {
        record.customFields.instrumentData = compactRows.length ? compactRows : [Object.fromEntries(instrumentFields.map(field => [field.key, ""]))];
        changed = true;
      }
    }
    if (record.documentNumber === "PI-TRF-105" && record.customFields) {
      if (record.customFields.referenceDrawing) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      if (Array.isArray(record.customFields.instrumentData)) {
        for (const row of record.customFields.instrumentData) {
          if (row.microOhmmeter && !row.instrumentUsed) {
            row.instrumentUsed = row.microOhmmeter;
            changed = true;
          }
          if (row.calibrationExpiryDate && !row.calibrationDate) {
            row.calibrationDate = row.calibrationExpiryDate;
            changed = true;
          }
          for (const key of ["microOhmmeter", "calibrationCertificate", "calibrationExpiryDate"]) {
            if (key in row) {
              delete row[key];
              changed = true;
            }
          }
        }
      }
    }
    if (record.documentNumber === "PI-TRF-112") {
      if (record.customFields && "referenceDrawing" in record.customFields) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      if ((record.results || []).length) {
        record.results = [];
        changed = true;
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-112" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-113") {
      if ((record.results || []).length) {
        record.results = [];
        changed = true;
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-113" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-118" && record.customFields && "referenceDrawing" in record.customFields) {
      delete record.customFields.referenceDrawing;
      changed = true;
    }
    if (record.documentNumber === "PI-TRF-114") {
      if (record.customFields?.referenceDrawing) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      for (const section of record.testSections || []) {
        if (section.id === "ctRatioPolarity") {
          const phaseLabels = ["Phase R", "Phase W", "Phase B", "Phase N"];
          (section.rows || []).forEach((row, index) => {
            if (typeof row.label === "object" || String(row.label || "") === "[object Object]") {
              row.label = phaseLabels[index] || `Phase ${index + 1}`;
              changed = true;
            }
          });
        }
        if (section.id === "ctInsulation") {
          for (const row of section.rows || []) {
            row.values = row.values || {};
            if (!row.values["Injected Voltage"]) {
              row.values["Injected Voltage"] = "500 V";
              changed = true;
            }
          }
        }
      }
    }
    if (record.documentNumber === "PI-TRF-115") {
      if (record.customFields) {
        for (const key of ["equipmentDescription", "switchboardNumber", "referenceDrawing"]) {
          if (key in record.customFields) {
            delete record.customFields[key];
            changed = true;
          }
        }
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-115" && item.category === record.category);
      if (template) {
        const oldTripSection = (record.testSections || []).find(section => section.id === "arcFlashTripTime");
        const filledExtraTripRows = (oldTripSection?.rows || []).slice(10).filter(row =>
          Object.entries(row.values || {}).some(([column, value]) => column !== "Result" && !blank(value))
        );
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        const nextTripSection = nextSections.find(section => section.id === "arcFlashTripTime");
        if (nextTripSection && filledExtraTripRows.length) {
          nextTripSection.rows.push(...filledExtraTripRows);
        }
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-202") {
      if ((record.results || []).length) {
        record.results = [];
        changed = true;
      }
      if (record.customFields && "referenceDrawing" in record.customFields) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-202" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-204") {
      if (record.customFields) {
        if (record.customFields.dftRequired && !record.customFields.dftRequiredPrimeStripe) {
          record.customFields.dftRequiredPrimeStripe = record.customFields.dftRequired;
          changed = true;
        }
        for (const key of ["referenceDrawing", "dftRequired"]) {
          if (key in record.customFields) {
            delete record.customFields[key];
            changed = true;
          }
        }
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-204" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-205") {
      const legacy = { ...(record.customFields || {}) };
      if (record.customFields && "referenceDrawing" in record.customFields) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-205" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        const setDetail = (sectionId, rowLabel, value) => {
          if (blank(value)) return;
          const section = nextSections.find(item => item.id === sectionId);
          const row = section?.rows?.find(item => item.label === rowLabel);
          if (row) {
            row.values = row.values || {};
            row.values.Details = value;
          }
        };
        setDetail("applicationMethodEquipment", "Application Method", legacy.applicationMethod);
        setDetail("applicationMethodEquipment", "Pump", legacy.pump);
        setDetail("applicationMethodEquipment", "Gun", legacy.gun);
        setDetail("applicationMethodEquipment", "Tip Size", legacy.tipSize);
        setDetail("airSupplyEquipment", "Compressor Model", legacy.compressorModel);
        setDetail("airSupplyEquipment", "Capacity", legacy.capacity);
        setDetail("airSupplyEquipment", "Air Pressure", legacy.airPressure);
        setDetail("airSupplyEquipment", "Water Trap / Dryer Fitted (Y/N)", legacy.waterTrapDryer);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
      if (record.customFields) {
        for (const key of ["applicationMethod", "pump", "gun", "tipSize", "compressorModel", "capacity", "airPressure", "waterTrapDryer"]) {
          if (key in record.customFields) {
            delete record.customFields[key];
            changed = true;
          }
        }
      }
    }
    if (record.documentNumber === "PI-TRF-206") {
      if (record.customFields) {
        for (const key of ["coatDescription", "product", "batchPartA", "batchPartB", "colour", "thinner", "applicationMethod"]) {
          if (key in record.customFields) {
            delete record.customFields[key];
            changed = true;
          }
        }
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-206" && item.category === record.category);
      if (template) {
        const oldSections = record.testSections || [];
        const nextSections = instantiateTestSections(template);
        const columnMap = {
          "1st Coat": "Prime / Stripe Coat",
          "2nd Coat": "2nd Coat",
          "3rd Coat": "3rd Coat",
          "4th Coat": "4th Coat",
          "Result": "Result",
          "Comments": "Comments"
        };
        const copySectionValues = (oldId, nextId) => {
          const oldSection = oldSections.find(section => section.id === oldId);
          const nextSection = nextSections.find(section => section.id === nextId);
          if (!oldSection || !nextSection) return;
          const enabled = new Set(nextSection.enabledOptionalColumns || []);
          for (const targetRow of nextSection.rows || []) {
            const sourceRow = (oldSection.rows || []).find(row => row.label === targetRow.label);
            if (!sourceRow?.values) continue;
            for (const [oldColumn, newColumn] of Object.entries(columnMap)) {
              const oldValue = sourceRow.values[oldColumn];
              if (oldValue === undefined || blank(oldValue)) continue;
              targetRow.values[newColumn] = oldValue;
              if ((nextSection.optionalColumns || []).includes(newColumn)) enabled.add(newColumn);
            }
          }
          nextSection.enabledOptionalColumns = [...enabled].filter(column => (nextSection.optionalColumns || []).includes(column));
        };
        copySectionValues("coatingSystemDetails", "coatingSystemDetails");
        copySectionValues("coatingDftSummary", "coatingDftSummary");
        const oldAssessment = oldSections.find(section => section.id === "coatingFinalAssessment");
        const oldMek = oldAssessment?.rows?.find(row => row.label === "MEK Rub Method");
        const nextDft = nextSections.find(section => section.id === "coatingDftSummary");
        const nextMek = nextDft?.rows?.find(row => row.label === "MEK Rub Method");
        if (oldMek?.values && nextMek) {
          nextMek.values.Result = oldMek.values.Result || oldMek.values["Pass / Fail / Repair"] || "N/A";
          nextMek.values.Comments = oldMek.values.Comments || "";
        }
        const enabledCoats = new Set([
          ...((nextSections.find(section => section.id === "coatingSystemDetails") || {}).enabledOptionalColumns || []),
          ...((nextSections.find(section => section.id === "coatingDftSummary") || {}).enabledOptionalColumns || [])
        ]);
        for (const section of nextSections.filter(item => ["coatingSystemDetails", "coatingDftSummary"].includes(item.id))) {
          section.enabledOptionalColumns = [...enabledCoats].filter(column => (section.optionalColumns || []).includes(column));
        }
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-207") {
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-207" && item.category === record.category);
      if (template) {
        const oldSections = record.testSections || [];
        const nextSections = instantiateTestSections(template);
        const nextWeather = nextSections.find(section => section.id === "weatherConditions");
        const nextAmbient = nextSections.find(section => section.id === "ambientSurfaceConditions");
        const oldWeather = oldSections.find(section => section.id === "weatherConditions")
          || oldSections.find(section => section.id === "weatherStart")
          || oldSections.find(section => section.id === "weatherEnd");
        const oldWeatherRow = oldWeather?.rows?.[0];
        if (nextWeather?.rows?.[0] && oldWeatherRow?.values) {
          for (const column of ["Clear / Sunny", "Overcast", "Fog", "Dew", "Rain", "Wind", "Comments"]) {
            if (!blank(oldWeatherRow.values[column])) nextWeather.rows[0].values[column] = oldWeatherRow.values[column];
          }
        }
        const oldAmbient = oldSections.find(section => section.id === "ambientSurfaceConditions");
        if (nextAmbient && oldAmbient?.rows?.length) {
          const copyAmbientRow = (targetIndex, sourceIndex) => {
            const target = nextAmbient.rows[targetIndex];
            const source = oldAmbient.rows[sourceIndex];
            if (!target || !source?.values) return;
            for (const column of ["Ambient Temp °C (TA)", "Humidity % (RH)", "Substrate Temp (Ts)", "Dew Point (TD)", "OK to Paint (Y/N)", "Comments"]) {
              if (!blank(source.values[column])) target.values[column] = source.values[column];
            }
          };
          copyAmbientRow(0, 0);
          copyAmbientRow(1, 1);
        }
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-208") {
      if (record.customFields && "referenceDrawing" in record.customFields) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      if ((record.results || []).length) {
        record.results = [];
        changed = true;
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-208" && item.category === record.category);
      if (template) {
        const oldSections = record.testSections || [];
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        const enabledCoats = new Set();
        for (const sectionId of ["paintDftReadings", "coatingSystemDetails", "coatingDftSummary"]) {
          const oldSection = oldSections.find(section => section.id === sectionId);
          const nextSection = nextSections.find(section => section.id === sectionId);
          for (const column of oldSection?.enabledOptionalColumns || []) {
            if ((nextSection?.optionalColumns || []).includes(column)) enabledCoats.add(column);
          }
          for (const row of oldSection?.rows || []) {
            for (const column of ["3rd Coat", "4th Coat"]) {
              if (!blank(row.values?.[column])) enabledCoats.add(column);
            }
          }
        }
        for (const section of nextSections.filter(item => ["paintDftReadings", "coatingSystemDetails", "coatingDftSummary"].includes(item.id))) {
          section.enabledOptionalColumns = [...enabledCoats].filter(column => (section.optionalColumns || []).includes(column));
          for (const row of section.rows || []) {
            row.values = row.values || {};
            for (const column of section.enabledOptionalColumns || []) {
              if (!(column in row.values)) row.values[column] = "";
            }
          }
        }
        for (const sectionId of ["weatherConditions", "ambientSurfaceConditions"]) {
          const oldSection = oldSections.find(section => section.id === sectionId);
          const nextSection = nextSections.find(section => section.id === sectionId);
          if (!oldSection || !nextSection) continue;
          const nextLabels = new Set((nextSection.rows || []).map(row => row.label));
          for (const oldRow of oldSection.rows || []) {
            if (nextLabels.has(oldRow.label)) continue;
            nextSection.rows = nextSection.rows || [];
            nextSection.rows.push(JSON.parse(JSON.stringify(oldRow)));
            nextLabels.add(oldRow.label);
          }
        }
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-323") {
      if (record.customFields && "referenceDrawing" in record.customFields) {
        delete record.customFields.referenceDrawing;
        changed = true;
      }
      if ((record.results || []).length) {
        record.results = [];
        changed = true;
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-323" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
    }
    if (record.documentNumber === "PI-TRF-117") {
      const nextResults = (record.results || []).filter(item => !/tester,\s*witness,\s*and\s*client representative sign-off completed/i.test(item.item || ""));
      if (JSON.stringify(record.results || []) !== JSON.stringify(nextResults)) {
        record.results = nextResults;
        changed = true;
      }
      if (record.customFields) {
        for (const key of ["equipmentDescription", "switchboardNumber", "referenceDrawing"]) {
          if (key in record.customFields) {
            delete record.customFields[key];
            changed = true;
          }
        }
      }
      const template = (db.templates || []).find(item => item.documentNumber === "PI-TRF-117" && item.category === record.category);
      if (template) {
        const nextSections = mergeTemplateSectionsIntoRecord(record, template);
        if (JSON.stringify(record.testSections || []) !== JSON.stringify(nextSections)) {
          record.testSections = nextSections;
          changed = true;
        }
      }
      for (const section of record.testSections || []) {
        if (section.id === "hiPot") {
          for (const row of section.rows || []) {
            row.values = row.values || {};
            if (!row.values.Duration) {
              row.values.Duration = "1 MIN";
              changed = true;
            }
          }
        }
      }
    }
    const normalizedRecordSections = normalizeCtMilliampColumns(record.testSections || []);
    if (normalizedRecordSections.changed) {
      record.testSections = applyCalculatedTestValues(normalizedRecordSections.sections);
      changed = true;
    }
    if (stampPi208DateTime(record)) {
      changed = true;
    }
    for (const result of record.results || []) {
      if (typeof result.checked !== "boolean") {
        result.checked = false;
        changed = true;
      }
    }
  }
  for (const item of db.ncrItems || []) {
    const normalized = normalizeNcrItem(db, item, item, null);
    Object.assign(item, normalized);
  }
  if (changed) writeDb(db);
  return db;
}

function writeDb(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": Buffer.isBuffer(payload) ? "application/pdf" : "application/json",
    ...headers
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 30_000_000) {
        req.destroy();
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function currentUser(req, db) {
  const header = req.headers.authorization || "";
  const url = new URL(req.url, `http://${req.headers.host}`);
  const token = header.replace(/^Bearer\s+/i, "") || url.searchParams.get("token") || "";
  const session = sessions.get(token);
  if (!session) return null;
  const user = db.users.find(user => user.id === session.userId) || null;
  if (user && (user.status === "Inactive" || user.active === false)) return null;
  return user;
}

function has(user, permission) {
  return Boolean(user && roles[user.role] && roles[user.role].includes(permission));
}

function hasPage(user, page) {
  return has(user, `page:${page}`);
}

function normalizeItrStatus(status) {
  const value = String(status || "").trim();
  return legacyRecordStatuses[value] || (itrStatuses.includes(value) ? value : "Draft");
}

function canSetRecordStatus(user, currentStatus, nextStatus) {
  if (!user) return false;
  if (user.role === "Admin") return true;
  if (user.role === "Tester") {
    return ["Draft", "Ongoing", "Done"].includes(nextStatus);
  }
  if (user.role === "Supervisor") {
    if (nextStatus === "Supervisor Approved") return currentStatus === "Done";
    return ["Draft", "Ongoing", "Done"].includes(nextStatus);
  }
  if (user.role === "Project Controller") {
    return ["Project Controller Approved", "Rejected / Revision Required"].includes(nextStatus) && currentStatus === "Supervisor Approved";
  }
  if (user.role === "Client") {
    return ["Client Signed", "Rejected / Revision Required"].includes(nextStatus) && ["Client Review", "Project Controller Approved"].includes(currentStatus);
  }
  if (user.role === "Doc Control") return false;
  return false;
}

function audit(db, user, action, entityType, entityId, details) {
  db.audit.unshift({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    userId: user?.id || "",
    userName: user?.name || "System",
    action,
    entityType,
    entityId,
    details
  });
}

function userFromBody(body, existing = {}) {
  const name = String(body.name || body.fullName || existing.name || "").trim();
  const email = String(body.email || existing.email || "").trim().toLowerCase();
  const role = String(body.role || existing.role || "Client").trim();
  const status = String(body.status || existing.status || "Active").trim();
  if (!name) throw new Error("Full name is required");
  if (!email) throw new Error("Email / username is required");
  if (!roleNames.includes(role)) throw new Error("Select a valid user role");
  if (!["Active", "Inactive"].includes(status)) throw new Error("Select a valid user status");
  const requestedJobNumbers = normalizeJobNumbers(
    body.assignedJobNumbers !== undefined
      ? body.assignedJobNumbers
      : body.jobNumbers !== undefined
        ? body.jobNumbers
        : body.jobNumber || existing.jobNumbers || existing.jobNumber
  );
  const jobNumbers = roleUsesJobRestriction(role) ? requestedJobNumbers : [];
  if (roleRequiresJobNumbers(role) && !jobNumbers.length) {
    throw new Error(`Assigned Job Numbers are required for ${role} users`);
  }
  return {
    ...existing,
    name,
    email,
    role,
    company: String(body.company || existing.company || "").trim(),
    position: String(body.position || existing.position || "").trim(),
    department: String(body.department || existing.department || "").trim(),
    jobNumber: jobNumbers.join(", "),
    jobNumbers,
    status,
    active: status === "Active",
    updatedAt: new Date().toISOString()
  };
}

function enrichedUsers(db) {
  return (db.users || []).map(user => {
    const registered = (db.signatories || []).some(item => item.userId === user.id && item.active !== false && item.signatureImage);
    return { ...safeUser(user), signatureRegistered: registered };
  });
}

function enrichedClientUsers(db, requester) {
  return (db.users || [])
    .filter(user => user.role === "Client" && user.status !== "Inactive" && user.active !== false)
    .filter(user => {
      const jobs = assignedJobNumbers(user);
      if (!jobs.length) return false;
      return jobs.some(jobNo => userCanAccessJob(requester, jobNo));
    })
    .map(user => {
      const signatory = signatoryForUser(db, user);
      return {
        ...safeUser(user),
        signatureRegistered: Boolean(signatory?.signatureImage),
        signatoryId: signatory?.id || ""
      };
    });
}

function upsertUserSignature(db, targetUser, body, actor) {
  const signatureImage = String(body.signatureImage || "").trim();
  if (!signatureImage) return null;
  if (!/^data:image\/(png|jpeg|jpg);base64,/i.test(signatureImage)) {
    throw new Error("Signature image must be a PNG or JPG data image");
  }
  let signatory = (db.signatories || []).find(item => item.userId === targetUser.id);
  if (!signatory) {
    signatory = {
      id: crypto.randomUUID(),
      signatureRegisteredDate: new Date().toISOString()
    };
    db.signatories.unshift(signatory);
  }
  Object.assign(signatory, {
    fullName: targetUser.name,
    role: targetUser.position || targetUser.role,
    company: targetUser.company || "Plummers Industries",
    email: targetUser.email,
    signatureImage,
    active: targetUser.status !== "Inactive",
    userId: targetUser.id,
    updatedAt: new Date().toISOString(),
    approvedBy: actor.id,
    approvedAt: new Date().toISOString()
  });
  audit(db, actor, "Linked signature to user", "signatory", signatory.id, `${targetUser.name} (${targetUser.email})`);
  return signatory;
}

function enrichRecord(db, record) {
  const project = db.projects.find(item => item.id === record.projectId);
  const template = db.templates.find(item => item.id === record.templateId);
  const creator = db.users.find(item => item.id === record.createdBy);
  return { ...record, project, template, createdByName: creator?.name || "Unknown" };
}

function clientCanMonitorRecord(db, user, record) {
  if (!record || user?.role !== "Client") return false;
  if (["Client Signed", "Final PDF Generated"].includes(record.status)) return false;
  return userCanAccessJob(user, plummersJobNo(enrichRecord(db, record)));
}

function clientRecordMonitorSummary(db, record) {
  const enriched = enrichRecord(db, record);
  return {
    id: record.id,
    documentNumber: record.documentNumber,
    title: record.title,
    category: record.category,
    status: record.status,
    projectId: record.projectId,
    project: enriched.project ? {
      id: enriched.project.id,
      projectNumber: enriched.project.projectNumber,
      plummersJobNo: enriched.project.plummersJobNo,
      clientName: enriched.project.clientName,
      category: enriched.project.category
    } : null,
    customFields: {
      plummersJobNo: record.customFields?.plummersJobNo || record.plummersJobNo || enriched.project?.plummersJobNo || enriched.project?.projectNumber || ""
    },
    plummersJobNo: record.plummersJobNo || record.customFields?.plummersJobNo || enriched.project?.plummersJobNo || enriched.project?.projectNumber || "",
    createdByName: enriched.createdByName,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    clientStatusSummary: true
  };
}

function isJobScopedUser(user) {
  if (!user) return false;
  if (roleRequiresJobNumbers(user.role)) return true;
  return roleUsesJobRestriction(user.role) && assignedJobNumbers(user).length > 0;
}

function assignedJobNumbers(user) {
  return normalizeJobNumbers(user?.jobNumbers?.length ? user.jobNumbers : user?.jobNumber);
}

function accessDenied(res) {
  return send(res, 403, { error: "Access Denied — This job is not assigned to your account." });
}

function pageDenied(res) {
  return send(res, 403, { error: "Access Denied — You do not have permission to view this page." });
}

function userCanAccessJob(user, jobNo) {
  if (!isJobScopedUser(user)) return true;
  return Boolean(jobNo && assignedJobNumbers(user).includes(String(jobNo).trim()));
}

function userCanAccessProject(user, project) {
  if (!project) return false;
  return userCanAccessJob(user, String(project.plummersJobNo || project.projectNumber || "").trim());
}

function userCanAccessRecord(db, user, record) {
  if (!record) return false;
  if (user?.role === "Client" && !["Project Controller Approved", "Client Review", "Client Signed", "Final PDF Generated"].includes(record.status)) return false;
  return userCanAccessJob(user, plummersJobNo(enrichRecord(db, record)));
}

function userCanAccessPackage(user, pkg) {
  if (!pkg) return false;
  return userCanAccessJob(user, pkg.plummersJobNo);
}

function ncrProject(db, item = {}) {
  return (db.projects || []).find(project => String(project.plummersJobNo || project.projectNumber || "").trim() === String(item.plummersJobNo || "").trim()) || null;
}

function userCanAccessNcrItem(user, item) {
  if (!item) return false;
  if (!userCanAccessJob(user, item.plummersJobNo)) return false;
  if (user?.role === "Client") return item.visibleToClient === true;
  return true;
}

function canEditNcrInternal(user) {
  return ["Admin", "Project Controller", "Supervisor"].includes(user?.role);
}

function userRaisedNcrItem(user, item) {
  if (!item?.id) return true;
  if (item.raisedByUserId) return item.raisedByUserId === user?.id;
  return item.raisedBy === user?.name || item.raisedBy === user?.email;
}

function isQualityClosedStatus(status) {
  return ["Closed", "Client Accepted"].includes(status);
}

function normalizeNcrAttachments(value) {
  if (Array.isArray(value)) {
    return value.map(file => ({
      fileName: String(file.fileName || file.name || "").trim(),
      description: String(file.description || "").trim(),
      uploadedBy: String(file.uploadedBy || "").trim(),
      uploadDate: String(file.uploadDate || "").trim(),
      mimeType: String(file.mimeType || file.type || "").trim(),
      size: Number(file.size || 0) || 0,
      dataUrl: String(file.dataUrl || "").startsWith("data:") ? String(file.dataUrl) : ""
    })).filter(file => file.fileName || file.description);
  }
  return String(value || "")
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => ({ fileName: line, description: "", uploadedBy: "", uploadDate: "" }));
}

function ncrItemNumber(db, type = "Punch List") {
  const prefix = type === "NCR" ? "NCR" : "PL";
  const next = (db.ncrItems || []).filter(item => (item.type || "Punch List") === type).length + 1;
  return `${prefix}-${String(next).padStart(4, "0")}`;
}

function normalizeQualityStatus(type, value, existingStatus = "") {
  const allowed = type === "NCR" ? ncrStatuses : punchStatuses;
  if (allowed.includes(value)) return value;
  if (allowed.includes(existingStatus)) return existingStatus;
  const legacy = value || existingStatus || "";
  if (type === "NCR") {
    if (legacy.includes("Client Accepted")) return "Client Accepted";
    if (legacy.includes("Rejected")) return "Rejected / Not Accepted";
    if (legacy.includes("QA Accepted")) return "QA Accepted";
    if (legacy.includes("QA Review")) return "Ready for QA Review";
    if (legacy.includes("Client")) return "Ready for Client Review";
    if (legacy.includes("Progress") || legacy.includes("Action")) return "In Progress";
    if (legacy.includes("Accepted")) return "Accepted as NCR";
    if (legacy.includes("Review")) return "Under Review";
    return "Raised";
  }
  if (legacy.includes("Closed") || legacy.includes("Client Accepted")) return "Closed";
  if (legacy.includes("Rejected")) return "Rejected / Rework Required";
  if (legacy.includes("Review") || legacy.includes("QA")) return "Ready for Review";
  if (legacy.includes("Progress") || legacy.includes("Action")) return "In Progress";
  return "Open";
}

function normalizeNcrItem(db, body = {}, existing = {}, user = null) {
  const project = (db.projects || []).find(item => item.id === body.projectId)
    || (db.projects || []).find(item => String(item.plummersJobNo || item.projectNumber || "").trim() === String(body.plummersJobNo || existing.plummersJobNo || "").trim())
    || ncrProject(db, existing)
    || {};
  const plummersJobNo = String(body.plummersJobNo || existing.plummersJobNo || project.plummersJobNo || project.projectNumber || "").trim();
  const clientUser = user?.role === "Client";
  const internalEdit = user ? canEditNcrInternal(user) : true;
  const now = new Date().toISOString();
  const type = ncrTypes.includes(body.type) ? body.type : ncrTypes.includes(existing.type) ? existing.type : "Punch List";
  const priority = ncrPriorities.includes(body.priority) ? body.priority : ncrPriorities.includes(existing.priority) ? existing.priority : "Medium";
  const status = normalizeQualityStatus(type, body.status, existing.status);
  const relatedRecord = (db.records || []).find(record => record.id === body.relatedRecordId) || (db.records || []).find(record => record.id === existing.relatedRecordId) || null;
  return {
    ...existing,
    id: existing.id || crypto.randomUUID(),
    itemNo: existing.itemNo || ncrItemNumber(db, type),
    type,
    plummersJobNo,
    projectId: project.id || existing.projectId || "",
    projectName: project.projectName || project.projectNumber || existing.projectName || "",
    clientName: project.clientName || existing.clientName || "",
    orderRefNo: project.orderRefNo || project.purchaseOrder || existing.orderRefNo || "",
    plummersDocNo: project.plummersDocNo || existing.plummersDocNo || "",
    customerDocNo: project.customerDocNo || existing.customerDocNo || "",
    equipment: String(body.equipment || body.equipmentDescription || existing.equipment || project.equipmentDescription || project.equipmentName || "").trim(),
    switchboardNumber: String(body.switchboardNumber || existing.switchboardNumber || project.switchboardNumber || "").trim(),
    relatedItrDocumentNo: String(body.relatedItrDocumentNo || relatedRecord?.documentNumber || existing.relatedItrDocumentNo || "").trim(),
    relatedRecordId: String(body.relatedRecordId || existing.relatedRecordId || "").trim(),
    issueTitle: String(body.issueTitle || existing.issueTitle || "").trim(),
    issueDescription: String(body.issueDescription || existing.issueDescription || "").trim(),
    requirementNotMet: type === "NCR" ? String(body.requirementNotMet || existing.requirementNotMet || "").trim() : existing.requirementNotMet || "",
    category: type === "Punch List" ? (punchCategories.includes(body.category) ? body.category : punchCategories.includes(existing.category) ? existing.category : "Other") : "",
    locationArea: String(body.locationArea || body.location || existing.locationArea || "").trim(),
    priority,
    raisedBy: existing.raisedBy || body.raisedBy || user?.name || "",
    raisedByUserId: existing.raisedByUserId || user?.id || "",
    dateRaised: existing.dateRaised || now.slice(0, 10),
    attachments: normalizeNcrAttachments(body.attachments !== undefined ? body.attachments : existing.attachments),
    clientComments: String(body.clientComments || existing.clientComments || "").trim(),
    visibleToClient: clientUser ? true : body.visibleToClient !== undefined ? Boolean(body.visibleToClient) : existing.visibleToClient === true,
    status,
    plummersReviewDecision: internalEdit ? String(body.plummersReviewDecision || existing.plummersReviewDecision || "").trim() : existing.plummersReviewDecision || "",
    internalNcrNo: internalEdit ? String(body.internalNcrNo || existing.internalNcrNo || "").trim() : existing.internalNcrNo || "",
    rootCause: internalEdit ? String(body.rootCause || existing.rootCause || "").trim() : existing.rootCause || "",
    correctiveAction: internalEdit ? String(body.correctiveAction || existing.correctiveAction || "").trim() : existing.correctiveAction || "",
    preventiveAction: internalEdit ? String(body.preventiveAction || existing.preventiveAction || "").trim() : existing.preventiveAction || "",
    responsiblePerson: internalEdit ? String(body.responsiblePerson || existing.responsiblePerson || "").trim() : existing.responsiblePerson || "",
    assignedTo: type === "Punch List" && internalEdit ? String(body.assignedTo || body.responsiblePerson || existing.assignedTo || existing.responsiblePerson || "").trim() : existing.assignedTo || "",
    targetCloseOutDate: internalEdit ? String(body.targetCloseOutDate || existing.targetCloseOutDate || "").trim() : existing.targetCloseOutDate || "",
    dueDate: type === "Punch List" && internalEdit ? String(body.dueDate || body.targetCloseOutDate || existing.dueDate || existing.targetCloseOutDate || "").trim() : existing.dueDate || "",
    actualCloseOutDate: internalEdit ? String(body.actualCloseOutDate || existing.actualCloseOutDate || "").trim() : existing.actualCloseOutDate || "",
    closedDate: type === "Punch List" && internalEdit ? String(body.closedDate || body.actualCloseOutDate || existing.closedDate || existing.actualCloseOutDate || "").trim() : existing.closedDate || "",
    closedBy: type === "Punch List" && internalEdit ? String(body.closedBy || existing.closedBy || "").trim() : existing.closedBy || "",
    actionTaken: type === "Punch List" && internalEdit ? String(body.actionTaken || body.correctiveAction || existing.actionTaken || existing.correctiveAction || "").trim() : existing.actionTaken || "",
    closeOutEvidence: internalEdit ? normalizeNcrAttachments(body.closeOutEvidence !== undefined ? body.closeOutEvidence : existing.closeOutEvidence) : existing.closeOutEvidence || [],
    qaReviewComments: internalEdit ? String(body.qaReviewComments || existing.qaReviewComments || "").trim() : existing.qaReviewComments || "",
    qaAcceptance: internalEdit ? String(body.qaAcceptance || existing.qaAcceptance || "").trim() : existing.qaAcceptance || "",
    clientCloseOutComments: String(body.clientCloseOutComments || existing.clientCloseOutComments || "").trim(),
    updatedAt: now,
    createdAt: existing.createdAt || now
  };
}

function ncrPdfHeader(item = {}) {
  const isPunch = item.type === "Punch List";
  return {
    project: {
      projectName: item.projectName || "",
      clientName: item.clientName || "",
      orderRefNo: item.orderRefNo || "",
      plummersJobNo: item.plummersJobNo || "",
      plummersDocNo: item.plummersDocNo || "",
      customerDocNo: item.customerDocNo || "",
      equipmentDescription: item.equipment || "",
      switchboardNumber: item.switchboardNumber || ""
    },
    customFields: {
      projectName: item.projectName || "",
      customer: item.clientName || "",
      orderRefNo: item.orderRefNo || "",
      plummersJobNo: item.plummersJobNo || "",
      plummersDocNo: item.plummersDocNo || "",
      customerDocNo: item.customerDocNo || "",
      equipmentDescription: item.equipment || "",
      switchboardNumber: item.switchboardNumber || ""
    },
    fields: { inspectionDate: new Date().toISOString().slice(0, 10) },
    title: isPunch ? "Punch List Register" : "NCR Register",
    documentNumber: item.plummersDocNo || `JOB-${item.plummersJobNo || (isPunch ? "PL" : "NCR")}`,
    revision: "0",
    documentTitle: "Quality Close-Out",
    itemTitleLabel: "Report Title:"
  };
}

function ncrVisibleExportItem(user, item) {
  if (user?.role !== "Client") return item;
  const { rootCause, correctiveAction, preventiveAction, internalNcrNo, plummersReviewDecision, qaReviewComments, ...safe } = item;
  return safe;
}

function validCategory(category) {
  return categories.includes(category);
}

function normalizeChecklist(value) {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean);
  return String(value || "")
    .split(/\r?\n/)
    .map(item => item.trim())
    .filter(Boolean);
}

function nextDocumentNumber(db, category) {
  const categoryCode = {
    MCC: "MCC",
    "SWR Fabrication": "SWR",
    "Electrical Equipment Installation": "ELEC",
    "Kiosk Substation": "KIOSK"
  }[category];
  const existing = (db.templates || []).filter(template => template.category === category).length + 1;
  return `ITR-${categoryCode}-${String(existing).padStart(3, "0")}`;
}

function templateFromBody(db, body, existing = {}) {
  if (!validCategory(body.category)) throw new Error("A valid template category is required");
  const name = String(body.name || existing.name || "").trim();
  if (!name) throw new Error("Template title is required");
  const checklist = normalizeChecklist(body.checklist || existing.checklist);
  if (!checklist.length) throw new Error("At least one checklist item is required");
  return {
    ...existing,
    name,
    documentNumber: String(body.documentNumber || existing.documentNumber || nextDocumentNumber(db, body.category)).trim(),
    revision: String(body.revision || existing.revision || "A").trim(),
    discipline: String(body.discipline || existing.discipline || (body.category === "SWR Fabrication" ? "Fabrication" : "Electrical")).trim(),
    category: body.category,
    status: String(body.status || existing.status || "Draft").trim(),
    type: String(body.type || existing.type || "ITR Template").trim(),
    purpose: String(body.purpose || existing.purpose || "").trim(),
    acceptanceCriteria: String(body.acceptanceCriteria || existing.acceptanceCriteria || "").trim(),
    verificationReference: String(body.verificationReference || existing.verificationReference || "").trim(),
    checklist,
    fieldDefinitions: existing.fieldDefinitions || [],
    summaryRows: existing.summaryRows || [],
    testSections: existing.testSections || [],
    signatureRoles: existing.signatureRoles || ["Tested By", "Approved By", "Project Controller", "Client"],
    revisionHistory: existing.revisionHistory || [{ revision: String(body.revision || "A"), date: "2026-05-27", description: "Created in portal" }]
  };
}

function projectHeaderDefaults(project, template) {
  return {
    projectName: project.projectName || project.projectNumber || "",
    customer: project.clientName || "",
    orderRefNo: project.orderRefNo || project.purchaseOrder || "",
    plummersJobNo: project.plummersJobNo || "",
    plummersDocNo: project.plummersDocNo || template.documentNumber || "",
    customerDocNo: project.customerDocNo || "",
    equipmentDescription: project.equipmentDescription || project.equipmentName || "",
    switchboardNumber: project.switchboardNumber || ""
  };
}

function instrumentFieldDefinitions(template = {}) {
  return (template.fieldDefinitions || []).filter(field => field.section === "Instrument Data");
}

function recordInstrumentRows(record = {}, fields = [], minimumRows = 1) {
  const savedRows = Array.isArray(record.customFields?.instrumentData) ? record.customFields.instrumentData : [];
  const legacyRow = Object.fromEntries(fields.map(field => [field.key, record.customFields?.[field.key] || ""]));
  const hasLegacyValues = Object.values(legacyRow).some(Boolean);
  const rows = savedRows.length ? savedRows.map(row => ({ ...row })) : hasLegacyValues ? [legacyRow] : [];
  while (rows.length < minimumRows) {
    rows.push(Object.fromEntries(fields.map(field => [field.key, ""])));
  }
  return rows;
}

function calculatePercentError(expected, actual) {
  const expectedValue = Number(String(expected || "").replace(/,/g, ""));
  const actualValue = Number(String(actual || "").replace(/,/g, ""));
  if (!Number.isFinite(expectedValue) || !Number.isFinite(actualValue) || expectedValue === 0) return "";
  return (((actualValue - expectedValue) / expectedValue) * 100).toFixed(2);
}

function calculateReadingAverage(values = {}, columns = []) {
  const readingValues = (columns || [])
    .filter(column => /^Reading \d+$/i.test(column))
    .map(column => String(values[column] ?? "").trim())
    .filter(value => value && !/^n\/?a$/i.test(value))
    .map(value => Number(value.replace(/,/g, "")))
    .filter(value => Number.isFinite(value));
  if (!readingValues.length) return "";
  const average = readingValues.reduce((sum, value) => sum + value, 0) / readingValues.length;
  return Number.isInteger(average) ? String(average) : average.toFixed(2);
}

function allReadingValuesNa(values = {}) {
  return ["Reading 1", "Reading 2", "Reading 3", "Reading 4"]
    .map(column => String(values[column] || "").trim())
    .every(value => /^n\/?a$/i.test(value));
}

function expectedReadingColumn(columns = []) {
  return (columns || []).find(column => /^Expected Reading/i.test(column));
}

function actualReadingColumn(columns = []) {
  return (columns || []).find(column => /^Actual Reading/i.test(column));
}

function summaryResultForRow(record = {}, row = {}) {
  const results = record.results || [];
  const activity = String(row.activity || "").toLowerCase();
  const keywordGroups = [
    [/visual|enclosure/, [/visual|component|damage|present/i]],
    [/insulation/, [/insulation|test voltage|pole|ground/i]],
    [/contact resistance/, [/contact resistance|main contact|micro.?ohm/i]],
    [/operational|manual.*electrical/, [/racking|remote control|control power|manual and electrical/i]],
    [/mechanical operation/, [/mechanical operation|manually operate|charging|mechanism operation/i]],
    [/auxiliary/, [/auxiliary/i]],
    [/safety|interlock/, [/interlock/i]]
  ];
  const group = keywordGroups.find(([pattern]) => pattern.test(activity));
  const matched = group
    ? results.filter(result => group[1].some(pattern => pattern.test(result.item || "")))
    : results.filter(result => String(result.item || "").toLowerCase().includes(activity.split(" ")[0] || ""));
  const sourceRows = matched.length ? matched : results;
  if (!sourceRows.length) return "N/A";
  if (sourceRows.some(result => result.result === "Fail")) return "Fail";
  if (sourceRows.some(result => result.result === "Pass")) return "Pass";
  return "N/A";
}

function normalizeCtMilliampColumns(testSections = []) {
  let changed = false;
  const sections = (testSections || []).map(section => {
    if (!((section.columns || []).includes("% Error"))) return section;
    const columns = (section.columns || []).map(column => {
      if (column === "Expected Reading") {
        changed = true;
        return "Expected Reading (mA)";
      }
      if (column === "Actual Reading") {
        changed = true;
        return "Actual Reading (mA)";
      }
      return column;
    });
    const rows = (section.rows || []).map(row => {
      const values = { ...(row.values || {}) };
      if (values["Expected Reading"] !== undefined && values["Expected Reading (mA)"] === undefined) {
        values["Expected Reading (mA)"] = values["Expected Reading"];
        delete values["Expected Reading"];
        changed = true;
      }
      if (values["Actual Reading"] !== undefined && values["Actual Reading (mA)"] === undefined) {
        values["Actual Reading (mA)"] = values["Actual Reading"];
        delete values["Actual Reading"];
        changed = true;
      }
      return { ...row, values };
    });
    return { ...section, columns, rows };
  });
  return { sections, changed };
}

function applyCalculatedTestValues(testSections = []) {
  return (testSections || []).map(section => ({
    ...section,
    rows: (section.rows || []).map(row => {
      const values = { ...(row.values || {}) };
      const expectedColumn = expectedReadingColumn(section.columns);
      const actualColumn = actualReadingColumn(section.columns);
      if (expectedColumn && actualColumn && (section.columns || []).includes("% Error")) {
        values["% Error"] = calculatePercentError(values[expectedColumn], values[actualColumn]);
      }
      if (section.id === "surfacePreparationReadings" && (section.columns || []).includes("Average")) {
        values.Average = calculateReadingAverage(values, section.columns);
      }
      return { ...row, values };
    })
  }));
}

function ductorReadingColumn(template = {}, section = {}, column = "") {
  if (template.documentNumber !== "PI-TRF-105") return false;
  if (column === "Result" || commentLikeColumn(column)) return false;
  if (!/phase top bar|neutral incomer|neutral top bar|phase incomer|earth/i.test(section.title || "")) return false;
  return /joint|tier|^\d{2}[fr]$|^\d[fr]$|^00f$/i.test(column);
}

function blank(value) {
  return String(value ?? "").trim() === "";
}

function commentLikeColumn(column = "") {
  return /comment|remark|note/i.test(column);
}

function optionalDoneField(field = {}) {
  return /comment|remark|note|punch|witness|signature/i.test(`${field.key || ""} ${field.label || ""}`);
}

function visibleDoneField(field = {}, template = {}) {
  const showProjectEquipmentDescription = template.documentNumber === "PI-TRF-102" && field.key === "equipmentDescription";
  if (field.section === "Header Information" || field.section === "Instrument Data") return false;
  if (projectHeaderFieldKeys.has(field.key) && !showProjectEquipmentDescription) return false;
  return !optionalDoneField(field);
}

function doneValidationMessage(errors) {
  const shown = errors.slice(0, 10).join("; ");
  const more = errors.length > 10 ? `; and ${errors.length - 10} more item(s)` : "";
  return `Cannot mark this ITR as Done yet. ${shown}${more}`;
}

function validateDoneRecord(db, record) {
  const errors = [];
  const template = db.templates.find(item => item.id === record.templateId) || {};

  (record.results || []).forEach((item, index) => {
    const label = item.item || `Checklist item ${index + 1}`;
    if (!item.checked) errors.push(`${label} must be ticked as Checked`);
    if (blank(item.result)) errors.push(`${label} needs a Pass / Fail / N/A result`);
    if (item.result === "Fail" && blank(item.comment)) errors.push(`${label} is Fail, so a comment is required`);
  });

  for (const field of template.fieldDefinitions || []) {
    if (!visibleDoneField(field, template)) continue;
    if (blank(record.customFields?.[field.key])) errors.push(`${field.label || field.key} is required`);
  }

  const instrumentFields = instrumentFieldDefinitions(template);
  if (instrumentFields.length) {
    const instrumentRows = recordInstrumentRows(record, instrumentFields);
    instrumentRows.forEach((row, rowIndex) => {
      instrumentFields.forEach(field => {
        if (blank(row?.[field.key])) errors.push(`Instrument ${rowIndex + 1} ${field.label || field.key} is required`);
      });
    });
  }

  (record.testSections || []).forEach(section => {
    if (record.documentNumber === "PI-TRF-208" && section.id === "surfacePreparationMethod") {
      errors.push(...validateSurfacePreparationMethod(section));
      return;
    }
    const commentsColumn = (section.columns || []).find(commentLikeColumn);
    (section.rows || []).forEach(row => {
      if (row.group) return;
      if (skipOptionalTestRowForDone(record, section, row)) return;
      const rowLabel = row.label || "Row";
      let rowHasFail = false;
      (section.columns || []).slice(1).forEach(column => {
        if (skipRequiredTestCell(record, section, row, column)) return;
        if (commentLikeColumn(column) || column === "% Error") return;
        const value = row.values?.[column];
        if (blank(value)) errors.push(`${section.title} / ${rowLabel} / ${column} is required`);
        if (value === "Fail") rowHasFail = true;
      });
      if (rowHasFail && commentsColumn && blank(row.values?.[commentsColumn])) {
        errors.push(`${section.title} / ${rowLabel} is Fail, so comments are required`);
      }
    });
  });

  const testedBy = record.signOff?.testedBy || {};
  if (blank(testedBy.name)) errors.push("Tested By name is required");
  if (blank(testedBy.signedDate)) errors.push("Tested By date is required");
  if (blank(testedBy.signatureImageSnapshot)) errors.push("Tester signature is required");

  return errors;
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
  if (blank(values.Substrate)) errors.push("Surface Preparation Method / Substrate is required");
  if (values.Substrate === "Others" && blank(values["Other Substrate"])) errors.push("Surface Preparation Method / Other Substrate is required when Substrate is Others");
  if (blank(values["Oil & Grease Contamination"])) errors.push("Surface Preparation Method / Oil & Grease Contamination is required");
  return errors;
}

function perthDateTimeParts() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Perth",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`
  };
}

function stampPi208DateTime(record, options = {}) {
  return false;
}

function normalizePdfDateValue(value) {
  const text = String(value || "").trim();
  return text;
}

function normalizePdfTimeValue(value) {
  const text = String(value || "").trim();
  return text;
}

function preservePi208DateTimeValues(existingRecord, candidateRecord) {
  if (candidateRecord.documentNumber !== "PI-TRF-208") return;
  const sectionFields = {
    weatherConditions: { key: "Date", normalize: normalizePdfDateValue },
    ambientSurfaceConditions: { key: "Time", normalize: normalizePdfTimeValue }
  };
  for (const [sectionId, config] of Object.entries(sectionFields)) {
    const existingSection = (existingRecord.testSections || []).find(section => section.id === sectionId);
    const candidateSection = (candidateRecord.testSections || []).find(section => section.id === sectionId);
    if (!candidateSection) continue;
    for (const [rowIndex, row] of (candidateSection.rows || []).entries()) {
      row.values = row.values || {};
      const existingRow = (existingSection?.rows || []).find(item => item.label === row.label) || existingSection?.rows?.[rowIndex];
      const incoming = config.normalize(row.values[config.key]);
      const existing = config.normalize(existingRow?.values?.[config.key]);
      row.values[config.key] = blank(incoming) && !blank(existing) ? existing : incoming;
    }
  }
}

const signOffRoles = {
  testedBy: "Tested By",
  qaApprovedBy: "Approved By",
  projectController: "Project Controller",
  clientWitness: "Client"
};

function forcedSignOffKeyForRole(role) {
  return {
    Tester: "testedBy",
    Supervisor: "qaApprovedBy",
    "Project Controller": "projectController",
    Client: "clientWitness"
  }[role] || "";
}

const packageStatuses = [
  "Draft Package",
  "Client Review",
  "Client Comments Received",
  "Client Signed",
  "Final PDF Generated",
  "Rejected / Revision Required"
];

function defaultSignOff(record = {}) {
  return {
    testedBy: {
      role: "Tested By",
      signatoryId: "",
      name: record.fields?.testedBy || "",
      signatureImageSnapshot: "",
      signedDate: record.fields?.inspectionDate || "",
      appliedBy: "",
      appliedAt: ""
    },
    qaApprovedBy: {
      role: "Approved By",
      signatoryId: "",
      name: record.signatures?.qaApprovedBy || "",
      signatureImageSnapshot: "",
      signedDate: "",
      appliedBy: "",
      appliedAt: ""
    },
    projectController: {
      role: "Project Controller",
      signatoryId: "",
      name: record.signatures?.projectController || "",
      signatureImageSnapshot: "",
      signedDate: "",
      appliedBy: "",
      appliedAt: ""
    },
    clientWitness: {
      role: "Client",
      signatoryId: "",
      name: record.fields?.clientWitness || "",
      signatureImageSnapshot: "",
      signedDate: "",
      appliedBy: "",
      appliedAt: ""
    }
  };
}

function normalizeSignatory(body, existing = {}, user, isAdmin) {
  const fullName = String(body.fullName || existing.fullName || "").trim();
  if (!fullName) throw new Error("Full name is required");
  const signatureImage = String(body.signatureImage || existing.signatureImage || "").trim();
  if (signatureImage && !/^data:image\/(png|jpeg|jpg);base64,/i.test(signatureImage)) {
    throw new Error("Signature image must be a PNG or JPG data image");
  }
  return {
    ...existing,
    fullName,
    role: String(body.role || existing.role || "").trim(),
    company: String(body.company || existing.company || "Plummers Industries").trim(),
    email: String(body.email || existing.email || "").trim(),
    signatureImage,
    active: body.active === undefined ? existing.active !== false : Boolean(body.active),
    userId: isAdmin ? String(body.userId || existing.userId || user.id) : user.id,
    signatureRegisteredDate: existing.signatureRegisteredDate || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    approvedBy: isAdmin ? user.id : existing.approvedBy || "",
    approvedAt: isAdmin ? new Date().toISOString() : existing.approvedAt || ""
  };
}

function normalizeSignOff(db, bodySignOff, existingRecord, user) {
  const previous = existingRecord.signOff || defaultSignOff(existingRecord);
  const output = {};
  const forcedKey = forcedSignOffKeyForRole(user?.role);
  const ownSignatory = forcedKey ? signatoryForUser(db, user) : null;
  for (const key of Object.keys(signOffRoles)) {
    const incoming = bodySignOff?.[key] || {};
    const old = previous[key] || {};
    const signatoryId = String(key === forcedKey && ownSignatory ? ownSignatory.id : incoming.signatoryId || "").trim();
    const manualImage = String(incoming.manualSignatureImage || "").trim();
    const signatory = signatoryId ? db.signatories.find(item => item.id === signatoryId && item.active !== false) : null;
    const name = signatory ? signatory.fullName : String(incoming.name || "").trim();
    const nameChanged = old.name && old.name !== name;
    let signatureImageSnapshot = "";
    let appliedBy = "";
    let appliedAt = "";
    if (signatory?.signatureImage) {
      signatureImageSnapshot = signatory.signatureImage;
      appliedBy = user.id;
      appliedAt = new Date().toISOString();
    } else if (manualImage) {
      signatureImageSnapshot = manualImage;
      appliedBy = user.id;
      appliedAt = new Date().toISOString();
    } else if (!nameChanged && old.name === name) {
      signatureImageSnapshot = old.signatureImageSnapshot || "";
      appliedBy = old.appliedBy || "";
      appliedAt = old.appliedAt || "";
    }
    output[key] = {
      role: signOffRoles[key],
      signatoryId: signatory?.id || signatoryId,
      name,
      signatureImageSnapshot,
      signedDate: String(incoming.signedDate || old.signedDate || "").trim(),
      appliedBy,
      appliedAt
    };
  }
  return output;
}

function signatoryForUser(db, user) {
  const userName = String(user.name || "").trim().toLowerCase();
  const userEmail = String(user.email || "").trim().toLowerCase();
  return (db.signatories || []).find(item => item.active !== false && item.signatureImage && (
    item.userId === user.id ||
    (item.email && userEmail && item.email.toLowerCase() === userEmail) ||
    String(item.fullName || "").trim().toLowerCase() === userName
  )) || null;
}

function applySupervisorApproval(db, record, user, signatory) {
  const now = new Date().toISOString();
  record.signOff = record.signOff || defaultSignOff(record);
  record.signatures = record.signatures || {};
  record.signOff.qaApprovedBy = {
    role: "Approved By",
    signatoryId: signatory.id,
    name: signatory.fullName,
    signatureImageSnapshot: signatory.signatureImage,
    signedDate: now.slice(0, 10),
    appliedBy: user.id,
    appliedAt: now
  };
  record.signatures.qaApprovedBy = record.signOff.qaApprovedBy.name;
  record.status = "Supervisor Approved";
  record.updatedAt = now;
  audit(db, user, "Supervisor approved and signed off", "record", record.id, `${record.documentNumber} ${record.title}`);
  audit(db, user, "Applied signature snapshot", "record", record.id, `Approved By: ${record.signOff.qaApprovedBy.name}`);
}

function applyProjectControllerApproval(db, record, user, signatory) {
  const now = new Date().toISOString();
  record.signOff = record.signOff || defaultSignOff(record);
  record.signatures = record.signatures || {};
  record.signOff.projectController = {
    role: "Project Controller",
    signatoryId: signatory.id,
    name: signatory.fullName,
    signatureImageSnapshot: signatory.signatureImage,
    signedDate: now.slice(0, 10),
    appliedBy: user.id,
    appliedAt: now
  };
  record.signatures.projectController = record.signOff.projectController.name;
  record.status = "Project Controller Approved";
  record.updatedAt = now;
  audit(db, user, "Project Controller approved and signed off", "record", record.id, `${record.documentNumber} ${record.title}`);
  audit(db, user, "Applied signature snapshot", "record", record.id, `Project Controller: ${record.signOff.projectController.name}`);
}

function enrichPackage(db, item) {
  const records = (item.recordIds || []).map(id => db.records.find(record => record.id === id)).filter(Boolean).map(record => enrichRecord(db, record));
  const itps = (item.itpIds || []).map(id => db.itps.find(itp => itp.id === id)).filter(Boolean).map(itp => enrichItp(db, itp));
  const clientSignatory = db.signatories.find(signatory => signatory.id === item.clientSignatoryId) || null;
  const clientUser = db.users.find(user => user.id === item.clientUserId) || null;
  const creator = db.users.find(user => user.id === item.createdBy);
  return { ...item, records, itps, clientSignatory, clientUser: clientUser ? safeUser(clientUser) : null, createdByName: creator?.name || "Unknown" };
}

function splitPackageItemSelection(db, requestedIds = []) {
  const recordIds = [];
  const itpIds = [];
  for (const rawId of requestedIds || []) {
    const id = String(rawId || "").trim();
    if (!id) continue;
    if (id.startsWith("itp:")) {
      itpIds.push(id.slice(4));
    } else {
      recordIds.push(id);
    }
  }
  return {
    records: recordIds.map(id => db.records.find(record => record.id === id)).filter(Boolean),
    itps: itpIds.map(id => db.itps.find(itp => itp.id === id)).filter(Boolean)
  };
}

function canReviewPackage(user, pkg, signatory) {
  if (!user || !pkg) return false;
  if (!userCanAccessPackage(user, pkg)) return false;
  if (has(user, "package:client-review")) return true;
  if (pkg.clientUserId && pkg.clientUserId === user.id) return true;
  return Boolean(signatory?.email && user.email && signatory.email.toLowerCase() === user.email.toLowerCase());
}

function packageClientInfo(pkg) {
  return pkg.clientSignatory || {};
}

function createRecordFromTemplate(project, template, user) {
  const headerDefaults = projectHeaderDefaults(project, template);
  const customFields = {};
  for (const field of template.fieldDefinitions || []) {
    customFields[field.key] = headerDefaults[field.key] || "";
  }
  const instrumentFields = instrumentFieldDefinitions(template);
  if (instrumentFields.length) {
    customFields.instrumentData = recordInstrumentRows({ customFields }, instrumentFields, 1);
  }
  const testSections = applyCalculatedTestValues((template.testSections || []).map(section => ({
    id: section.id,
    title: section.title,
    criteria: section.criteria || "",
    reference: section.reference || "",
    columns: section.columns,
    rows: section.rows.map(rowLabel => {
      const defaults = section.defaultValues?.[rowLabel] || {};
      return {
        label: rowLabel,
        values: Object.fromEntries(section.columns.slice(1).map(column => [
          column,
          defaults[column] || (column === "Result" || /^\d+$/.test(column) || ductorReadingColumn(template, section, column) ? "N/A" : "")
        ]))
      };
    })
  })));
  for (let index = 0; index < testSections.length; index++) {
    if (template.testSections?.[index]?.columnWidths) {
      testSections[index].columnWidths = template.testSections[index].columnWidths;
    }
    if (template.testSections?.[index]?.pdfFontSize) {
      testSections[index].pdfFontSize = template.testSections[index].pdfFontSize;
    }
  }
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    templateId: template.id,
    documentNumber: template.documentNumber,
    revision: template.revision,
    category: template.category,
    status: "Draft",
    title: template.name,
    fields: {
      drawingNumber: "",
      drawingRevision: "",
      inspectionDate: "",
      testEquipment: "",
      calibrationDueDate: "",
      comments: "",
      punchList: "",
      testedBy: user.name,
      checkedBy: "",
      projectController: "",
      clientWitness: ""
    },
    customFields,
    results: template.checklist.map((item, index) => ({
      id: `line-${index + 1}`,
      item,
      checked: false,
      result: "N/A",
      comment: ""
    })),
    signatures: {
      testedBy: "",
      checkedBy: "",
      projectController: "",
      qaApprovedBy: "",
      clientWitness: ""
    },
    signOff: defaultSignOff({ fields: { testedBy: user.name } }),
    testSections,
    reviewComments: [],
    createdBy: user.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function createBlankRecordFromTemplate(project, template, user) {
  const record = createRecordFromTemplate(project, template, { ...user, name: "" });
  record.id = `blank-${crypto.randomUUID()}`;
  record.status = "Blank Template";
  record.fields = {
    ...record.fields,
    drawingNumber: "",
    drawingRevision: "",
    inspectionDate: "",
    testEquipment: "",
    calibrationDueDate: "",
    comments: "",
    punchList: "",
    testedBy: "",
    checkedBy: "",
    projectController: "",
    clientWitness: ""
  };
  record.results = (record.results || []).map(item => ({
    ...item,
    checked: false,
    result: "",
    comment: ""
  }));
  record.signatures = {
    testedBy: "",
    checkedBy: "",
    projectController: "",
    qaApprovedBy: "",
    clientWitness: ""
  };
  record.signOff = defaultSignOff({ fields: {} });
  record.testSections = (record.testSections || []).map(section => ({
    ...section,
    rows: (section.rows || []).map(row => ({
      ...row,
      values: Object.fromEntries((section.columns || []).slice(1).map(column => [column, ""]))
    }))
  }));
  return enrichRecord({ projects: [project], templates: [template], users: [user] }, record);
}

function itpProjectRecord(project, itp = {}) {
  return {
    project,
    customFields: {
      projectName: project.projectName || project.projectNumber || "",
      customer: project.clientName || "",
      orderRefNo: project.orderRefNo || project.purchaseOrder || "",
      plummersJobNo: project.plummersJobNo || "",
      plummersDocNo: project.plummersDocNo || itp.documentNumber || "",
      customerDocNo: project.customerDocNo || "",
      equipmentDescription: project.equipmentDescription || project.equipmentName || "",
      switchboardNumber: project.switchboardNumber || ""
    },
    fields: { inspectionDate: itp.date || "" },
    title: "Inspection and Test Plan",
    documentNumber: itp.documentNumber || "",
    revision: itp.revision || "0",
    documentTitle: "Inspection and Test Plan",
    itemTitleLabel: "ITP Title:"
  };
}

function itpActivityFromTemplate(template = {}) {
  const title = String(template.name || template.title || "").replace(/\bITR\b/gi, "").replace(/\bRecord\b/gi, "").trim();
  const lower = title.toLowerCase();
  if (lower.includes("ductor")) return "Contact resistance test";
  if (lower.includes("insulation") || lower.includes("hi-pot")) return "Insulation resistance and Hi-Pot test";
  if (lower.includes("switchgear")) return "LV switchgear inspection";
  if (lower.includes("acb")) return "ACB inspection and testing";
  if (lower.includes("ct")) return "Current transformer test";
  if (lower.includes("release")) return "Final release inspection";
  return title || template.documentNumber || "Inspection / test activity";
}

function itpWitnessDefault(template = {}) {
  const text = `${template.name || ""} ${template.acceptanceCriteria || ""}`.toLowerCase();
  if (text.includes("final") || text.includes("release")) return "Hold Point";
  if (text.includes("test") || text.includes("witness") || text.includes("hi-pot") || text.includes("acb")) return "Witness";
  return "Review";
}

function templateDocNo(template = {}) {
  return String(template.documentNumber || "").trim();
}

function templateItpLabel(template = {}) {
  return `${template.documentNumber || ""} ${template.name || ""}`.trim();
}

function templateListText(templates = []) {
  return templates.map(template => `${template.documentNumber || ""} ${String(template.name || "").toUpperCase()}`.trim()).filter(Boolean).join("\n");
}

function templateTitleListText(templates = []) {
  return templates.map(template => String(template.name || "").toUpperCase()).filter(Boolean).join("\n");
}

function mccItpRowsFromTemplates(db, requestedTemplateIds = null) {
  const selected = Array.isArray(requestedTemplateIds) && requestedTemplateIds.length
    ? requestedTemplateIds.map(id => db.templates.find(template => template.id === id)).filter(Boolean)
    : (db.templates || []).filter(template => template.category === "MCC");
  const hasDoc = docNo => !requestedTemplateIds?.length || selected.some(template => templateDocNo(template) === docNo);
  const testDocs = selected.filter(template => !["PI-TRF-118", "PI-TRF-111"].includes(templateDocNo(template)));
  const referenceTestDocs = testDocs.length ? testDocs : selected;
  const rows = [
    {
      activity: "CONTRACT REVIEW",
      controlDocument: "CLIENT ORDER\nAS/NZS ISO 9001:2015 - Quality Management Systems",
      acceptanceCriteria: "Requirements reviewed and understood. Any discrepancies resolved prior to work.",
      verifyingDocument: "TENDER SPECIFICATION",
      documentType: "SPECIFICATION",
      plummersCode: "RD",
      clientCode: "RD"
    },
    {
      activity: "PREPARE, REVIEW, APPROVE DRAWINGS",
      controlDocument: "AS PER CLIENT SPECIFICATIONS\nAS/NZS 1100 - Technical Drawing",
      acceptanceCriteria: "Latest approved drawings (CDS controlled) are used.",
      verifyingDocument: "APPROVED DRAWINGS",
      documentType: "SPECIFICATION",
      plummersCode: "RD",
      clientCode: "RD"
    }
  ];
  if (hasDoc("PI-TRF-118")) {
    rows.push(
      {
        activity: "STEEL INSPECTION / PAINT FINISH CHECK",
        controlDocument: "AS PER CLIENT SPECIFICATIONS\nAS/NZS 61439.1 & 61439.2 - LV Switchgear Assemblies\nAS/NZS 2312.1 - Corrosion Protection",
        acceptanceCriteria: "Enclosure and coating comply with approved drawings and specifications. Finish and inspection results acceptable.",
        verifyingDocument: "PI-TRF-118",
        documentType: "LV SWITCHGEAR CHECKLIST",
        plummersCode: "I",
        clientCode: "V"
      },
      {
        activity: "VERIFY ASSEMBLY DETAILS (COMPONENTS, ARRANGEMENTS, CLEARANCES)",
        controlDocument: "AS PER CLIENT SPECIFICATIONS\nAS/NZS 61439.1 & 61439.2 - LV Switchgear\nIEC 61439 - Assembly Verification",
        acceptanceCriteria: "Components, arrangement, and clearances comply with approved drawings.",
        verifyingDocument: "PI-TRF-118",
        documentType: "LV SWITCHGEAR CHECKLIST",
        plummersCode: "I",
        clientCode: "V"
      }
    );
  }
  if (referenceTestDocs.length) {
    rows.push({
      activity: "VERIFY MECHANICAL & ELECTRICAL REQUIREMENTS",
      controlDocument: "AS PER CLIENT SPECIFICATIONS\nAS/NZS 61439.1 & 61439.2 - Switchgear Testing\nAS/NZS 3000 - Wiring Rules\nAS/NZS 3017 - Electrical Testing & Commissioning",
      acceptanceCriteria: "Verified against approved drawings, client specifications, and applicable standards; all mechanical and electrical checks completed with satisfactory results and no outstanding defects or non-conformances.",
      verifyingDocument: templateListText(referenceTestDocs),
      documentType: "",
      plummersCode: "I",
      clientCode: "RD"
    });
  }
  if (hasDoc("PI-TRF-111")) {
    rows.push({
      activity: "PACKING",
      controlDocument: "AS PER CLIENT SPECIFICATIONS",
      acceptanceCriteria: "Equipment inspected, protected, and packed in accordance with specifications. Ready for delivery with no outstanding defects.",
      verifyingDocument: "PI-TRF-111",
      documentType: "DELIVERY DOCUMENT\nFINAL RELEASE",
      plummersCode: "I",
      clientCode: "H"
    });
  }
  return rows.map((row, index) => ({
    itemNo: String(index + 1),
    applicableItr: row.verifyingDocument,
    responsibility: "Plummers / QA",
    witnessHoldPoint: row.clientCode || "RD",
    recordRequired: row.documentType,
    status: "Draft",
    comments: "",
    plummersDate: "",
    plummersSignature: "",
    clientDate: "",
    clientSignature: "",
    ...row
  }));
}

function generateItpRows(db, project, requestedTemplateIds = null) {
  if (project.category === "MCC") {
    return mccItpRowsFromTemplates(db, requestedTemplateIds);
  }
  if (Array.isArray(requestedTemplateIds) && requestedTemplateIds.length) {
    return requestedTemplateIds.map(id => db.templates.find(template => template.id === id)).filter(Boolean).map((template, index) => ({
      itemNo: String(index + 1),
      sourceType: "template",
      sourceId: template.id,
      templateId: template.id,
      activity: itpActivityFromTemplate(template),
      applicableItr: `${template.documentNumber} ${template.name}`.trim(),
      controlDocument: template.verificationReference || "Approved drawings and project specifications",
      acceptanceCriteria: template.acceptanceCriteria || "",
      verifyingDocument: template.documentNumber || "",
      documentType: template.name || "",
      verificationReference: template.verificationReference || "",
      responsibility: "Testing / QA",
      witnessHoldPoint: itpWitnessDefault(template),
      recordRequired: "Completed ITR",
      status: "Draft",
      comments: "",
      plummersCode: itpWitnessDefault(template) === "Witness" ? "W" : "I",
      plummersDate: "",
      plummersSignature: "",
      clientCode: itpWitnessDefault(template) === "Hold Point" ? "H" : "RD",
      clientDate: "",
      clientSignature: ""
    }));
  }
  const projectRecords = (db.records || []).filter(record => record.projectId === project.id);
  const usedTemplateIds = new Set(projectRecords.map(record => record.templateId).filter(Boolean));
  const recordRows = projectRecords.map(record => {
    const template = db.templates.find(item => item.id === record.templateId) || {};
    return {
      sourceType: "record",
      sourceId: record.id,
      templateId: record.templateId || "",
      activity: itpActivityFromTemplate(template.name ? template : record),
      applicableItr: `${record.documentNumber} ${record.title}`.trim(),
      controlDocument: template.verificationReference || "Approved drawings and project specifications",
      acceptanceCriteria: template.acceptanceCriteria || "",
      verifyingDocument: record.documentNumber || "",
      documentType: record.title || "",
      verificationReference: template.verificationReference || "",
      responsibility: "Testing / QA",
      witnessHoldPoint: itpWitnessDefault(template),
      recordRequired: "Completed ITR",
      status: "Draft",
      comments: "",
      plummersCode: itpWitnessDefault(template) === "Witness" ? "W" : "I",
      plummersDate: "",
      plummersSignature: "",
      clientCode: itpWitnessDefault(template) === "Hold Point" ? "H" : "RD",
      clientDate: "",
      clientSignature: ""
    };
  });
  const templateRows = (db.templates || [])
    .filter(template => template.category === project.category && !usedTemplateIds.has(template.id))
    .map(template => ({
      sourceType: "template",
      sourceId: template.id,
      templateId: template.id,
      activity: itpActivityFromTemplate(template),
      applicableItr: `${template.documentNumber} ${template.name}`.trim(),
      controlDocument: template.verificationReference || "Approved drawings and project specifications",
      acceptanceCriteria: template.acceptanceCriteria || "",
      verifyingDocument: template.documentNumber || "",
      documentType: template.name || "",
      verificationReference: template.verificationReference || "",
      responsibility: "Testing / QA",
      witnessHoldPoint: itpWitnessDefault(template),
      recordRequired: "Completed ITR",
      status: "Draft",
      comments: "",
      plummersCode: itpWitnessDefault(template) === "Witness" ? "W" : "I",
      plummersDate: "",
      plummersSignature: "",
      clientCode: itpWitnessDefault(template) === "Hold Point" ? "H" : "RD",
      clientDate: "",
      clientSignature: ""
    }));
  return [...recordRows, ...templateRows].map((row, index) => ({ itemNo: String(index + 1), ...row }));
}

function createItpForProject(db, project, user, templateIds = null) {
  const date = new Date().toISOString().slice(0, 10);
  const documentNumber = project.plummersDocNo || `${project.plummersJobNo || project.projectNumber}-ITP`;
  return {
    id: crypto.randomUUID(),
    projectId: project.id,
    plummersJobNo: project.plummersJobNo || project.projectNumber || "",
    category: project.category,
    documentNumber,
    revision: "0",
    date,
    status: "Draft",
    rows: generateItpRows(db, project, templateIds),
    createdBy: user.id,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

function upsertItpForProject(db, project, user, templateIds = null) {
  const rows = generateItpRows(db, project, templateIds);
  const documentNumber = project.plummersDocNo || `${project.plummersJobNo || project.projectNumber}-ITP`;
  const existing = (db.itps || [])
    .filter(item => item.projectId === project.id)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))[0];
  if (!existing) return createItpForProject(db, project, user, templateIds);
  Object.assign(existing, {
    plummersJobNo: project.plummersJobNo || project.projectNumber || existing.plummersJobNo || "",
    category: project.category || existing.category,
    documentNumber,
    date: existing.date || new Date().toISOString().slice(0, 10),
    rows,
    updatedAt: new Date().toISOString()
  });
  return existing;
}

function enrichItp(db, itp) {
  const project = db.projects.find(item => item.id === itp.projectId) || null;
  const creator = db.users.find(item => item.id === itp.createdBy) || null;
  return { ...itp, project, createdByName: creator?.name || "Unknown" };
}

function userCanAccessItp(db, user, itp) {
  if (!itp) return false;
  if (!userCanAccessJob(user, itp.plummersJobNo)) return false;
  if (user?.role === "Client") return ["Approved", "Issued to Client"].includes(itp.status);
  return true;
}

function canUpdateItp(user, currentStatus, nextStatus) {
  if (user?.role === "Client" && nextStatus === currentStatus && ["Approved", "Issued to Client"].includes(currentStatus)) return true;
  if (nextStatus === "Approved") return has(user, "itp:approve");
  if (nextStatus === "Issued to Client") return has(user, "itp:issue") || has(user, "itp:approve");
  if (["Draft", "Ongoing", "Done", "Under Review", "Superseded"].includes(nextStatus)) return has(user, "itp:write") || user?.role === "Admin";
  return false;
}

function clientCanSignItp(user, currentStatus, nextStatus) {
  return user?.role === "Client"
    && nextStatus === currentStatus
    && ["Approved", "Issued to Client"].includes(currentStatus);
}

function normalizeItpRows(rows = []) {
  const normalizeItpRowSignOff = value => {
    if (!value || typeof value !== "object") return null;
    return {
      signatoryId: String(value.signatoryId || "").trim(),
      name: String(value.name || "").trim(),
      company: String(value.company || "").trim(),
      signatureImageSnapshot: String(value.signatureImageSnapshot || "").trim(),
      signedDate: String(value.signedDate || "").trim(),
      appliedBy: String(value.appliedBy || "").trim(),
      appliedAt: String(value.appliedAt || "").trim()
    };
  };
  return (rows || []).map((row, index) => ({
    itemNo: String(row.itemNo || index + 1),
    activity: String(row.activity || "").trim(),
    applicableItr: String(row.applicableItr || "").trim(),
    acceptanceCriteria: String(row.acceptanceCriteria || "").trim(),
    verificationReference: String(row.verificationReference || "").trim(),
    responsibility: String(row.responsibility || "").trim(),
    witnessHoldPoint: String(row.witnessHoldPoint || "Review").trim(),
    recordRequired: String(row.recordRequired || row.documentType || "").trim(),
    status: String(row.status || "Draft").trim(),
    comments: String(row.comments || "").trim(),
    code: String(row.code || row.plummersCode || row.clientCode || row.witnessHoldPoint || "").trim(),
    sourceType: row.sourceType || "",
    sourceId: row.sourceId || "",
    templateId: row.templateId || "",
    controlDocument: String(row.controlDocument || row.verificationReference || "").trim(),
    verifyingDocument: String(row.verifyingDocument || row.applicableItr || "").trim(),
    documentType: String(row.documentType || row.recordRequired || "").trim(),
    plummersCode: String(row.plummersCode || row.code || "").trim(),
    plummersDate: String(row.plummersDate || "").trim(),
    plummersSignature: String(row.plummersSignature || "").trim(),
    clientCode: String(row.clientCode || "").trim(),
    clientDate: String(row.clientDate || "").trim(),
    clientSignature: String(row.clientSignature || "").trim(),
    projectControllerSignOff: normalizeItpRowSignOff(row.projectControllerSignOff),
    clientSignOff: normalizeItpRowSignOff(row.clientSignOff)
  }));
}

function itpRowCode(row = {}) {
  return String(row.code || row.plummersCode || row.clientCode || row.witnessHoldPoint || "").trim();
}

function itpRowSignOffText(signOff = null) {
  if (!signOff?.name) return "";
  return [signOff.name, signOff.signedDate].filter(Boolean).join("\n");
}

function itpVerifyingRecord(row = {}) {
  const genericRecordLine = value => ["completed itr", "completed itrs"].includes(String(value || "").trim().toLowerCase());
  const docNoPattern = /^PI-TRF-\d+/i;
  const docs = String(row.verifyingDocument || row.applicableItr || "")
    .split(/\r?\n/)
    .map(value => value.trim())
    .filter(value => value && !genericRecordLine(value));
  const records = String(row.documentType || row.recordRequired || "")
    .split(/\r?\n/)
    .map(value => value.trim())
    .filter(value => value && !genericRecordLine(value));
  if (docs.length && !records.length) {
    const docOnlyLines = docs.filter(value => docNoPattern.test(value) && value.split(/\s+/).length === 1);
    const titleLines = docs.filter(value => !(docNoPattern.test(value) && value.split(/\s+/).length === 1));
    if (docOnlyLines.length && titleLines.length) {
      if (docOnlyLines.length === titleLines.length) {
        return docOnlyLines.map((doc, index) => `${doc} ${titleLines[index].toUpperCase()}`.trim()).join("\n");
      }
      if (docOnlyLines.length === 1) {
        return `${docOnlyLines[0]} ${titleLines.join(" ").toUpperCase()}`.trim();
      }
    }
  }
  if (docs.length && records.length) {
    if (docs.length === records.length) {
      return docs.map((doc, index) => `${doc} ${records[index].toUpperCase()}`.trim()).join("\n");
    }
    if (docs.length === 1) {
      return `${docs[0]} ${records.join(" ").toUpperCase()}`.trim();
    }
  }
  return [...docs, ...records.map(value => value.toUpperCase())].join("\n");
}

function makeItpPdf(itp) {
  const projectRecord = itpProjectRecord(itp.project || {}, itp);
  const doc = createPdfDocument({ title: "Inspection and Test Plan", documentNumber: itp.documentNumber, revision: itp.revision, documentTitle: "Inspection and Test Plan" });
  doc.currentHeader = projectRecord;
  doc.addPage();
  renderItpPdfSections(doc, itp);
  doc.footer(`Exported ${new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })}`);
  const { objects, catalogId } = doc.finish();
  return buildPdfBuffer(objects, catalogId);
}

function renderItpPdfSections(doc, itp, options = {}) {
  const contentWidth = doc.width - doc.margin * 2;
  doc.sectionTitle(options.title || "ITP Document Details");
  doc.table({
    columns: [
      { label: "ITP Document No.", width: contentWidth * 0.22 },
      { label: "Revision", width: contentWidth * 0.12 },
      { label: "Status", width: contentWidth * 0.22 },
      { label: "Date", width: contentWidth * 0.18 },
      { label: "Category", width: contentWidth * 0.26 }
    ],
    rows: [[itp.documentNumber || "", itp.revision || "", itp.status || "", itp.date || "", itp.category || ""]],
    fontSize: 8
  });
  doc.sectionTitle("Inspection and Test Plan Register");
  doc.table({
    columns: [
      { label: "No.", width: contentWidth * 0.03 },
      { label: "Inspection Activity", width: contentWidth * 0.15 },
      { label: "Control Document", width: contentWidth * 0.16 },
      { label: "Acceptance Criteria", width: contentWidth * 0.18 },
      { label: "Verifying Document / Record", width: contentWidth * 0.21 },
      { label: "Code", width: contentWidth * 0.05, align: "center" },
      { label: "Plummers Representative", width: contentWidth * 0.11 },
      { label: "Client Representative", width: contentWidth * 0.11 }
    ],
    rows: (itp.rows || []).map(row => [
      row.itemNo || "",
      row.activity || "",
      row.controlDocument || row.verificationReference || "",
      row.acceptanceCriteria || "",
      itpVerifyingRecord(row),
      itpRowCode(row),
      itpRowSignOffText(row.projectControllerSignOff),
      itpRowSignOffText(row.clientSignOff)
    ]),
    fontSize: 5.8
  });
  if (options.signOff !== false) {
    renderItpFinalSignOff(doc, itp);
  }
}

function itpFinalRepresentativeSignOff(itp, key) {
  const rows = (itp.rows || []).filter(row => String(row.activity || row.itemNo || "").trim());
  if (!rows.length || rows.some(row => !row[key]?.name)) return null;
  return rows
    .map(row => row[key])
    .sort((a, b) => new Date(b.appliedAt || b.signedDate || 0) - new Date(a.appliedAt || a.signedDate || 0))[0];
}

function renderItpFinalSignOff(doc, itp) {
  const contentWidth = doc.width - doc.margin * 2;
  const columns = [
    { label: "Representative", width: contentWidth * 0.22 },
    { label: "Name", width: contentWidth * 0.28 },
    { label: "Signature", width: contentWidth * 0.30 },
    { label: "Date", width: contentWidth * 0.20 }
  ];
  const headerHeight = 22;
  const rowHeight = 46;
  const entries = [
    { role: "Plummers Representative", signOff: itpFinalRepresentativeSignOff(itp, "projectControllerSignOff") },
    { role: "Client Representative", signOff: itpFinalRepresentativeSignOff(itp, "clientSignOff") }
  ];
  doc.sectionTitle("Final Sign Off");
  doc.ensure(headerHeight + entries.length * rowHeight + 12);
  let x = doc.margin;
  for (const col of columns) {
    doc.rect(x, doc.y - headerHeight, col.width, headerHeight, { fill: [0.9, 0.94, 0.96], stroke: [0.55, 0.62, 0.68] });
    doc.text(col.label, x + 4, doc.y - 13, { bold: true, size: 7.2 });
    x += col.width;
  }
  doc.y -= headerHeight;
  for (const entry of entries) {
    if (doc.y - rowHeight < doc.margin + 24) doc.addPage();
    const signOff = entry.signOff || {};
    const values = [entry.role, signOff.name || "", "", signOff.signedDate || ""];
    let x = doc.margin;
    for (let index = 0; index < columns.length; index++) {
      const col = columns[index];
      doc.rect(x, doc.y - rowHeight, col.width, rowHeight, { stroke: [0.72, 0.76, 0.8] });
      if (index === 2 && signOff.signatureImageSnapshot) {
        const imgW = Math.min(col.width - 16, 112);
        const imgH = 24;
        const imgX = x + (col.width - imgW) / 2;
        const imgY = doc.y - 31;
        if (!doc.dataImage(signOff.signatureImageSnapshot, imgX, imgY, imgW, imgH)) {
          doc.text("Signature image attached", x + 4, doc.y - 20, { size: 7 });
        }
      } else {
        wrapByWidth(values[index], col.width - 8, 7.2).slice(0, 3).forEach((line, lineIndex) => {
          doc.text(line, x + 4, doc.y - 13 - lineIndex * 8.5, { size: 7.2 });
        });
      }
      x += col.width;
    }
    doc.y -= rowHeight;
  }
  doc.y -= 10;
}

function excelEscape(value) {
  return normalizeDocumentText(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function makeItpExcel(itp) {
  const project = itp.project || {};
  const headerRows = [
    ["Project Name", project.projectName || project.projectNumber || ""],
    ["Customer / Client", project.clientName || ""],
    ["Order Ref No.", project.orderRefNo || project.purchaseOrder || ""],
    ["Plummers Job No.", itp.plummersJobNo || ""],
    ["Plummers Document No.", project.plummersDocNo || itp.documentNumber || ""],
    ["Customer Document No.", project.customerDocNo || ""],
    ["Equipment Description", project.equipmentDescription || project.equipmentName || ""],
    ["Document Title", "Inspection and Test Plan"],
    ["ITP Document No.", itp.documentNumber || ""],
    ["Revision", itp.revision || ""],
    ["Status", itp.status || ""],
    ["Date", itp.date || ""]
  ];
  const columns = ["No.", "Inspection Activity", "Control Document", "Acceptance Criteria", "Verifying Document / Record", "Status", "Comments"];
  return `<!doctype html><html><head><meta charset="utf-8"><style>table{border-collapse:collapse;font-family:Arial;font-size:10pt}td,th{border:1px solid #8aa0b2;padding:6px;vertical-align:top;white-space:pre-wrap}th{background:#d9edf7;font-weight:bold}.title{font-size:16pt;font-weight:bold;color:#005f9e}.note{font-weight:bold;color:#333}</style></head><body><table><tr><td colspan="7" class="title">Plummers Industries - Inspection and Test Plan</td></tr>${headerRows.map(row => `<tr><th>${excelEscape(row[0])}</th><td colspan="6">${excelEscape(row[1])}</td></tr>`).join("")}<tr>${columns.map(column => `<th>${excelEscape(column)}</th>`).join("")}</tr>${(itp.rows || []).map(row => `<tr>${[row.itemNo, row.activity, row.controlDocument || row.verificationReference, row.acceptanceCriteria, itpVerifyingRecord(row), row.status, row.comments].map(value => `<td>${excelEscape(value)}</td>`).join("")}</tr>`).join("")}<tr><th>Final Sign Off</th><th colspan="2">Name</th><th colspan="2">Signature</th><th colspan="2">Date</th></tr><tr><td>Plummers</td><td colspan="2"></td><td colspan="2"></td><td colspan="2"></td></tr><tr><td>Client</td><td colspan="2"></td><td colspan="2"></td><td colspan="2"></td></tr></table></body></html>`;
}

function serveStatic(req, res, pathname) {
  const appRoutes = new Set(["/user-management", "/users", "/projects", "/templates", "/records", "/ncr", "/quality-close-out", "/signatures", "/dashboard"]);
  const safePath = pathname === "/" || appRoutes.has(pathname) ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!filePath.startsWith(PUBLIC_DIR)) return send(res, 403, "Forbidden", { "Content-Type": "text/plain" });
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    return send(res, 404, "Not found", { "Content-Type": "text/plain" });
  }
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml"
  };
  res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" });
  fs.createReadStream(filePath).pipe(res);
}

function normalizeDocumentText(text) {
  return String(text ?? "")
    .replace(/[–—]/g, "-")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/´\s*µ\s*Ohms?/gi, "µΩ")
    .replace(/\bM\s*Ohms?\b/gi, "MΩ")
    .replace(/\bMega\s*Ohms?\b/gi, "MΩ")
    .replace(/\bMicro[-\s]*Ohms?\b/gi, "µΩ")
    .replace(/\bµ\s*Ohms?\b/gi, "µΩ")
    .replace(/\bu\s*Ohms?\b/gi, "µΩ")
    .replace(/<=\s*10\s*(?:µΩ|uΩ|µ\s*Ohms?|Micro[-\s]*Ohms?)/gi, "≤ 10 µΩ")
    .replace(/\bPass\s*\/\s*Fail\s*\/\s*(?:NA|N\/A)\b/gi, "Pass / Fail / N/A")
    .replace(/\bProject\s+controller\b/gi, "Project Controller")
    .replace(/\bQA\s+Approved\s+by\b/gi, "Approved By")
    .replace(/\bClient\s+witness\b/gi, "Client");
}

function pdfSafeText(text) {
  return normalizeDocumentText(text)
    .replace(/≤/g, "<=")
    .replace(/Ω/g, "Ohm")
    .replace(/µ/g, "u")
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, "");
}

function escapePdf(text) {
  return pdfSafeText(text)
    .replace(/☑/g, "[x]")
    .replace(/☐/g, "[ ]")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/\r?\n/g, " ");
}

function printableText(text) {
  return pdfSafeText(text)
    .replace(/☑/g, "[x]")
    .replace(/☐/g, "[ ]");
}

function fitPdfLine(text, width, size = 8) {
  const value = printableText(text).replace(/\s+/g, " ").trim();
  const max = Math.max(4, Math.floor(width / Math.max(size * 0.46, 1)));
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 3)).trim()}...`;
}

function wrapText(text, max = 82) {
  const sourceLines = printableText(text).split(/\r?\n/);
  const lines = [];
  for (const sourceLine of sourceLines) {
    const words = sourceLine.split(/\s+/).filter(Boolean);
    let line = "";
    for (const word of words) {
      if (word.length > max) {
        if (line) {
          lines.push(line);
          line = "";
        }
        for (let i = 0; i < word.length; i += max) {
          lines.push(word.slice(i, i + max));
        }
        continue;
      }
      if ((line + " " + word).trim().length > max) {
        if (line) lines.push(line);
        line = word;
      } else {
        line = (line + " " + word).trim();
      }
    }
    if (line) lines.push(line);
  }
  return lines.length ? lines : [""];
}

function makePdf(record) {
  const doc = createPdfDocument({ title: record.title, documentNumber: record.documentNumber, revision: record.revision });
  doc.header(record);
  renderRecordPdfBody(doc, record);
  doc.footer(`Exported ${new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })}`);
  const { objects, catalogId } = doc.finish();

  return buildPdfBuffer(objects, catalogId);
}

function renderNcrRegisterTable(doc, items, title = "Quality Close-Out Register") {
  const contentWidth = doc.width - doc.margin * 2;
  const isPunch = items[0]?.type === "Punch List";
  doc.sectionTitle(title);
  const columns = isPunch ? [
    { label: "Punch Item No.", width: contentWidth * 0.12 },
    { label: "Title", width: contentWidth * 0.22 },
    { label: "Category", width: contentWidth * 0.12 },
    { label: "Related ITR", width: contentWidth * 0.12 },
    { label: "Raised By", width: contentWidth * 0.12 },
    { label: "Assigned To", width: contentWidth * 0.12 },
    { label: "Due Date", width: contentWidth * 0.09 },
    { label: "Priority", width: contentWidth * 0.08 },
    { label: "Status", width: contentWidth * 0.13 }
  ] : [
    { label: "NCR No.", width: contentWidth * 0.10 },
    { label: "NCR Title", width: contentWidth * 0.22 },
    { label: "Related ITR", width: contentWidth * 0.12 },
    { label: "Raised By", width: contentWidth * 0.12 },
    { label: "Date Raised", width: contentWidth * 0.09 },
    { label: "Severity", width: contentWidth * 0.08 },
    { label: "Status", width: contentWidth * 0.14 },
    { label: "Responsible", width: contentWidth * 0.12 },
    { label: "Target", width: contentWidth * 0.09 },
    { label: "Close-Out", width: contentWidth * 0.08 }
  ];
  const totalWidth = columns.reduce((sum, col) => sum + col.width, 0) || contentWidth;
  doc.table({
    columns: columns.map(col => ({ ...col, width: col.width * contentWidth / totalWidth })),
    rows: items.map(item => isPunch ? [
      item.itemNo || "",
      item.issueTitle || "",
      item.category || "",
      item.relatedItrDocumentNo || "",
      item.raisedBy || "",
      item.assignedTo || item.responsiblePerson || "",
      item.dueDate || item.targetCloseOutDate || "",
      item.priority || "",
      item.status || ""
    ] : [
      item.itemNo || "",
      item.issueTitle || "",
      item.relatedItrDocumentNo || "",
      item.raisedBy || "",
      item.dateRaised || "",
      item.priority || "",
      item.status || "",
      item.responsiblePerson || "",
      item.targetCloseOutDate || "",
      item.actualCloseOutDate || ""
    ]),
    fontSize: 6.6
  });
}

function renderNcrItemPdfBody(doc, item, options = {}) {
  const contentWidth = doc.width - doc.margin * 2;
  const isPunch = item.type === "Punch List";
  doc.sectionTitle(options.title || (isPunch ? "Punch List Item Details" : "NCR Details"));
  doc.table({
    columns: [
      { label: isPunch ? "Punch Item No." : "NCR No.", width: contentWidth * 0.14 },
      { label: "Type", width: contentWidth * 0.14 },
      { label: "Job No.", width: contentWidth * 0.12 },
      { label: "Priority", width: contentWidth * 0.10 },
      { label: "Status", width: contentWidth * 0.24 },
      { label: "Date Raised", width: contentWidth * 0.13 },
      { label: "Raised By", width: contentWidth * 0.13 }
    ],
    rows: [[item.itemNo, item.type, item.plummersJobNo, item.priority, item.status, item.dateRaised, item.raisedBy]],
    fontSize: 7.4
  });
  doc.sectionTitle(isPunch ? "Punch List Details" : "Non-Conformance Details");
  doc.table({
    columns: [
      { label: isPunch ? "Punch List Title" : "NCR Title", width: contentWidth * 0.24 },
      { label: isPunch ? "Description" : "Description of Non-Conformance", width: contentWidth * 0.34 },
      { label: isPunch ? "Category / Requirement" : "Requirement Not Met", width: contentWidth * 0.18 },
      { label: "Equipment / Area", width: contentWidth * 0.18 },
      { label: "Related ITR", width: contentWidth * 0.08 }
    ],
    rows: [[item.issueTitle, item.issueDescription, isPunch ? item.category : item.requirementNotMet, item.locationArea || item.equipment, item.relatedItrDocumentNo]],
    fontSize: 7.4
  });
  doc.sectionTitle(isPunch ? "Action / Close-Out" : "Review / Close-Out");
  doc.table({
    columns: [
      { label: isPunch ? "Assigned To" : "Review Decision", width: contentWidth * 0.18 },
      { label: isPunch ? "Action Taken" : "Root Cause", width: contentWidth * 0.24 },
      { label: isPunch ? "Close-Out Evidence" : "Corrective Action", width: contentWidth * 0.24 },
      { label: isPunch ? "Closed By" : "Preventive Action", width: contentWidth * 0.18 },
      { label: isPunch ? "Due / Closed" : "Responsible", width: contentWidth * 0.16 }
    ],
    rows: [isPunch
      ? [item.assignedTo || item.responsiblePerson, item.actionTaken || item.correctiveAction, (item.closeOutEvidence || []).map(file => file.fileName || file.description).join("\n"), item.closedBy, [item.dueDate || item.targetCloseOutDate, item.closedDate || item.actualCloseOutDate].filter(Boolean).join("\n")]
      : [item.plummersReviewDecision, item.rootCause, item.correctiveAction, item.preventiveAction, item.responsiblePerson]
    ],
    fontSize: 7
  });
  doc.sectionTitle("Comments / Acceptance");
  doc.table({
    columns: [
      { label: "Client Comments", width: contentWidth * 0.50 },
      { label: "Client Close-Out Comments", width: contentWidth * 0.50 }
    ],
    rows: [[item.clientComments, item.clientCloseOutComments]],
    fontSize: 7.4
  });
  const evidenceRows = [...(item.attachments || []), ...(item.closeOutEvidence || [])];
  doc.sectionTitle("Evidence Attachment Register");
  doc.table({
    columns: [
      { label: "File Name", width: contentWidth * 0.34 },
      { label: "Description", width: contentWidth * 0.36 },
      { label: "Uploaded By", width: contentWidth * 0.16 },
      { label: "Upload Date", width: contentWidth * 0.14 }
    ],
    rows: evidenceRows.length ? evidenceRows.map(file => [file.fileName, file.description, file.uploadedBy, file.uploadDate]) : [["No evidence listed", "", "", ""]],
    fontSize: 7.4
  });
}

function makeNcrItemPdf(item, user) {
  const exportItem = ncrVisibleExportItem(user, item);
  const isPunch = exportItem.type === "Punch List";
  const doc = createPdfDocument({ title: isPunch ? "Punch List Item" : "NCR Item", documentNumber: exportItem.itemNo, revision: "0" });
  doc.currentHeader = ncrPdfHeader(exportItem);
  doc.addPage();
  renderNcrItemPdfBody(doc, exportItem);
  doc.footer(`Exported ${new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })}`);
  const { objects, catalogId } = doc.finish();
  return buildPdfBuffer(objects, catalogId);
}

function makeNcrRegisterPdf(items, user, meta = {}) {
  const first = items[0] || meta;
  const isPunch = (first.type || meta.type) === "Punch List";
  const registerTitle = isPunch ? "Punch List Register" : "NCR Register";
  const doc = createPdfDocument({ title: registerTitle, documentNumber: first.plummersDocNo || `JOB-${first.plummersJobNo || (isPunch ? "PL" : "NCR")}`, revision: "0" });
  doc.currentHeader = ncrPdfHeader(first);
  doc.addPage();
  doc.sectionTitle(`${registerTitle} Summary`);
  const contentWidth = doc.width - doc.margin * 2;
  doc.table({
    columns: [
      { label: "Plummers Job No.", width: contentWidth * 0.18 },
      { label: "Report Title", width: contentWidth * 0.34 },
      { label: "Exported By", width: contentWidth * 0.20 },
      { label: "Export Date", width: contentWidth * 0.28 }
    ],
    rows: [[first.plummersJobNo || meta.plummersJobNo || "", registerTitle, user?.name || "", new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })]],
    fontSize: 8
  });
  renderNcrRegisterTable(doc, items.map(item => ncrVisibleExportItem(user, item)), registerTitle);
  const { objects, catalogId } = doc.finish();
  return buildPdfBuffer(objects, catalogId);
}

function makeNcrPackagePdf(items, user, meta = {}) {
  const first = items[0] || meta;
  const isPunch = (first.type || meta.type) === "Punch List";
  const packageTitle = isPunch ? "Punch List Close-Out Package" : "NCR Close-Out Package";
  const doc = createPdfDocument({ title: packageTitle, documentNumber: first.plummersDocNo || `JOB-${first.plummersJobNo || (isPunch ? "PL" : "NCR")}`, revision: "0" });
  doc.currentHeader = ncrPdfHeader(first);
  doc.addPage();
  doc.sectionTitle(packageTitle);
  const contentWidth = doc.width - doc.margin * 2;
  doc.table({
    columns: [
      { label: "Package Title", width: contentWidth * 0.32 },
      { label: "Plummers Job No.", width: contentWidth * 0.18 },
      { label: "Item Count", width: contentWidth * 0.12 },
      { label: "Exported By", width: contentWidth * 0.18 },
      { label: "Export Date", width: contentWidth * 0.20 }
    ],
    rows: [[packageTitle, first.plummersJobNo || meta.plummersJobNo || "", String(items.length), user?.name || "", new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })]],
    fontSize: 8
  });
  const visibleItems = items.map(item => ncrVisibleExportItem(user, item));
  renderNcrRegisterTable(doc, visibleItems, isPunch ? "Punch List Index" : "NCR Index");
  for (const item of visibleItems) {
    doc.currentHeader = ncrPdfHeader(item);
    doc.addPage();
    renderNcrItemPdfBody(doc, item, { title: `${item.itemNo} - ${item.issueTitle}` });
  }
  const { objects, catalogId } = doc.finish();
  return buildPdfBuffer(objects, catalogId);
}

function renderRecordPdfBody(doc, record) {
  const template = record.template || {};
  const contentWidth = doc.width - doc.margin * 2;

  if (template.fieldDefinitions?.length) {
    const groups = {};
    const instrumentFields = instrumentFieldDefinitions(template);
    for (const field of template.fieldDefinitions) {
      const section = field.section || "Template Fields";
      if (section === "Header Information") continue;
      if (section === "Instrument Data") continue;
      if (record.documentNumber === "PI-TRF-102" && ["switchboardNumber", "referenceDrawing"].includes(field.key)) continue;
      groups[section] = groups[section] || [];
      groups[section].push([field.label, record.customFields?.[field.key] || ""]);
    }
    for (const [section, rows] of Object.entries(groups)) {
      doc.sectionTitle(section);
      doc.keyValueGrid(rows);
    }
    if (instrumentFields.length) {
      const numberWidth = 28;
      const fieldWidth = (contentWidth - numberWidth) / instrumentFields.length;
      doc.sectionTitle("Instrument Data");
      doc.table({
        columns: [
          { label: "#", width: numberWidth, align: "center" },
          ...instrumentFields.map(field => ({ label: field.label, width: fieldWidth }))
        ],
        rows: recordInstrumentRows(record, instrumentFields, 1).map((row, index) => [
          String(index + 1),
          ...instrumentFields.map(field => row?.[field.key] || "")
        ]),
        fontSize: 8
      });
    }
  }

  doc.sectionTitle("Acceptance Criteria / Verification Reference");
  doc.table({
    columns: [
      { label: "Acceptance Criteria", width: contentWidth * 0.56 },
      { label: "Verification Reference", width: contentWidth * 0.44 }
    ],
    rows: [[template.acceptanceCriteria || "", template.verificationReference || ""]],
    fontSize: 8.5
  });

  if ((record.results || []).length) {
    doc.sectionTitle("Inspection Checklist");
    doc.table({
      columns: [
        { label: "#", width: 28, align: "center" },
        { label: "Checklist Item", width: contentWidth - 28 - 54 - 68 - 205 },
        { label: "Checked", width: 54, align: "center", checkbox: true },
        { label: "Result", width: 68, align: "center" },
        { label: "Comments", width: 205 }
      ],
      rows: (record.results || []).map((item, index) => [
        String(index + 1),
        item.item || "",
        Boolean(item.checked),
        item.result || "N/A",
        item.comment || ""
      ]),
      fontSize: 8
    });
  }

  const summaryRows = template.summaryRows || [];
  const deferSummaryUntilBeforeComments = ["PI-TRF-112", "PI-TRF-113"].includes(record.documentNumber);
  if (summaryRows.length && !deferSummaryUntilBeforeComments) {
    doc.sectionTitle("Test Results Summary");
    doc.table({
      columns: [
        { label: "Inspection Activity", width: contentWidth * 0.36 },
        { label: "Remarks", width: contentWidth * 0.46 },
        { label: "Pass / Fail / N/A", width: contentWidth * 0.18, align: "center" }
      ],
      rows: summaryRows.map(row => [row.activity || "", row.remarks || "", summaryResultForRow(record, row)]),
      fontSize: 8
    });
  }

  if (record.testSections?.length) {
    for (const section of record.testSections) {
      doc.sectionTitle(section.title);
      if (section.criteria || section.reference) {
        doc.note([section.criteria ? `Criteria: ${section.criteria}` : "", section.reference ? `Reference: ${section.reference}` : ""].filter(Boolean).join("\n"));
      }
      if (record.documentNumber === "PI-TRF-208" && section.id === "surfacePreparationMethod") {
        renderSurfacePreparationMethodPdf(doc, section, contentWidth);
        continue;
      }
      if (section.layout === "tick-grid" || (["PI-TRF-205", "PI-TRF-208"].includes(record.documentNumber) && section.id === "coatingEnvironment")) {
        renderTickGridPdf(doc, section, contentWidth, { hideUnticked: record.documentNumber === "PI-TRF-208" });
        continue;
      }
      const sectionColumns = visibleTestColumns(section);
      const columns = buildTestTableColumns(sectionColumns, contentWidth, section.columnWidths);
      doc.table({
        columns,
        rows: section.rows.map(row => sectionColumns.map((column, index) => testCellPdfValue(record, section, row, column, index))),
        fontSize: section.pdfFontSize || (sectionColumns.length > 10 ? 5.9 : sectionColumns.length > 7 ? 6.7 : sectionColumns.length > 6 ? 7.2 : 8)
      });
    }
  }

  if (summaryRows.length && deferSummaryUntilBeforeComments) {
    doc.sectionTitle("Test Results Summary");
    doc.table({
      columns: [
        { label: "Inspection Activity", width: contentWidth * 0.36 },
        { label: "Remarks", width: contentWidth * 0.46 },
        { label: "Pass / Fail / N/A", width: contentWidth * 0.18, align: "center" }
      ],
      rows: summaryRows.map(row => [row.activity || "", row.remarks || "", summaryResultForRow(record, row)]),
      fontSize: 8
    });
  }

  renderPhotoEvidencePdf(doc, record);

  doc.sectionTitle("Comments / Remarks");
  doc.table({
    columns: [
      { label: "Comments", width: contentWidth / 2 },
      { label: "Punch List Items", width: contentWidth / 2 }
    ],
    rows: [[record.fields.comments || "", record.fields.punchList || ""]],
    fontSize: 8.5
  });

  doc.sectionTitle("Sign-Off / Approval");
  doc.signOffTable(record.signOff || defaultSignOff(record));
}

function renderPhotoEvidencePdf(doc, record) {
  const photos = Array.isArray(record.customFields?.photoEvidence) ? record.customFields.photoEvidence.filter(photo => photo?.image) : [];
  if (!photos.length) return;
  const contentWidth = doc.width - doc.margin * 2;
  doc.sectionTitle("Photo Evidence");
  photos.forEach((photo, index) => {
    const boxHeight = 268;
    doc.ensure(boxHeight + 10);
    const x = doc.margin;
    const y = doc.y - boxHeight;
    doc.rect(x, y, contentWidth, boxHeight, { stroke: [0.72, 0.76, 0.8], fill: [1, 1, 1] });
    const caption = photo.caption || `Photo ${index + 1}`;
    wrapByWidth(caption, contentWidth - 12, 8).slice(0, 2).forEach((line, lineIndex) => {
      doc.text(line, x + 6, y + boxHeight - 15 - lineIndex * 9, { size: 8 });
    });
    const imageBox = { x: x + 8, y: y + 10, width: contentWidth - 16, height: boxHeight - 42 };
    const size = fitDataImage(photo.image, imageBox.width, imageBox.height);
    const imageX = imageBox.x + (imageBox.width - size.width) / 2;
    const imageY = imageBox.y + (imageBox.height - size.height) / 2;
    if (!doc.dataImage(photo.image, imageX, imageY, size.width, size.height)) {
      doc.text("Photo attached", imageBox.x + 8, imageBox.y + imageBox.height / 2, { size: 8 });
    }
    doc.y -= boxHeight + 12;
  });
  doc.y -= 4;
}

function fitDataImage(dataUrl, maxWidth, maxHeight) {
  try {
    const image = decodePngDataUrlForPdf(dataUrl);
    if (image?.width && image?.height) {
      const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
      return { width: image.width * scale, height: image.height * scale };
    }
  } catch {}
  return { width: maxWidth, height: maxHeight };
}

function firstTestColumnPdfValue(record, section, row, column) {
  if (record.documentNumber === "PI-TRF-208" && section.id === "ambientSurfaceConditions" && column === "Time") {
    return ambientSurfaceTimePdfValue(record, row);
  }
  if (["PI-TRF-207", "PI-TRF-208"].includes(record.documentNumber) && ["weatherConditions", "ambientSurfaceConditions"].includes(section.id)) {
    return row.values?.[column] || "";
  }
  return row.label || "";
}

function ambientSurfaceTimePdfValue(record, row) {
  const label = row.label || "";
  const match = label.match(/Set\s+(\d+)\s*-\s*(Start Time|End Time)/i);
  const timeLabel = match ? match[2].replace(/\b\w/g, char => char.toUpperCase()) : label;
  const setIndex = match ? Number(match[1]) - 1 : -1;
  const weatherSection = (record.testSections || []).find(section => section.id === "weatherConditions");
  const date = setIndex >= 0 ? weatherSection?.rows?.[setIndex]?.values?.Date || "" : "";
  const time = row.values?.Time || "";
  return [date, [timeLabel, time].filter(Boolean).join(": ")].filter(Boolean).join("\n");
}

function testCellPdfValue(record, section, row, column, index) {
  if (index === 0) return firstTestColumnPdfValue(record, section, row, column);
  if (row.group && (column === "Checked" || column === "Tick")) return "";
  if (column === "Checked" || column === "Tick") {
    const isChecked = checkedPdfValue(row.values?.[column]);
    if (record.documentNumber === "PI-TRF-208" && !isChecked) return "";
    return checkedPdfValue(isChecked);
  }
  return row.values?.[column] || "";
}

function renderSurfacePreparationMethodPdf(doc, section, contentWidth) {
  renderTickGridPdf(doc, {
    ...section,
    rows: (section.rows || []).map(row => ({
      ...row,
      values: { Tick: row.values?.Tick }
    }))
  }, contentWidth);
  const firstRow = (section.rows || []).find(row => !row.group) || {};
  doc.table({
    columns: [
      { label: "Substrate", width: contentWidth * 0.28 },
      { label: "Other Substrate", width: contentWidth * 0.36 },
      { label: "Oil & Grease Contamination", width: contentWidth * 0.36 }
    ],
    rows: [[
      firstRow.values?.Substrate || "",
      firstRow.values?.["Other Substrate"] || "",
      firstRow.values?.["Oil & Grease Contamination"] || ""
    ]],
    fontSize: 8
  });
}

function renderTickGridPdf(doc, section, contentWidth, options = {}) {
  const rows = (section.rows || []).filter(row => !row.group);
  const columnsPerRow = 3;
  const gap = 8;
  const cellWidth = (contentWidth - gap * (columnsPerRow - 1)) / columnsPerRow;
  const cellHeight = 24;
  rows.forEach((row, index) => {
    if (index % columnsPerRow === 0) doc.ensure(cellHeight + 6);
    const col = index % columnsPerRow;
    const x = doc.margin + col * (cellWidth + gap);
    const y = doc.y - cellHeight;
    doc.rect(x, y, cellWidth, cellHeight, { stroke: [0.72, 0.76, 0.8], fill: [1, 1, 1] });
    doc.text(row.label || "", x + 6, y + cellHeight - 15, { size: 7.5 });
    const isChecked = checkedPdfValue(row.values?.Tick);
    if (isChecked || !options.hideUnticked) {
      doc.checkbox(x + cellWidth - 18, y + 7, checkedPdfValue(isChecked));
    }
    if (col === columnsPerRow - 1 || index === rows.length - 1) doc.y -= cellHeight + 6;
  });
}

function buildPdfBuffer(objects, catalogId) {
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "utf8");
}

function loadLogoImage() {
  if (!fs.existsSync(LOGO_PATH)) return null;
  try {
    return decodePngForPdf(fs.readFileSync(LOGO_PATH));
  } catch (error) {
    console.warn(`Unable to load logo image: ${error.message}`);
    return null;
  }
}

function decodePngForPdf(buffer) {
  const signature = buffer.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a") throw new Error("Logo is not a PNG file");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || ![2, 6].includes(colorType)) {
    throw new Error(`Unsupported PNG format: bit depth ${bitDepth}, color type ${colorType}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const raw = Buffer.alloc(height * stride);
  let source = 0;
  for (let y = 0; y < height; y++) {
    const filter = inflated[source++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const value = inflated[source++];
      const left = x >= channels ? raw[rowStart + x - channels] : 0;
      const up = y > 0 ? raw[rowStart - stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? raw[rowStart - stride + x - channels] : 0;
      raw[rowStart + x] = (value + pngFilterValue(filter, left, up, upLeft)) & 255;
    }
  }
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0, j = 0; i < raw.length; i += channels, j += 3) {
    const alpha = channels === 4 ? raw[i + 3] / 255 : 1;
    rgb[j] = Math.round(raw[i] * alpha + 255 * (1 - alpha));
    rgb[j + 1] = Math.round(raw[i + 1] * alpha + 255 * (1 - alpha));
    rgb[j + 2] = Math.round(raw[i + 2] * alpha + 255 * (1 - alpha));
  }
  return { width, height, hex: rgb.toString("hex").toUpperCase() + ">" };
}

function decodePngDataUrlForPdf(dataUrl) {
  const match = String(dataUrl || "").match(/^data:image\/png;base64,(.+)$/i);
  if (!match) return null;
  return decodePngForPdf(Buffer.from(match[1], "base64"));
}

function pngFilterValue(filter, left, up, upLeft) {
  if (filter === 0) return 0;
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return Math.floor((left + up) / 2);
  if (filter === 4) return paethPredictor(left, up, upLeft);
  throw new Error(`Unsupported PNG filter ${filter}`);
}

function paethPredictor(left, up, upLeft) {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) return left;
  if (pb <= pc) return up;
  return upLeft;
}

function projectInformationRows(record) {
  const project = record.project || {};
  const cf = record.customFields || {};
  return [
    ["Project Name", cf.projectName || project.projectName || project.projectNumber || ""],
    ["Customer / Client", cf.customer || project.clientName || ""],
    ["Order Ref No.", cf.orderRefNo || project.orderRefNo || project.purchaseOrder || ""],
    ["Plummers Job No.", cf.plummersJobNo || project.plummersJobNo || ""],
    ["Plummers Document No.", cf.plummersDocNo || project.plummersDocNo || record.documentNumber || ""],
    ["Customer Document No.", cf.customerDocNo || project.customerDocNo || ""],
    ["Equipment Description", cf.equipmentDescription || project.equipmentDescription || project.equipmentName || ""],
    ["Switchboard / MCC Number", cf.switchboardNumber || project.switchboardNumber || ""],
    ["Date", record.fields?.inspectionDate || ""],
    ["Location", project.location || ""]
  ];
}

function plummersJobNo(record) {
  return String(record.customFields?.plummersJobNo || record.project?.plummersJobNo || "").trim();
}

function headerInformation(record) {
  const rows = Object.fromEntries(projectInformationRows(record).map(row => [row[0], row[1]]));
  return {
    projectName: rows["Project Name"] || "",
    customer: rows["Customer / Client"] || "",
    orderRefNo: rows["Order Ref No."] || "",
    plummersJobNo: rows["Plummers Job No."] || "",
    plummersDocNo: rows["Plummers Document No."] || "",
    customerDocNo: rows["Customer Document No."] || ""
  };
}

function buildTestTableColumns(columnNames, width, columnWidths = null) {
  if (columnWidths) {
    const weights = columnNames.map(name => Number(columnWidths[name] || 0));
    const total = weights.reduce((sum, value) => sum + value, 0);
    if (total > 0) {
      return columnNames.map((name, index) => ({
        label: name,
        width: width * (weights[index] || 1) / total,
        align: name === "Result" || name === "Checked" || name === "Tick" ? "center" : "left",
        checkbox: name === "Checked" || name === "Tick"
      }));
    }
  }
  if (columnNames.length >= 8) {
    const normalized = columnNames.map(name => String(name || "").toLowerCase());
    if (normalized.includes("description") && normalized.includes("result")) {
      const preferred = {
        "function sheet no": 0.10,
        "description": 0.23,
        "tier / module no": 0.10,
        "kw": 0.065,
        "a": 0.065,
        "size": 0.065,
        "module layout & schematic": 0.16,
        "rev": 0.06,
        "with rlmu": 0.075,
        "result": 0.075,
        "comments": 0.10
      };
      const weights = columnNames.map(name => preferred[String(name || "").toLowerCase()] || 0.08);
      const total = weights.reduce((sum, value) => sum + value, 0);
      return columnNames.map((name, index) => ({
        label: name,
        width: width * weights[index] / total,
        align: ["result", "with rlmu", "checked", "tick"].includes(String(name || "").toLowerCase()) ? "center" : "left",
        checkbox: ["checked", "tick"].includes(String(name || "").toLowerCase())
      }));
    }
    return columnNames.map((name, index) => ({
      label: name,
      width: index === 0 ? Math.min(126, width * 0.18) : (width - Math.min(126, width * 0.18)) / (columnNames.length - 1),
      align: name === "Result" || name === "Checked" || name === "Tick" ? "center" : "left",
      checkbox: name === "Checked" || name === "Tick"
    }));
  }
  return columnNames.map((name, index) => ({
    label: name,
    width: index === 0 ? width * 0.32 : (width * 0.68) / (columnNames.length - 1),
    align: name === "Result" || name === "Checked" || name === "Tick" ? "center" : "left",
    checkbox: name === "Checked" || name === "Tick"
  }));
}

function checkedPdfValue(value) {
  if (value === true) return true;
  return ["true", "checked", "yes", "on", "pass"].includes(String(value || "").trim().toLowerCase());
}

function makePackagePdf(records, compiledBy, options = {}) {
  const itpHeader = options.itp ? itpProjectRecord(options.itp.project || {}, options.itp) : null;
  const first = records[0] || itpHeader || {};
  const jobNo = plummersJobNo(first) || options.itp?.plummersJobNo || "";
  const packageTitle = options.blankApproval ? "Blank ITR Package - Client Approval" : options.review ? "ITR Package - For Client Review Only" : "ITR Package";
  const doc = createPdfDocument({ title: packageTitle, documentNumber: `JOB-${jobNo || "PACKAGE"}`, revision: "" });
  const contentWidth = doc.width - doc.margin * 2;
  doc.currentHeader = {
    ...first,
    title: packageTitle,
    documentNumber: `JOB-${jobNo || "PACKAGE"}`,
    revision: "",
    hideHeaderDocumentMeta: true
  };
  doc.addPage();
  doc.sectionTitle(options.blankApproval ? "Blank ITR Package for Client Approval" : options.review ? "Client Review Package" : "Final ITR Package");
  doc.table({
    columns: [
      { label: "Plummers Job No.", width: contentWidth * 0.18 },
      { label: "Package Status", width: contentWidth * 0.30 },
      { label: "Compiled By", width: contentWidth * 0.24 },
      { label: "Export Date", width: contentWidth * 0.28 }
    ],
    rows: [[jobNo || "", options.status || (options.blankApproval ? "For Client Template Approval" : options.review ? "For Client Review Only" : "Final Signed Package"), compiledBy || "", new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })]],
    fontSize: 8
  });
  if (options.blankApproval) {
    doc.sectionTitle("Blank ITR Package Status");
    doc.note("BLANK ITR PACKAGE — Issued for client review and approval of ITR format/template only. No inspection or test results have been completed.");
  }
  if (options.review) {
    doc.note("FOR CLIENT REVIEW ONLY - This preview package is provided for review and comment. Final client sign-off has not been applied.");
  }
  if (options.clientName || options.clientCompany) {
    doc.table({
      columns: [
        { label: "Client", width: contentWidth * 0.26 },
        { label: "Company", width: contentWidth * 0.26 },
        { label: "Review Comments", width: contentWidth * 0.48 }
      ],
      rows: [[options.clientName || "", options.clientCompany || "", options.comments || ""]],
      fontSize: 8
    });
  }
  doc.sectionTitle("ITR Index");
  const indexItems = [
    ...records,
    ...(options.itp && !records.some(record => record.documentNumber === options.itp.documentNumber) ? [{
      documentNumber: options.itp.documentNumber,
      title: options.itp.title || "Inspection and Test Plan",
      category: options.itp.category || options.itp.project?.category || "",
      revision: options.itp.revision || "",
      status: options.itp.status || "",
      isItp: true
    }] : [])
  ];
  doc.table({
    columns: [
      { label: "Item", width: contentWidth * 0.06, align: "center" },
      { label: "ITR Document No.", width: contentWidth * 0.16 },
      { label: "ITR Title", width: contentWidth * 0.31 },
      { label: "Category", width: contentWidth * 0.14 },
      { label: "Revision", width: contentWidth * 0.08, align: "center" },
      { label: "Status", width: contentWidth * 0.16 },
      { label: "Included", width: contentWidth * 0.09, align: "center" }
    ],
    rows: indexItems.map((record, index) => [
      String(index + 1),
      record.documentNumber || "",
      record.title || "",
      record.category || "",
      record.revision || "",
      record.status || "",
      "Yes"
    ]),
    fontSize: 8
  });

  if (options.itp) {
    doc.currentHeader = itpProjectRecord(options.itp.project || first.project || {}, options.itp);
    doc.addPage();
    renderItpPdfSections(doc, options.itp, {
      title: options.blankApproval ? "Generated ITP for Blank ITR Approval" : "Inspection and Test Plan",
      signOff: true
    });
  }

  records.forEach(record => {
    doc.currentHeader = record;
    doc.addPage();
    renderRecordPdfBody(doc, record);
  });

  doc.footer(`Package exported ${new Date().toLocaleString("en-AU", { timeZone: "Australia/Perth" })}`);
  const { objects, catalogId } = doc.finish();
  return buildPdfBuffer(objects, catalogId);
}

function createPdfDocument(meta) {
  const logo = loadLogoImage();
  const doc = {
    width: 842,
    height: 595,
    margin: 32,
    y: 0,
    pageNumber: 0,
    currentHeader: null,
    objects: [],
    pages: [],
    ops: [],
    fontRegularId: null,
    fontBoldId: null,
    logoId: null,
    imageIds: {},
    logo,
    addObject(content) {
      this.objects.push(content);
      return this.objects.length;
    },
    addPage() {
      if (this.ops.length) this.closePage();
      this.pageNumber += 1;
      this.ops = [];
      this.y = this.height - this.margin;
      this.header(this.currentHeader || meta);
    },
    closePage() {
      const content = this.ops.join("\n");
      const streamId = this.addObject(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
      const xObjects = [];
      if (this.logoId) xObjects.push(`/Logo ${this.logoId} 0 R`);
      Object.entries(this.imageIds || {}).forEach(([name, id]) => xObjects.push(`/${name} ${id} 0 R`));
      const xObject = xObjects.length ? `/XObject << ${xObjects.join(" ")} >>` : "";
      const pageId = this.addObject(`<< /Type /Page /Parent 0 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Resources << /Font << /F1 ${this.fontRegularId} 0 R /F2 ${this.fontBoldId} 0 R >> ${xObject} >> /Contents ${streamId} 0 R >>`);
      this.pages.push(pageId);
      this.ops = [];
    },
    ensure(space) {
      if (!this.pageNumber) this.addPage();
      if (this.y - space < this.margin + 24) this.addPage();
    },
    color(rgb) {
      const [r, g, b] = rgb;
      this.ops.push(`${r} ${g} ${b} rg`, `${r} ${g} ${b} RG`);
    },
    rect(x, y, w, h, options = {}) {
      if (options.fill) {
        this.color(options.fill);
        this.ops.push(`${x} ${y} ${w} ${h} re f`);
      }
      if (options.stroke !== false) {
        this.color(options.stroke || [0.72, 0.76, 0.8]);
        this.ops.push(`${x} ${y} ${w} ${h} re S`);
      }
    },
    text(text, x, y, options = {}) {
      const size = options.size || 9;
      const font = options.bold ? "F2" : "F1";
      const rgb = options.color || [0.08, 0.11, 0.16];
      this.color(rgb);
      this.ops.push(`BT /${font} ${size} Tf ${x} ${y} Td (${escapePdf(text)}) Tj ET`);
    },
    line(x1, y1, x2, y2, rgb = [0.72, 0.76, 0.8]) {
      this.color(rgb);
      this.ops.push(`${x1} ${y1} m ${x2} ${y2} l S`);
    },
    checkbox(x, y, checked) {
      this.rect(x, y, 10, 10, { stroke: [0.08, 0.11, 0.16] });
      if (checked) {
        this.line(x + 2, y + 5, x + 4.5, y + 2.5, [0.08, 0.11, 0.16]);
        this.line(x + 4.5, y + 2.5, x + 8.5, y + 8.5, [0.08, 0.11, 0.16]);
      }
    },
    image(x, y, w, h) {
      if (!this.logoId) return false;
      this.ops.push(`q ${w} 0 0 ${h} ${x} ${y} cm /Logo Do Q`);
      return true;
    },
    dataImage(dataUrl, x, y, w, h) {
      try {
        const key = `Img${crypto.createHash("sha1").update(String(dataUrl)).digest("hex").slice(0, 12)}`;
        if (!this.imageIds[key]) {
          const image = decodePngDataUrlForPdf(dataUrl);
          if (!image) return false;
          this.imageIds[key] = this.addObject(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${Buffer.byteLength(image.hex)} >>\nstream\n${image.hex}\nendstream`);
        }
        this.ops.push(`q ${w} 0 0 ${h} ${x} ${y} cm /${key} Do Q`);
        return true;
      } catch {
        return false;
      }
    },
    header(recordOrMeta) {
      this.currentHeader = recordOrMeta;
      if (!this.pageNumber) {
        this.pageNumber = 1;
        this.y = this.height - this.margin;
      }
      const docNo = recordOrMeta.documentNumber || meta.documentNumber || "";
      const rev = recordOrMeta.revision || meta.revision || "";
      const title = recordOrMeta.title || meta.title || "";
      const documentTitle = recordOrMeta.documentTitle || meta.documentTitle || "Inspection and Test Record";
      const itemTitleLabel = recordOrMeta.itemTitleLabel || "ITR Title:";
      const info = headerInformation(recordOrMeta);
      const x = this.margin;
      const w = this.width - this.margin * 2;
      const top = this.y;
      const h = 86;
      const blue = [0, 0.49, 0.74];
      this.rect(x, top - h, w, h, { fill: [1, 1, 1], stroke: [0.55, 0.62, 0.68] });
      this.line(x, top, x + w, top, blue);
      this.line(x, top - h, x + w, top - h, blue);

      if (!this.image(x + 8, top - 68, 248, 60)) {
        this.rect(x + 8, top - 72, 58, 58, { fill: blue, stroke: blue });
        this.text("Pi", x + 17, top - 53, { bold: true, size: 32, color: [1, 1, 1] });
        this.text("PLUMMERS", x + 76, top - 33, { size: 24, color: blue });
        this.text("INDUSTRIES", x + 76, top - 58, { size: 24, color: blue });
        this.text("PTY", x + 286, top - 44, { bold: true, size: 8, color: blue });
        this.text("LTD", x + 286, top - 58, { bold: true, size: 8, color: blue });
      }

      const infoX = x + 388;
      const labelW = 92;
      const valueW = w - 388 - labelW - 8;
      const rowH = 10.5;
      const rows = [
        ["Project Name:", info.projectName],
        ["Customer:", info.customer],
        ["Order Ref No:", info.orderRefNo],
        ["Plummers Job No:", info.plummersJobNo],
        ["Plummers Doc No:", info.plummersDocNo],
        ["Customer Doc No:", info.customerDocNo]
      ];
      rows.forEach((row, index) => {
        const ry = top - 11 - index * rowH;
        this.text(row[0], infoX, ry, { bold: true, size: 7.2 });
        this.text(row[1], infoX + labelW, ry, { bold: true, size: 7.2 });
      });

      const docY = top - 74;
      this.text("Document Title:", infoX, docY, { bold: true, size: 7.2 });
      this.text(fitPdfLine(documentTitle, 156, 7.2), infoX + 92, docY, { bold: true, size: 7.2 });
      this.text(itemTitleLabel, infoX + 252, docY, { bold: true, size: 7.2 });
      wrapByWidth(title, x + w - 8 - (infoX + 306), 6.4).slice(0, 2).forEach((line, index) => {
        this.text(line, infoX + 306, docY - index * 7.2, { size: 6.4 });
      });
      if (!recordOrMeta.hideHeaderDocumentMeta) {
        this.text("Doc No:", x + 8, top - 82, { bold: true, size: 7.2 });
        this.text(docNo, x + 58, top - 82, { size: 7.2 });
        this.text("Rev:", x + 170, top - 82, { bold: true, size: 7.2 });
        this.text(rev, x + 198, top - 82, { size: 7.2 });
        this.text(`Page ${this.pageNumber}`, x + 246, top - 82, { size: 7.2 });
      }
      this.y = top - h - 16;
    },
    sectionTitle(title) {
      this.ensure(68);
      const x = this.margin;
      const w = this.width - this.margin * 2;
      this.rect(x, this.y - 18, w, 18, { fill: [0.72, 0.88, 0.96], stroke: [0.27, 0.58, 0.72] });
      this.text(title, x + 7, this.y - 12, { bold: true, size: 8.5, color: [0.04, 0.23, 0.34] });
      this.y -= 24;
    },
    note(text) {
      const lines = wrapByWidth(text, this.width - this.margin * 2 - 12, 8);
      const h = Math.max(20, lines.length * 10 + 8);
      this.ensure(h + 4);
      this.rect(this.margin, this.y - h, this.width - this.margin * 2, h, { fill: [0.96, 0.98, 0.99], stroke: [0.72, 0.76, 0.8] });
      lines.forEach((line, index) => this.text(line, this.margin + 6, this.y - 13 - index * 10, { size: 8 }));
      this.y -= h + 8;
    },
    keyValueGrid(rows) {
      const colW = (this.width - this.margin * 2) / 3;
      const pairs = rows.filter(row => row[0]);
      for (let i = 0; i < pairs.length; i += 3) {
        this.ensure(26);
        const y = this.y - 24;
        for (let j = 0; j < 3; j++) {
          const row = pairs[i + j];
          if (!row) continue;
          const x = this.margin + j * colW;
          this.rect(x, y, colW, 24, { stroke: [0.72, 0.76, 0.8] });
          this.text(row[0], x + 5, y + 14, { bold: true, size: 7, color: [0.35, 0.4, 0.46] });
          this.text(row[1], x + 5, y + 5, { size: 8 });
        }
        this.y -= 24;
      }
      this.y -= 8;
    },
    table({ columns, rows, fontSize = 8 }) {
      const x0 = this.margin;
      const headerHeight = Math.max(22, ...columns.map(col => wrapByWidth(col.label, col.width - 8, 7.2).slice(0, 3).length * 8 + 8));
      const drawHeader = () => {
        this.ensure(headerHeight + 8);
        let x = x0;
        for (const col of columns) {
          this.rect(x, this.y - headerHeight, col.width, headerHeight, { fill: [0.9, 0.94, 0.96], stroke: [0.55, 0.62, 0.68] });
          wrapByWidth(col.label, col.width - 8, 7.2).slice(0, 3).forEach((line, index) => {
            this.text(line, x + 4, this.y - 9 - index * 8, { bold: true, size: 7.2 });
          });
          x += col.width;
        }
        this.y -= headerHeight;
      };
      drawHeader();
      for (const row of rows) {
        const wrapped = row.map((cell, index) => columns[index].checkbox ? [""] : wrapByWidth(cell, columns[index].width - 8, fontSize));
        const rowHeight = Math.max(20, ...wrapped.map(lines => lines.length * (fontSize + 2) + 8));
        if (this.y - rowHeight < this.margin + 24) {
          this.addPage();
          drawHeader();
        }
        let x = x0;
        for (let i = 0; i < columns.length; i++) {
          const col = columns[i];
          this.rect(x, this.y - rowHeight, col.width, rowHeight, { stroke: [0.72, 0.76, 0.8] });
          if (col.checkbox) {
            if (row[i] !== "") this.checkbox(x + col.width / 2 - 5, this.y - rowHeight / 2 - 5, Boolean(row[i]));
          } else {
            const lines = wrapped[i];
            const textX = col.align === "center" ? x + 4 : x + 4;
            lines.forEach((line, index) => {
              this.text(line, textX, this.y - 11 - index * (fontSize + 2), { size: fontSize });
            });
          }
          x += col.width;
        }
        this.y -= rowHeight;
      }
      this.y -= 10;
    },
    signOffTable(signOff) {
      const contentWidth = this.width - this.margin * 2;
      const columns = [
        { label: "Role", width: contentWidth * 0.22 },
        { label: "Signature", width: contentWidth * 0.30 },
        { label: "Name", width: contentWidth * 0.28 },
        { label: "Date", width: contentWidth * 0.20 }
      ];
      const entries = ["testedBy", "qaApprovedBy", "projectController", "clientWitness"].map(key => signOff[key] || defaultSignOff()[key]);
      const headerHeight = 22;
      const rowHeight = 38;
      this.ensure(headerHeight + entries.length * rowHeight + 12);
      let x = this.margin;
      for (const col of columns) {
        this.rect(x, this.y - headerHeight, col.width, headerHeight, { fill: [0.9, 0.94, 0.96], stroke: [0.55, 0.62, 0.68] });
        this.text(col.label, x + 4, this.y - 13, { bold: true, size: 7.2 });
        x += col.width;
      }
      this.y -= headerHeight;
      for (const item of entries) {
        if (this.y - rowHeight < this.margin + 24) this.addPage();
        x = this.margin;
        const values = [item.role || "", "", item.name || "", item.signedDate || ""];
        for (let i = 0; i < columns.length; i++) {
          const col = columns[i];
          this.rect(x, this.y - rowHeight, col.width, rowHeight, { stroke: [0.72, 0.76, 0.8] });
          if (i === 1 && item.signatureImageSnapshot) {
            const imgW = Math.min(col.width - 16, 120);
            const imgH = 22;
            const imgX = x + (col.width - imgW) / 2;
            const imgY = this.y - 28;
            if (!this.dataImage(item.signatureImageSnapshot, imgX, imgY, imgW, imgH)) {
              this.text("Signature image attached", x + 4, this.y - 20, { size: 7 });
            }
            if (item.appliedAt) this.text(`Applied ${String(item.appliedAt).slice(0, 10)}`, x + 4, this.y - 34, { size: 6, color: [0.35, 0.4, 0.46] });
          } else {
            wrapByWidth(values[i], col.width - 8, 7.2).slice(0, 3).forEach((line, index) => {
              this.text(line, x + 4, this.y - 13 - index * 9, { size: 7.2 });
            });
          }
          x += col.width;
        }
        this.y -= rowHeight;
      }
      this.y -= 10;
    },
    footer(text) {
      if (!this.pageNumber) return;
      this.text(text, this.margin, 16, { size: 7, color: [0.35, 0.4, 0.46] });
    },
    finish() {
      if (this.ops.length) this.closePage();
      const pagesId = this.addObject(`<< /Type /Pages /Kids [${this.pages.map(id => `${id} 0 R`).join(" ")}] /Count ${this.pages.length} >>`);
      for (const pageId of this.pages) {
        this.objects[pageId - 1] = this.objects[pageId - 1].replace("/Parent 0 0 R", `/Parent ${pagesId} 0 R`);
      }
      const catalogId = this.addObject(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
      return { objects: this.objects, catalogId };
    }
  };
  doc.fontRegularId = doc.addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  doc.fontBoldId = doc.addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  if (doc.logo) {
    doc.logoId = doc.addObject(`<< /Type /XObject /Subtype /Image /Width ${doc.logo.width} /Height ${doc.logo.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${Buffer.byteLength(doc.logo.hex)} >>\nstream\n${doc.logo.hex}\nendstream`);
  }
  return doc;
}

function wrapByWidth(text, width, fontSize) {
  const maxChars = Math.max(6, Math.floor(width / (fontSize * 0.68)));
  return wrapText(text, maxChars);
}

async function handleApi(req, res, pathname) {
  const db = readDb();
  const method = req.method;

  if (pathname === "/api/login" && method === "POST") {
    const body = await readBody(req);
    const user = db.users.find(item => item.email.toLowerCase() === String(body.email || "").toLowerCase() && verifyPassword(body.password, item.passwordHash || item.password));
    if (!user) return send(res, 401, { error: "Invalid email or password" });
    if (user.status === "Inactive" || user.active === false) return send(res, 403, { error: "User account is inactive" });
    user.lastLogin = new Date().toISOString();
    audit(db, user, "Logged in", "user", user.id, user.email);
    writeDb(db);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, { userId: user.id, createdAt: Date.now() });
    return send(res, 200, { token, user: safeUser(user), permissions: roles[user.role] || [] });
  }

  const user = currentUser(req, db);
  if (!user) return send(res, 401, { error: "Authentication required" });

  if (pathname === "/api/me") {
    return send(res, 200, { user: safeUser(user), permissions: roles[user.role] || [] });
  }

  if (pathname === "/api/role-permissions" && method === "GET") {
    if (!hasPage(user, "users")) return pageDenied(res);
    return send(res, 200, db.rolePermissions || normalizeRolePermissionsConfig());
  }

  if (pathname === "/api/role-permissions" && method === "PUT") {
    if (!has(user, "users:manage")) return send(res, 403, { error: "Admin user management access required" });
    const body = await readBody(req);
    const nextConfig = normalizeRolePermissionsConfig(body.rolePermissions || body);
    nextConfig.Admin.pages = [...new Set([...(nextConfig.Admin.pages || []), "users"])];
    nextConfig.Admin.permissions = [...new Set([...(nextConfig.Admin.permissions || []), "users:manage", "view"])];
    db.rolePermissions = nextConfig;
  activeRolePermissions = db.rolePermissions;
  roles = buildRoles(activeRolePermissions);
    audit(db, user, "Updated role management matrix", "rolePermissions", "matrix", "Role permission matrix updated");
    writeDb(db);
    return send(res, 200, db.rolePermissions);
  }

  if (pathname === "/api/dashboard") {
    if (!hasPage(user, "dashboard")) return pageDenied(res);
    const visibleRecords = (db.records || []).filter(record => userCanAccessRecord(db, user, record));
    const counts = {
      projects: db.projects.length,
      records: visibleRecords.length,
      draft: visibleRecords.filter(item => item.status === "Draft").length,
      submitted: visibleRecords.filter(item => item.status === "Ongoing").length,
      approved: visibleRecords.filter(item => item.status === "Project Controller Approved").length
    };
    return send(res, 200, { counts, audit: db.audit || [] });
  }

  if (pathname === "/api/users" && method === "GET") {
    if (!hasPage(user, "users")) return pageDenied(res);
    return send(res, 200, enrichedUsers(db));
  }

  if ((pathname === "/api/users" || pathname === "/api/users/create") && method === "POST") {
    if (!has(user, "users:manage")) return send(res, 403, { error: "Admin user management access required" });
    const body = await readBody(req);
    try {
      if (!body.password) throw new Error("Password is required for a new user");
      const draft = userFromBody(body, {});
      if (db.users.some(item => item.email.toLowerCase() === draft.email.toLowerCase())) {
        throw new Error("A user with this email already exists");
      }
      const created = {
        id: crypto.randomUUID(),
        ...draft,
        passwordHash: hashPassword(body.password),
        createdAt: new Date().toISOString(),
        lastLogin: ""
      };
      db.users.unshift(created);
      upsertUserSignature(db, created, body, user);
      audit(db, user, "Created user", "user", created.id, `${created.name} (${created.role})`);
      writeDb(db);
      return send(res, 201, enrichedUsers(db).find(item => item.id === created.id));
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  const userMatch = pathname.match(/^\/api\/users\/([^/]+)$/);
  if (userMatch && method === "PUT") {
    if (!has(user, "users:manage")) return send(res, 403, { error: "Admin user management access required" });
    const target = db.users.find(item => item.id === userMatch[1]);
    if (!target) return send(res, 404, { error: "User not found" });
    const body = await readBody(req);
    try {
      const next = userFromBody(body, target);
      const changingOwnAdmin = target.id === user.id && target.role === "Admin";
      if (changingOwnAdmin && (next.status === "Inactive" || next.role !== "Admin")) {
        throw new Error("You cannot deactivate or remove the role from your own Admin account");
      }
      if (db.users.some(item => item.id !== target.id && item.email.toLowerCase() === next.email.toLowerCase())) {
        throw new Error("A user with this email already exists");
      }
      Object.assign(target, next);
      if (body.password) {
        target.passwordHash = hashPassword(body.password);
        delete target.password;
      }
      upsertUserSignature(db, target, body, user);
      audit(db, user, "Edited user", "user", target.id, `${target.name} (${target.role})`);
      writeDb(db);
      return send(res, 200, enrichedUsers(db).find(item => item.id === target.id));
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  if (userMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (!has(user, "users:manage")) return send(res, 403, { error: "Admin user management access required" });
    const targetIndex = db.users.findIndex(item => item.id === userMatch[1]);
    if (targetIndex === -1) return send(res, 404, { error: "User not found" });
    const target = db.users[targetIndex];
    if (target.id === user.id && target.role === "Admin") {
      return send(res, 400, { error: "You cannot deactivate your own Admin account" });
    }
    if (target.status === "Inactive" || target.active === false) {
      db.users.splice(targetIndex, 1);
      audit(db, user, "Deleted user", "user", target.id, `${target.name} (${target.email})`);
      writeDb(db);
      return send(res, 200, { deletedUserId: target.id });
    }
    target.status = "Inactive";
    target.active = false;
    target.updatedAt = new Date().toISOString();
    audit(db, user, "Deactivated user", "user", target.id, `${target.name} (${target.email})`);
    writeDb(db);
    return send(res, 200, enrichedUsers(db).find(item => item.id === target.id));
  }

  if (pathname === "/api/projects" && method === "GET") {
    if (!hasPage(user, "projects") && !hasPage(user, "records")) return pageDenied(res);
    return send(res, 200, db.projects.filter(project => userCanAccessProject(user, project)));
  }

  if (pathname === "/api/projects" && method === "POST") {
    if (!has(user, "project:write")) return send(res, 403, { error: "Project write access required" });
    const body = await readBody(req);
    if (!validCategory(body.category)) return send(res, 400, { error: "A valid project category is required" });
    const project = {
      id: crypto.randomUUID(),
      category: body.category,
      projectNumber: String(body.projectNumber || body.plummersJobNo || "").trim(),
      projectName: String(body.projectName || body.projectNumber || "").trim(),
      clientName: body.clientName,
      orderRefNo: body.orderRefNo || body.purchaseOrder || "",
      purchaseOrder: body.orderRefNo || body.purchaseOrder || "",
      plummersJobNo: String(body.plummersJobNo || "").trim(),
      plummersDocNo: body.plummersDocNo || "",
      customerDocNo: body.customerDocNo || "",
      equipmentDescription: body.equipmentDescription || body.equipmentName || "",
      switchboardNumber: body.switchboardNumber || "",
      projectController: body.projectController || "",
      equipmentName: body.equipmentDescription || body.equipmentName || "",
      location: body.location || "",
      drawingList: body.drawingList || "",
      specifications: body.specifications || "",
      requiredItrList: body.requiredItrList || [],
      createdAt: new Date().toISOString()
    };
    if (!userCanAccessProject(user, project)) return accessDenied(res);
    db.projects.unshift(project);
    audit(db, user, "Created project", "project", project.id, project.projectNumber);
    writeDb(db);
    return send(res, 201, project);
  }

  const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch && method === "PUT") {
    if (!has(user, "project:write")) return send(res, 403, { error: "Project write access required" });
    const project = db.projects.find(item => item.id === projectMatch[1]);
    if (!project) return send(res, 404, { error: "Project not found" });
    if (!userCanAccessProject(user, project)) return accessDenied(res);
    const body = await readBody(req);
    if (!validCategory(body.category)) return send(res, 400, { error: "A valid project category is required" });
    const nextProject = {
      ...project,
      category: body.category,
      projectNumber: String(body.projectNumber || body.plummersJobNo || "").trim(),
      projectName: String(body.projectName || body.projectNumber || "").trim(),
      clientName: body.clientName,
      orderRefNo: body.orderRefNo || body.purchaseOrder || "",
      purchaseOrder: body.orderRefNo || body.purchaseOrder || "",
      plummersJobNo: String(body.plummersJobNo || "").trim(),
      plummersDocNo: body.plummersDocNo || "",
      customerDocNo: body.customerDocNo || "",
      equipmentDescription: body.equipmentDescription || body.equipmentName || "",
      switchboardNumber: body.switchboardNumber || "",
      projectController: body.projectController || "",
      equipmentName: body.equipmentDescription || body.equipmentName || "",
      location: body.location || project.location || "",
      drawingList: body.drawingList || "",
      specifications: body.specifications || "",
      requiredItrList: body.requiredItrList || project.requiredItrList || [],
      updatedAt: new Date().toISOString()
    };
    if (!userCanAccessProject(user, nextProject)) return accessDenied(res);
    Object.assign(project, nextProject);
    audit(db, user, "Updated project", "project", project.id, project.projectNumber);
    writeDb(db);
    return send(res, 200, project);
  }

  if (projectMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (user.role !== "Admin") return send(res, 403, { error: "Only Admin can delete projects" });
    const projectIndex = db.projects.findIndex(item => item.id === projectMatch[1]);
    if (projectIndex === -1) return send(res, 404, { error: "Project not found" });
    const [project] = db.projects.splice(projectIndex, 1);
    const linkedRecords = db.records.filter(record => record.projectId === project.id);
    db.records = db.records.filter(record => record.projectId !== project.id);
    audit(db, user, "Deleted project", "project", project.id, `${project.projectNumber} (${linkedRecords.length} linked ITR record${linkedRecords.length === 1 ? "" : "s"} deleted)`);
    for (const record of linkedRecords) {
      audit(db, user, "Deleted linked ITR record", "record", record.id, `${record.documentNumber} ${record.title}`);
    }
    writeDb(db);
    return send(res, 200, { deletedProjectId: project.id, deletedRecordCount: linkedRecords.length });
  }

  const projectItpMatch = pathname.match(/^\/api\/projects\/([^/]+)\/itp$/);
  if (projectItpMatch && method === "POST") {
    if (!has(user, "itp:write")) return send(res, 403, { error: "ITP create access required" });
    const body = await readBody(req);
    const project = db.projects.find(item => item.id === projectItpMatch[1]);
    if (!project) return send(res, 404, { error: "Project not found" });
    if (!userCanAccessProject(user, project)) return accessDenied(res);
    const templateIds = Array.isArray(body.templateIds) ? body.templateIds : null;
    if (templateIds?.length) {
      const templates = templateIds.map(id => db.templates.find(template => template.id === id)).filter(Boolean);
      if (templates.length !== templateIds.length) return send(res, 400, { error: "One or more selected templates could not be found" });
      if (templates.some(template => template.category !== project.category)) {
        return send(res, 400, { error: "Selected templates must match the selected project category" });
      }
    }
    const existed = (db.itps || []).some(item => item.projectId === project.id);
    const itp = upsertItpForProject(db, project, user, templateIds);
    if (!existed) db.itps.unshift(itp);
    audit(db, user, existed ? "Updated existing ITP" : "Generated ITP", "itp", itp.id, `${itp.documentNumber} for Job ${itp.plummersJobNo}`);
    writeDb(db);
    return send(res, 201, enrichItp(db, itp));
  }

  if (pathname === "/api/itps" && method === "GET") {
    if (!hasPage(user, "projects") && !hasPage(user, "records")) return pageDenied(res);
    const visible = (db.itps || []).filter(itp => userCanAccessItp(db, user, itp)).map(itp => enrichItp(db, itp));
    return send(res, 200, visible);
  }

  const itpMatch = pathname.match(/^\/api\/itps\/([^/]+)$/);
  if (itpMatch && method === "PUT") {
    const itp = db.itps.find(item => item.id === itpMatch[1]);
    if (!itp) return send(res, 404, { error: "ITP not found" });
    if (!userCanAccessItp(db, user, itp)) return accessDenied(res);
    const body = await readBody(req);
    const nextStatus = String(body.status || itp.status || "Draft").trim();
    if (!["Draft", "Ongoing", "Done", "Under Review", "Approved", "Issued to Client", "Superseded"].includes(nextStatus)) {
      return send(res, 400, { error: "Select a valid ITP status" });
    }
    if (!canUpdateItp(user, itp.status, nextStatus)) {
      return send(res, 403, { error: "Your role cannot update the ITP to this status" });
    }
    if (!has(user, "itp:write") && !clientCanSignItp(user, itp.status, nextStatus) && nextStatus === itp.status) {
      return send(res, 403, { error: "ITP edit access required" });
    }
    Object.assign(itp, {
      documentNumber: String(body.documentNumber || itp.documentNumber || "").trim(),
      revision: String(body.revision || itp.revision || "0").trim(),
      date: String(body.date || itp.date || "").trim(),
      status: nextStatus,
      rows: (has(user, "itp:write") || user.role === "Client") ? normalizeItpRows(body.rows || itp.rows || []) : itp.rows,
      updatedAt: new Date().toISOString()
    });
    audit(db, user, "Updated ITP", "itp", itp.id, `${itp.documentNumber} status ${itp.status}`);
    writeDb(db);
    return send(res, 200, enrichItp(db, itp));
  }

  if (itpMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (user.role !== "Admin") return send(res, 403, { error: "Only Admin can delete ITP records" });
    const index = db.itps.findIndex(item => item.id === itpMatch[1]);
    if (index === -1) return send(res, 404, { error: "ITP not found" });
    const itp = db.itps[index];
    const duplicateIds = new Set(
      db.itps
        .filter(item =>
          item.id === itp.id ||
          (
            item.documentNumber === itp.documentNumber &&
            (item.projectId || "") === (itp.projectId || "") &&
            (item.plummersJobNo || "") === (itp.plummersJobNo || "")
          )
        )
        .map(item => item.id)
    );
    db.itps = db.itps.filter(item => !duplicateIds.has(item.id));
    for (const pkg of db.packages || []) {
      pkg.itpIds = (pkg.itpIds || []).filter(id => !duplicateIds.has(id));
    }
    audit(db, user, "Deleted ITP", "itp", itp.id, `${itp.documentNumber} for Job ${itp.plummersJobNo} (${duplicateIds.size} duplicate item${duplicateIds.size === 1 ? "" : "s"} removed)`);
    writeDb(db);
    return send(res, 200, { deletedItpId: itp.id, deletedItpIds: [...duplicateIds] });
  }

  const itpPdfMatch = pathname.match(/^\/api\/itps\/([^/]+)\/pdf$/);
  if (itpPdfMatch && method === "GET") {
    if (!has(user, "pdf:export")) return send(res, 403, { error: "PDF export access required" });
    const itp = db.itps.find(item => item.id === itpPdfMatch[1]);
    if (!itp) return send(res, 404, { error: "ITP not found" });
    if (!userCanAccessItp(db, user, itp)) return accessDenied(res);
    const enriched = enrichItp(db, itp);
    audit(db, user, "Exported ITP PDF", "itp", itp.id, itp.documentNumber);
    writeDb(db);
    return send(res, 200, makeItpPdf(enriched), {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${itp.documentNumber || "ITP"}.pdf"`,
      "Cache-Control": "no-store"
    });
  }

  const itpExcelMatch = pathname.match(/^\/api\/itps\/([^/]+)\/excel$/);
  if (itpExcelMatch && method === "GET") {
    if (!has(user, "pdf:export")) return send(res, 403, { error: "Export access required" });
    const itp = db.itps.find(item => item.id === itpExcelMatch[1]);
    if (!itp) return send(res, 404, { error: "ITP not found" });
    if (!userCanAccessItp(db, user, itp)) return accessDenied(res);
    const enriched = enrichItp(db, itp);
    audit(db, user, "Exported ITP Excel", "itp", itp.id, itp.documentNumber);
    writeDb(db);
    return send(res, 200, makeItpExcel(enriched), {
      "Content-Type": "application/vnd.ms-excel; charset=utf-8",
      "Content-Disposition": `attachment; filename="${itp.documentNumber || "ITP"}.xls"`,
      "Cache-Control": "no-store"
    });
  }

  if (pathname === "/api/templates" && method === "GET") {
    if (!hasPage(user, "templates") && !has(user, "itr:write")) return pageDenied(res);
    return send(res, 200, db.templates);
  }

  if (pathname === "/api/templates" && method === "POST") {
    if (!has(user, "templates:write")) return send(res, 403, { error: "Template write access required" });
    const body = await readBody(req);
    try {
      const template = {
        id: `tpl-${slug(body.name || crypto.randomUUID())}`,
        ...templateFromBody(db, body)
      };
      if (db.templates.some(item => item.id === template.id)) {
        template.id = `${template.id}-${crypto.randomUUID().slice(0, 8)}`;
      }
      db.templates.unshift(template);
      audit(db, user, "Created ITR template", "template", template.id, `${template.documentNumber} ${template.category}`);
      writeDb(db);
      return send(res, 201, template);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  const templateMatch = pathname.match(/^\/api\/templates\/([^/]+)$/);
  if (templateMatch && method === "PUT") {
    if (!has(user, "templates:write")) return send(res, 403, { error: "Template write access required" });
    const template = db.templates.find(item => item.id === templateMatch[1]);
    if (!template) return send(res, 404, { error: "Template not found" });
    const body = await readBody(req);
    try {
      Object.assign(template, templateFromBody(db, body, template));
      audit(db, user, "Updated ITR template", "template", template.id, `${template.documentNumber} ${template.category}`);
      writeDb(db);
      return send(res, 200, template);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  if (pathname === "/api/categories" && method === "GET") {
    return send(res, 200, categories);
  }

  if (pathname === "/api/records" && method === "GET") {
    if (!hasPage(user, "records")) return pageDenied(res);
    if (user.role === "Client") {
      return send(res, 200, db.records.filter(record => clientCanMonitorRecord(db, user, record)).map(record => clientRecordMonitorSummary(db, record)));
    }
    return send(res, 200, db.records.filter(record => userCanAccessRecord(db, user, record)).map(record => enrichRecord(db, record)));
  }

  if (pathname === "/api/ncr" && method === "GET") {
    if (!hasPage(user, "ncr")) return pageDenied(res);
    return send(res, 200, (db.ncrItems || []).filter(item => userCanAccessNcrItem(user, item)));
  }

  if (pathname === "/api/ncr" && method === "POST") {
    if (!hasPage(user, "ncr") || !has(user, "ncr:write")) return send(res, 403, { error: "NCR / Punch List create access required" });
    const body = await readBody(req);
    try {
      const item = normalizeNcrItem(db, body, {}, user);
      if (!item.plummersJobNo) throw new Error("Plummers Job No. is required");
      if (!userCanAccessNcrItem(user, { ...item, visibleToClient: true })) return accessDenied(res);
      if (!item.issueTitle) throw new Error("Issue title is required");
      if (!item.issueDescription) throw new Error("Issue description is required");
      db.ncrItems.unshift(item);
      audit(db, user, "Created NCR / Punch List item", "ncr", item.id, `${item.itemNo} ${item.plummersJobNo}`);
      writeDb(db);
      return send(res, 201, item);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  const ncrMatch = pathname.match(/^\/api\/ncr\/([^/]+)$/);
  if (ncrMatch && method === "PUT") {
    if (!hasPage(user, "ncr")) return pageDenied(res);
    const item = db.ncrItems.find(entry => entry.id === ncrMatch[1]);
    if (!item) return send(res, 404, { error: "NCR / Punch List item not found" });
    if (!userCanAccessNcrItem(user, item)) return accessDenied(res);
    const body = await readBody(req);
    try {
      if (user.role === "Client") {
        const allowedStatuses = item.type === "NCR"
          ? ["Raised", "Client Accepted", "Rejected / Not Accepted"]
          : ["Open", "Closed", "Rejected / Rework Required"];
        const nextStatus = normalizeQualityStatus(item.type, body.status, item.status);
        if (!allowedStatuses.includes(nextStatus)) throw new Error("Client can only comment, accept close-out, or reject close-out");
        if (item.status !== nextStatus && isQualityClosedStatus(nextStatus) && !userRaisedNcrItem(user, item)) {
          throw new Error("Only the person who raised this item can mark it closed");
        }
        Object.assign(item, normalizeNcrItem(db, {
          ...item,
          clientComments: body.clientComments ?? item.clientComments,
          clientCloseOutComments: body.clientCloseOutComments ?? item.clientCloseOutComments,
          status: nextStatus,
          attachments: body.attachments ?? item.attachments
        }, item, user));
      } else {
        const previousStatus = item.status;
        const normalized = normalizeNcrItem(db, body, item, user);
        if (previousStatus !== normalized.status && isQualityClosedStatus(normalized.status) && !userRaisedNcrItem(user, item)) {
          throw new Error("Only the person who raised this item can mark it closed");
        }
        Object.assign(item, normalized);
        if (previousStatus !== item.status) {
          audit(db, user, "Changed NCR / Punch List status", "ncr", item.id, `${previousStatus} -> ${item.status}`);
        }
      }
      audit(db, user, "Updated NCR / Punch List item", "ncr", item.id, `${item.itemNo} ${item.status}`);
      writeDb(db);
      return send(res, 200, item);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  if (ncrMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (!has(user, "ncr:delete")) return send(res, 403, { error: "Only Admin can delete NCR / Punch List items" });
    const index = db.ncrItems.findIndex(entry => entry.id === ncrMatch[1]);
    if (index === -1) return send(res, 404, { error: "NCR / Punch List item not found" });
    const [item] = db.ncrItems.splice(index, 1);
    audit(db, user, "Deleted NCR / Punch List item", "ncr", item.id, item.itemNo);
    writeDb(db);
    return send(res, 200, { deletedItemId: item.id });
  }

  const ncrItemPdfMatch = pathname.match(/^\/api\/ncr\/([^/]+)\/pdf$/);
  if (ncrItemPdfMatch && method === "GET") {
    if (!has(user, "pdf:export")) return send(res, 403, { error: "PDF export access required" });
    const item = db.ncrItems.find(entry => entry.id === ncrItemPdfMatch[1]);
    if (!item) return send(res, 404, { error: "NCR / Punch List item not found" });
    if (!userCanAccessNcrItem(user, item)) return accessDenied(res);
    audit(db, user, "Exported NCR / Punch List item PDF", "ncr", item.id, item.itemNo);
    writeDb(db);
    return send(res, 200, makeNcrItemPdf(item, user), {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${item.itemNo || "NCR-Punch-List"}.pdf"`,
      "Cache-Control": "no-store"
    });
  }

  if (pathname === "/api/ncr/register-pdf" && method === "POST") {
    if (!hasPage(user, "ncr") || !has(user, "pdf:export")) return send(res, 403, { error: "NCR / Punch List PDF export access required" });
    const body = await readBody(req);
    const jobNo = String(body.plummersJobNo || "").trim();
    const type = ncrTypes.includes(body.type) ? body.type : "";
    const items = (db.ncrItems || [])
      .filter(item => userCanAccessNcrItem(user, item))
      .filter(item => !jobNo || item.plummersJobNo === jobNo)
      .filter(item => !type || item.type === type);
    if (!items.length) return send(res, 400, { error: "No NCR / Punch List items found for export" });
    audit(db, user, `Exported ${type || "Quality Close-Out"} register PDF`, "ncr", jobNo || "all", `${items.length} item(s)`);
    writeDb(db);
    return send(res, 200, makeNcrRegisterPdf(items, user, { plummersJobNo: jobNo, type }), {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${(type || "Quality-Close-Out").replace(/\s+/g, "-")}-Register-${jobNo || "All"}.pdf"`,
      "Cache-Control": "no-store"
    });
  }

  if (pathname === "/api/ncr/package-pdf" && method === "POST") {
    if (!hasPage(user, "ncr") || !has(user, "pdf:export")) return send(res, 403, { error: "NCR / Punch List PDF export access required" });
    const body = await readBody(req);
    const ids = Array.isArray(body.itemIds) ? body.itemIds : [];
    const jobNo = String(body.plummersJobNo || "").trim();
    const type = ncrTypes.includes(body.type) ? body.type : "";
    const items = (db.ncrItems || [])
      .filter(item => userCanAccessNcrItem(user, item))
      .filter(item => ids.length ? ids.includes(item.id) : (!jobNo || item.plummersJobNo === jobNo))
      .filter(item => !type || item.type === type);
    if (!items.length) return send(res, 400, { error: "Select at least one NCR / Punch List item" });
    audit(db, user, `Exported ${type || "Quality Close-Out"} close-out package PDF`, "ncr", jobNo || "selected", `${items.length} item(s)`);
    writeDb(db);
    return send(res, 200, makeNcrPackagePdf(items, user, { plummersJobNo: jobNo, type }), {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${(type || "Quality-Close-Out").replace(/\s+/g, "-")}-Close-Out-${jobNo || "Selected"}.pdf"`,
      "Cache-Control": "no-store"
    });
  }

  if (pathname === "/api/signatories" && method === "GET") {
    if (!hasPage(user, "signatures") && !hasPage(user, "records")) return pageDenied(res);
    if (hasPage(user, "signatures") || has(user, "signatures:approve") || has(user, "users:manage")) {
      return send(res, 200, db.signatories || []);
    }
    const userName = String(user.name || "").trim().toLowerCase();
    const userEmail = String(user.email || "").trim().toLowerCase();
    return send(res, 200, (db.signatories || []).filter(item => item.active !== false && (
      item.userId === user.id ||
      (item.email && userEmail && item.email.toLowerCase() === userEmail) ||
      String(item.fullName || "").trim().toLowerCase() === userName
    )));
  }

  if (pathname === "/api/signatories" && method === "POST") {
    if (!has(user, "signatures:write")) return send(res, 403, { error: "Signature register access required" });
    const body = await readBody(req);
    try {
      const isAdmin = has(user, "signatures:approve");
      const signatory = {
        id: crypto.randomUUID(),
        ...normalizeSignatory(body, {}, user, isAdmin)
      };
      db.signatories.unshift(signatory);
      audit(db, user, isAdmin ? "Registered approved signature profile" : "Registered own signature profile", "signatory", signatory.id, signatory.fullName);
      writeDb(db);
      return send(res, 201, signatory);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  const signatoryMatch = pathname.match(/^\/api\/signatories\/([^/]+)$/);
  if (signatoryMatch && method === "PUT") {
    if (!has(user, "signatures:write")) return send(res, 403, { error: "Signature register access required" });
    const signatory = db.signatories.find(item => item.id === signatoryMatch[1]);
    if (!signatory) return send(res, 404, { error: "Signature profile not found" });
    const isAdmin = has(user, "signatures:approve");
    if (!isAdmin && signatory.userId !== user.id) return send(res, 403, { error: "You can only update your own signature profile" });
    const body = await readBody(req);
    try {
      Object.assign(signatory, normalizeSignatory(body, signatory, user, isAdmin));
      audit(db, user, "Updated signature profile", "signatory", signatory.id, signatory.fullName);
      writeDb(db);
      return send(res, 200, signatory);
    } catch (error) {
      return send(res, 400, { error: error.message });
    }
  }

  if (signatoryMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (!has(user, "signatures:write")) return send(res, 403, { error: "Signature register access required" });
    const signatoryIndex = db.signatories.findIndex(item => item.id === signatoryMatch[1]);
    if (signatoryIndex === -1) return send(res, 404, { error: "Signature profile not found" });
    const signatory = db.signatories[signatoryIndex];
    const isAdmin = has(user, "signatures:approve");
    if (!isAdmin && signatory.userId !== user.id) return send(res, 403, { error: "You can only delete your own signature profile" });
    db.signatories.splice(signatoryIndex, 1);
    audit(db, user, "Deleted signature profile", "signatory", signatory.id, signatory.fullName);
    writeDb(db);
    return send(res, 200, { deletedSignatoryId: signatory.id });
  }

  if (pathname === "/api/records/compile" && method === "POST") {
    if (!has(user, "package:compile")) return send(res, 403, { error: "Compile package access required" });
    const body = await readBody(req);
    const requestedIds = Array.isArray(body.recordIds) ? body.recordIds : [];
    const selection = splitPackageItemSelection(db, requestedIds);
    const selected = selection.records.filter(record => userCanAccessRecord(db, user, record));
    const selectedItps = selection.itps.filter(itp => userCanAccessItp(db, user, itp));
    if (!selected.length && !selectedItps.length) return send(res, 400, { error: "Select at least one ITR record or ITP to compile" });
    const jobNos = new Set([
      ...selected.map(plummersJobNo).filter(Boolean),
      ...selectedItps.map(itp => itp.plummersJobNo).filter(Boolean)
    ]);
    if (jobNos.size > 1) return send(res, 400, { error: "Selected ITR records must have the same Plummers Job No." });
    const enriched = selected.map(record => enrichRecord(db, record));
    const enrichedItps = selectedItps.map(itp => enrichItp(db, itp));
    enriched.forEach(record => audit(db, user, "Included in compiled PDF package", "record", record.id, `${plummersJobNo(record)} ${record.documentNumber}`));
    enrichedItps.forEach(itp => audit(db, user, "Included ITP in compiled PDF package", "itp", itp.id, `${itp.plummersJobNo} ${itp.documentNumber}`));
    writeDb(db);
    const pdf = makePackagePdf(enriched, user.name, { itp: enrichedItps[0] || null });
    const jobNo = [...jobNos][0] || plummersJobNo(enriched[0]) || enrichedItps[0]?.plummersJobNo || "ITR-Package";
    return send(res, 200, pdf, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="ITR-Package-${jobNo}.pdf"`,
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
      "Expires": "0"
    });
  }

  if (pathname === "/api/templates/blank-package" && method === "POST") {
    if (!has(user, "pdf:export")) return send(res, 403, { error: "PDF export access required" });
    const body = await readBody(req);
    const project = db.projects.find(item => item.id === body.projectId);
    if (!project) return send(res, 400, { error: "Select a project/job for the blank ITR package header" });
    if (!userCanAccessProject(user, project)) return accessDenied(res);
    const requestedIds = Array.isArray(body.templateIds) ? body.templateIds : [];
    if (!requestedIds.length) return send(res, 400, { error: "Select at least one ITR template" });
    const templates = requestedIds.map(id => db.templates.find(template => template.id === id)).filter(Boolean);
    if (templates.length !== requestedIds.length) return send(res, 400, { error: "One or more selected templates could not be found" });
    if (templates.some(template => template.category !== project.category)) {
      return send(res, 400, { error: "Selected templates must match the selected project category" });
    }
    const records = templates.map(template => createBlankRecordFromTemplate(project, template, user));
    const existed = (db.itps || []).some(item => item.projectId === project.id);
    const itp = upsertItpForProject(db, project, user, requestedIds);
    if (!existed) db.itps.unshift(itp);
    audit(db, user, "Generated ITP with blank ITR approval package", "itp", itp.id, `${itp.documentNumber} for Job ${itp.plummersJobNo}`);
    audit(db, user, "Exported blank ITR approval package", "project", project.id, `${project.plummersJobNo || project.projectNumber} (${records.length} blank ITR templates + ITP)`);
    writeDb(db);
    const pdf = makePackagePdf(records, user.name, {
      blankApproval: true,
      status: "For Client Template Approval",
      itp: enrichItp(db, itp)
    });
    const jobNo = project.plummersJobNo || project.projectNumber || "Job";
    return send(res, 200, pdf, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="Blank-ITR-Approval-Package-${jobNo}.pdf"`,
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
      "Expires": "0"
    });
  }

  if (pathname === "/api/records/project-controller-review" && method === "POST") {
    if (!has(user, "itr:pc-review")) return send(res, 403, { error: "Supervisor review access required" });
    const signatory = signatoryForUser(db, user);
    if (!signatory) {
      return send(res, 400, { error: "Registered signature required — please register a signature profile matching your user name or email before using Supervisor Sign Off." });
    }
    const body = await readBody(req);
    const requestedIds = Array.isArray(body.recordIds) ? body.recordIds : [];
    const selected = requestedIds
      .map(id => db.records.find(record => record.id === id))
      .filter(Boolean);
    if (!selected.length) return send(res, 400, { error: "Select at least one ITR record to review and sign off" });
    if (selected.some(record => !userCanAccessRecord(db, user, record))) return accessDenied(res);
    if (selected.some(record => record.status !== "Done")) {
      return send(res, 400, { error: "Only Done ITR records can be reviewed and signed off by Supervisor." });
    }
    if (selected.some(record => !(record.signOff?.testedBy?.name || record.fields?.testedBy || record.signatures?.testedBy))) {
      return send(res, 400, { error: "Only ITR records with Tester sign-off can be reviewed and signed off." });
    }
    for (const record of selected) {
      applySupervisorApproval(db, record, user, signatory);
    }
    writeDb(db);
    return send(res, 200, { updated: selected.length, records: selected.map(record => enrichRecord(db, record)) });
  }

  if (pathname === "/api/records/qa-inspector-approve" && method === "POST") {
    if (!has(user, "itr:approve")) return send(res, 403, { error: "Project Controller approval access required" });
    const signatory = signatoryForUser(db, user);
    if (!signatory) {
      return send(res, 400, { error: "Registered signature required — please register a signature profile matching your user name or email before using Project Controller Sign Off." });
    }
    const body = await readBody(req);
    const requestedIds = Array.isArray(body.recordIds) ? body.recordIds : [];
    const selected = requestedIds
      .map(id => db.records.find(record => record.id === id))
      .filter(Boolean);
    if (!selected.length) return send(res, 400, { error: "Select at least one ITR record to approve and sign off" });
    if (selected.some(record => !userCanAccessRecord(db, user, record))) return accessDenied(res);
    if (selected.some(record => record.status !== "Supervisor Approved")) {
      return send(res, 400, { error: "Only Supervisor Approved ITR records can be approved and signed off by Project Controller." });
    }
    for (const record of selected) {
      applyProjectControllerApproval(db, record, user, signatory);
    }
    writeDb(db);
    return send(res, 200, { updated: selected.length, records: selected.map(record => enrichRecord(db, record)) });
  }

  if (pathname === "/api/client-users" && method === "GET") {
    if (!has(user, "package:client-review") && !has(user, "package:client-sign") && !hasPage(user, "records")) return pageDenied(res);
    const url = new URL(req.url, `http://${req.headers.host}`);
    const jobNo = String(url.searchParams.get("jobNo") || "").trim();
    if (jobNo && !userCanAccessJob(user, jobNo)) return accessDenied(res);
    const clients = enrichedClientUsers(db, user)
      .filter(client => !jobNo || assignedJobNumbers(client).includes(jobNo));
    return send(res, 200, clients);
  }

  if (pathname === "/api/packages" && method === "GET") {
    if (!hasPage(user, "records")) return pageDenied(res);
    const packages = (db.packages || []).filter(item => {
      if (!userCanAccessPackage(user, item)) return false;
      if (has(user, "package:client-review") || user.role === "Admin" || user.role === "Management") return true;
      if (item.clientUserId && item.clientUserId === user.id) return true;
      const signatory = db.signatories.find(sig => sig.id === item.clientSignatoryId);
      return Boolean(signatory?.email && user.email && signatory.email.toLowerCase() === user.email.toLowerCase());
    });
    return send(res, 200, packages.map(item => enrichPackage(db, item)));
  }

  if (pathname === "/api/packages/client-review" && method === "POST") {
    if (!has(user, "package:client-review")) return send(res, 403, { error: "Client review package access required" });
    const body = await readBody(req);
    const requestedIds = Array.isArray(body.recordIds) ? body.recordIds : [];
    const selection = splitPackageItemSelection(db, requestedIds);
    const selected = selection.records;
    const selectedItps = selection.itps;
    if (selected.some(record => !userCanAccessRecord(db, user, record))) return accessDenied(res);
    if (selectedItps.some(itp => !userCanAccessItp(db, user, itp))) return accessDenied(res);
    if (!selected.length && !selectedItps.length) return send(res, 400, { error: "Select at least one ITR record or ITP for client review" });
    if (selected.some(record => record.status !== "Project Controller Approved")) {
      return send(res, 400, { error: "Only Project Controller Approved records can be sent for Client Review." });
    }
    if (selectedItps.some(itp => itp.status !== "Done")) {
      return send(res, 400, { error: "Only Done ITPs can be sent for Client Review." });
    }
    const jobNos = new Set([
      ...selected.map(record => plummersJobNo(enrichRecord(db, record))).filter(Boolean),
      ...selectedItps.map(itp => itp.plummersJobNo).filter(Boolean)
    ]);
    if (jobNos.size > 1) return send(res, 400, { error: "Selected ITR records must have the same Plummers Job No." });
    const jobNo = [...jobNos][0] || "";
    let clientSignatory = null;
    let clientUser = null;
    if (body.clientUserId) {
      clientUser = db.users.find(item => item.id === body.clientUserId && item.role === "Client" && item.status !== "Inactive" && item.active !== false);
      if (!clientUser) return send(res, 400, { error: "Select a valid Client user assigned to this job" });
      if (!assignedJobNumbers(clientUser).includes(jobNo)) return send(res, 400, { error: "Selected Client user is not assigned to this Plummers Job No." });
      clientSignatory = signatoryForUser(db, clientUser);
      if (!clientSignatory) return send(res, 400, { error: "Selected Client user does not have a registered signature" });
    } else {
      clientSignatory = db.signatories.find(item => item.id === body.clientSignatoryId && item.active !== false);
      if (!clientSignatory) return send(res, 400, { error: "Select a Client user with a registered signature" });
      clientUser = db.users.find(item => item.role === "Client" && item.status !== "Inactive" && item.active !== false && (
        item.id === clientSignatory.userId ||
        (item.email && clientSignatory.email && item.email.toLowerCase() === clientSignatory.email.toLowerCase())
      ));
      if (clientUser && !assignedJobNumbers(clientUser).includes(jobNo)) return send(res, 400, { error: "Selected Client user is not assigned to this Plummers Job No." });
    }
    const pkg = {
      id: crypto.randomUUID(),
      plummersJobNo: jobNo,
      recordIds: selected.map(record => record.id),
      itpIds: selectedItps.map(itp => itp.id),
      clientUserId: clientUser?.id || "",
      clientSignatoryId: clientSignatory.id,
      status: "Client Review",
      comments: [],
      createdBy: user.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      finalSignedAt: "",
      finalSignedBy: ""
    };
    const now = new Date().toISOString();
    for (const record of selected) {
      const previousStatus = record.status;
      record.status = "Client Review";
      record.updatedAt = now;
      audit(db, user, "Changed ITR status", "record", record.id, `${previousStatus} to ${record.status}. Released for client review.`);
    }
    for (const itp of selectedItps) {
      const previousStatus = itp.status;
      itp.status = "Issued to Client";
      itp.updatedAt = now;
      audit(db, user, "Changed ITP status", "itp", itp.id, `${previousStatus} to ${itp.status}. Released for client review.`);
    }
    db.packages.unshift(pkg);
    audit(db, user, "Generated client review package", "package", pkg.id, `${pkg.plummersJobNo} (${pkg.recordIds.length} ITR records, ${pkg.itpIds.length} ITPs)`);
    writeDb(db);
    return send(res, 201, enrichPackage(db, pkg));
  }

  const packagePdfMatch = pathname.match(/^\/api\/packages\/([^/]+)\/(review-pdf|final-pdf)$/);
  if (packagePdfMatch && method === "GET") {
    if (!has(user, "pdf:export")) return send(res, 403, { error: "PDF export access required" });
    const pkg = db.packages.find(item => item.id === packagePdfMatch[1]);
    if (!pkg) return send(res, 404, { error: "Package not found" });
    if (!userCanAccessPackage(user, pkg)) return accessDenied(res);
    const enriched = enrichPackage(db, pkg);
    const isReview = packagePdfMatch[2] === "review-pdf";
    const clientInfo = packageClientInfo(enriched);
    if (!isReview && pkg.status === "Client Signed") {
      const now = new Date().toISOString();
      pkg.status = "Final PDF Generated";
      pkg.updatedAt = now;
      for (const recordId of pkg.recordIds || []) {
        const record = db.records.find(item => item.id === recordId);
        if (!record) continue;
        const previousStatus = record.status;
        record.status = "Final PDF Generated";
        record.updatedAt = now;
        audit(db, user, "Changed ITR status", "record", record.id, `${previousStatus} to ${record.status}. Final PDF generated.`);
      }
      for (const itpId of pkg.itpIds || []) {
        const itp = db.itps.find(item => item.id === itpId);
        if (!itp) continue;
        const previousStatus = itp.status;
        itp.status = "Issued to Client";
        itp.updatedAt = now;
        audit(db, user, "Changed ITP status", "itp", itp.id, `${previousStatus} to ${itp.status}. Final PDF generated.`);
      }
    }
    audit(db, user, isReview ? "Exported client review PDF" : "Exported final signed package PDF", "package", pkg.id, pkg.plummersJobNo);
    writeDb(db);
    const pdf = makePackagePdf(enriched.records, user.name, {
      review: isReview,
      status: isReview ? "For Client Review Only" : pkg.status,
      clientName: clientInfo.fullName,
      clientCompany: clientInfo.company,
      comments: (enriched.comments || []).map(comment => `${comment.byName}: ${comment.comment}`).join("; "),
      itp: enriched.itps?.[0] || null
    });
    return send(res, 200, pdf, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${isReview ? "Client-Review" : "Final-Signed"}-${pkg.plummersJobNo || pkg.id}.pdf"`,
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
      "Expires": "0"
    });
  }

  const packageMatch = pathname.match(/^\/api\/packages\/([^/]+)$/);
  if (packageMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (user.role !== "Admin") return send(res, 403, { error: "Only Admin can delete client review packages" });
    const packageIndex = db.packages.findIndex(item => item.id === packageMatch[1]);
    if (packageIndex === -1) return send(res, 404, { error: "Package not found" });
    const [pkg] = db.packages.splice(packageIndex, 1);
    audit(db, user, "Deleted client review package", "package", pkg.id, `${pkg.plummersJobNo} (${(pkg.recordIds || []).length} ITR records retained)`);
    writeDb(db);
    return send(res, 200, { deletedPackageId: pkg.id });
  }

  const packageActionMatch = pathname.match(/^\/api\/packages\/([^/]+)\/(start-review|reject|approve|resubmit)$/);
  if (packageActionMatch && method === "POST") {
    const pkg = db.packages.find(item => item.id === packageActionMatch[1]);
    if (!pkg) return send(res, 404, { error: "Package not found" });
    if (!userCanAccessPackage(user, pkg)) return accessDenied(res);
    const signatory = db.signatories.find(item => item.id === pkg.clientSignatoryId);
    const action = packageActionMatch[2];
    const body = await readBody(req);
    if (action === "start-review") {
      if (!canReviewPackage(user, pkg, signatory)) return send(res, 403, { error: "Not authorised for this client review package" });
      pkg.status = "Client Review";
      pkg.updatedAt = new Date().toISOString();
      audit(db, user, "Started client package review", "package", pkg.id, pkg.plummersJobNo);
      writeDb(db);
      return send(res, 200, enrichPackage(db, pkg));
    }
    if (action === "resubmit") {
      if (!has(user, "package:client-review")) return send(res, 403, { error: "Client review package access required" });
      if (pkg.status !== "Rejected / Revision Required") return send(res, 400, { error: "Only rejected packages can be closed and resubmitted" });
      const now = new Date().toISOString();
      const comment = String(body.comment || "Revision closed and resubmitted for client review").trim();
      if (comment) {
        pkg.comments.push({ id: crypto.randomUUID(), at: now, by: user.id, byName: user.name, comment });
      }
      pkg.status = "Client Review";
      pkg.updatedAt = now;
      for (const recordId of pkg.recordIds || []) {
        const record = db.records.find(item => item.id === recordId);
        if (!record) continue;
        const previousStatus = record.status;
        record.status = "Client Review";
        record.updatedAt = now;
        audit(db, user, "Changed ITR status", "record", record.id, `${previousStatus} to ${record.status}. Revision closed and resubmitted for client review.`);
      }
      for (const itpId of pkg.itpIds || []) {
        const itp = db.itps.find(item => item.id === itpId);
        if (!itp) continue;
        const previousStatus = itp.status;
        itp.status = "Issued to Client";
        itp.updatedAt = now;
        audit(db, user, "Changed ITP status", "itp", itp.id, `${previousStatus} to ${itp.status}. Revision closed and resubmitted for client review.`);
      }
      audit(db, user, "Closed revision and resubmitted client package", "package", pkg.id, comment || pkg.plummersJobNo);
      writeDb(db);
      return send(res, 200, enrichPackage(db, pkg));
    }
    if (!canReviewPackage(user, pkg, signatory)) return send(res, 403, { error: "Only the assigned client reviewer or authorised QA/Admin can complete this action" });
    if (body.comment) {
      pkg.comments.push({ id: crypto.randomUUID(), at: new Date().toISOString(), by: user.id, byName: user.name, comment: String(body.comment || "") });
    }
    if (action === "reject") {
      pkg.status = "Rejected / Revision Required";
      pkg.updatedAt = new Date().toISOString();
      for (const recordId of pkg.recordIds || []) {
        const record = db.records.find(item => item.id === recordId);
        if (!record) continue;
        const previousStatus = record.status;
        record.status = "Rejected / Revision Required";
        record.updatedAt = new Date().toISOString();
        audit(db, user, "Changed ITR status", "record", record.id, `${previousStatus} to ${record.status}. ${body.comment || ""}`);
      }
      for (const itpId of pkg.itpIds || []) {
        const itp = db.itps.find(item => item.id === itpId);
        if (!itp) continue;
        const previousStatus = itp.status;
        itp.status = "Under Review";
        itp.updatedAt = new Date().toISOString();
        audit(db, user, "Changed ITP status", "itp", itp.id, `${previousStatus} to ${itp.status}. Client requested revision. ${body.comment || ""}`);
      }
      audit(db, user, "Client rejected package", "package", pkg.id, body.comment || pkg.plummersJobNo);
      writeDb(db);
      return send(res, 200, enrichPackage(db, pkg));
    }
    if (action === "approve") {
      const assignedClient = Boolean((pkg.clientUserId && pkg.clientUserId === user.id) || (signatory?.email && user.email && signatory.email.toLowerCase() === user.email.toLowerCase()));
      if (!has(user, "package:client-sign") && !assignedClient) {
        return send(res, 403, { error: "Only the assigned client reviewer can apply final client sign-off" });
      }
      if (!body.confirm) return send(res, 400, { error: "Client confirmation is required before signing package" });
      if (!signatory?.signatureImage) return send(res, 400, { error: "Assigned client reviewer must have a registered signature image" });
      const now = new Date().toISOString();
      for (const recordId of pkg.recordIds || []) {
        const record = db.records.find(item => item.id === recordId);
        if (!record) continue;
        record.signOff = record.signOff || defaultSignOff(record);
        record.signOff.clientWitness = {
          role: "Client",
          signatoryId: signatory.id,
          name: signatory.fullName,
          signatureImageSnapshot: signatory.signatureImage,
          signedDate: now.slice(0, 10),
          appliedBy: user.id,
          appliedAt: now
        };
        record.fields.clientWitness = signatory.fullName;
        record.signatures.clientWitness = signatory.fullName;
        const previousStatus = record.status;
        record.status = "Client Signed";
        record.updatedAt = now;
        audit(db, user, "Applied final client signature", "record", record.id, `${record.documentNumber} ${signatory.fullName}`);
        audit(db, user, "Changed ITR status", "record", record.id, `${previousStatus} to ${record.status}. Client signature applied.`);
      }
      for (const itpId of pkg.itpIds || []) {
        const itp = db.itps.find(item => item.id === itpId);
        if (!itp) continue;
        const previousStatus = itp.status;
        itp.status = "Issued to Client";
        itp.updatedAt = now;
        audit(db, user, "Changed ITP status", "itp", itp.id, `${previousStatus} to ${itp.status}. Client package signed.`);
      }
      pkg.status = "Client Signed";
      pkg.finalSignedAt = now;
      pkg.finalSignedBy = user.id;
      pkg.updatedAt = now;
      audit(db, user, "Approved and final signed package", "package", pkg.id, `${pkg.plummersJobNo} ${signatory.fullName}`);
      writeDb(db);
      return send(res, 200, enrichPackage(db, pkg));
    }
  }

  if (pathname === "/api/records" && method === "POST") {
    if (!has(user, "itr:write")) return send(res, 403, { error: "ITR write access required" });
    const body = await readBody(req);
    const templateIds = Array.isArray(body.templateIds)
      ? body.templateIds.filter(Boolean)
      : body.templateId
        ? [body.templateId]
        : [];
    const project = db.projects.find(item => item.id === body.projectId);
    if (!project || !templateIds.length) return send(res, 400, { error: "Project and at least one template are required" });
    if (!userCanAccessProject(user, project)) return accessDenied(res);
    const templates = templateIds.map(id => db.templates.find(item => item.id === id)).filter(Boolean);
    if (templates.length !== templateIds.length) return send(res, 400, { error: "One or more selected templates could not be found" });
    if (templates.some(template => !validCategory(template.category))) return send(res, 400, { error: "Selected templates must have valid categories" });
    if (templates.some(template => template.category !== project.category)) return send(res, 400, { error: "Selected templates must match the selected project category" });
    const records = templates.map(template => createRecordFromTemplate(project, template, user));
    db.records.unshift(...records);
    records.forEach((record, index) => {
      const template = templates[index];
      audit(db, user, "Created ITR record", "record", record.id, `${project.projectNumber} ${template.documentNumber} ${record.category}`);
    });
    writeDb(db);
    const enriched = records.map(record => enrichRecord(db, record));
    return send(res, 201, enriched.length === 1 ? enriched[0] : { records: enriched });
  }

  const recordMatch = pathname.match(/^\/api\/records\/([^/]+)$/);
  if (recordMatch && method === "GET") {
    const record = db.records.find(item => item.id === recordMatch[1]);
    if (!record) return send(res, 404, { error: "Record not found" });
    if (!userCanAccessRecord(db, user, record)) return accessDenied(res);
    return send(res, 200, enrichRecord(db, record));
  }

  if (recordMatch && method === "PUT") {
    if (!has(user, "itr:write") && !has(user, "itr:review")) return send(res, 403, { error: "ITR write access required" });
    const record = db.records.find(item => item.id === recordMatch[1]);
    if (!record) return send(res, 404, { error: "Record not found" });
    if (!userCanAccessRecord(db, user, record)) return accessDenied(res);
    const body = await readBody(req);
    const oldStatus = record.status;
    const nextStatus = normalizeItrStatus(body.status || record.status);
    if (nextStatus !== oldStatus && !canSetRecordStatus(user, oldStatus, nextStatus)) {
      return send(res, 403, { error: `Your role cannot change status from ${oldStatus} to ${nextStatus}` });
    }
    if (body.category && !validCategory(body.category)) return send(res, 400, { error: "A valid ITR category is required" });
    const candidate = {
      ...record,
      category: body.category || record.category,
      fields: body.fields || record.fields,
      customFields: body.customFields || record.customFields || {},
      results: body.results || record.results,
      testSections: applyCalculatedTestValues(body.testSections || record.testSections || []),
      signatures: body.signatures || record.signatures,
      signOff: ["Client Signed", "Final PDF Generated"].includes(oldStatus) ? record.signOff : normalizeSignOff(db, body.signOff, record, user),
      status: nextStatus
    };
    preservePi208DateTimeValues(record, candidate);
    stampPi208DateTime(candidate);
    if (nextStatus === "Done") {
      const doneErrors = validateDoneRecord(db, candidate);
      if (doneErrors.length) return send(res, 400, { error: doneValidationMessage(doneErrors), errors: doneErrors });
    }
    Object.assign(record, candidate, {
      updatedAt: new Date().toISOString()
    });
    if (body.reviewComment) {
      record.reviewComments.push({ at: new Date().toISOString(), by: user.name, comment: body.reviewComment });
    }
    if (record.status === "Supervisor Approved" && has(user, "itr:pc-review")) {
      record.signatures.qaApprovedBy = record.signatures.qaApprovedBy || user.name;
      if (!record.signOff.qaApprovedBy.name) {
        record.signOff.qaApprovedBy.name = user.name;
        record.signOff.qaApprovedBy.signedDate = new Date().toISOString().slice(0, 10);
      }
    }
    if (record.status === "Project Controller Approved" && has(user, "itr:approve")) {
      record.signatures.projectController = record.signatures.projectController || user.name;
      if (!record.signOff.projectController.name) {
        record.signOff.projectController.name = user.name;
        record.signOff.projectController.signedDate = new Date().toISOString().slice(0, 10);
      }
    }
    for (const [key, signOff] of Object.entries(record.signOff || {})) {
      if (signOff.signatureImageSnapshot && signOff.appliedAt) {
        audit(db, user, "Applied signature snapshot", "record", record.id, `${signOff.role}: ${signOff.name}`);
      }
    }
    audit(db, user, oldStatus === record.status ? "Updated ITR record" : "Changed ITR status", "record", record.id, oldStatus === record.status ? record.documentNumber : `${oldStatus} to ${record.status}. ${body.reviewComment || ""}`);
    writeDb(db);
    return send(res, 200, enrichRecord(db, record));
  }

  if (recordMatch && method === "DELETE") {
    if (user.role === "Management") return send(res, 403, { error: "Access Denied — Management users cannot delete records." });
    if (user.role !== "Admin") return send(res, 403, { error: "Only Admin can delete ITR records" });
    const recordIndex = db.records.findIndex(item => item.id === recordMatch[1]);
    if (recordIndex === -1) return send(res, 404, { error: "Record not found" });
    if (!userCanAccessRecord(db, user, db.records[recordIndex])) return accessDenied(res);
    const [record] = db.records.splice(recordIndex, 1);
    audit(db, user, "Deleted ITR record", "record", record.id, `${record.documentNumber} ${record.title}`);
    writeDb(db);
    return send(res, 200, { deletedRecordId: record.id });
  }

  const pdfMatch = pathname.match(/^\/api\/records\/([^/]+)\/pdf$/);
  if (pdfMatch && method === "GET") {
    if (!has(user, "pdf:export")) return send(res, 403, { error: "PDF export access required" });
    const record = db.records.find(item => item.id === pdfMatch[1]);
    if (!record) return send(res, 404, { error: "Record not found" });
    if (!userCanAccessRecord(db, user, record)) return accessDenied(res);
    stampPi208DateTime(record, { force: true });
    const enriched = enrichRecord(db, record);
    audit(db, user, "Exported PDF", "record", record.id, record.documentNumber);
    writeDb(db);
    const pdf = makePdf(enriched);
    return send(res, 200, pdf, {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${record.documentNumber}-${record.id.slice(0, 8)}.pdf"`,
      "Cache-Control": "no-store",
      "Pragma": "no-cache",
      "Expires": "0"
    });
  }

  return send(res, 404, { error: "API route not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname);
    } else {
      serveStatic(req, res, url.pathname);
    }
  } catch (error) {
    send(res, 500, { error: error.message });
  }
});

function listen(port, attemptsLeft = 10) {
  server.once("error", error => {
    if (error.code === "EADDRINUSE" && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
      return;
    }
    throw error;
  });
  server.listen(port, HOST, () => {
    console.log(`ITR portal running at http://127.0.0.1:${port}`);
    if (HOST === "0.0.0.0") {
      console.log(`Other PCs on the same network can use http://<this-PC-IP>:${port}/`);
    }
  });
}

ensureDb();
listen(PORT);
