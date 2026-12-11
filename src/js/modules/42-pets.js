// PETKIT controls use the mapped HA entities and their reported availability.
let petConnected = false, petCommand = null, petFeedback = "";
const petHistory = { rows: [], fetched: 0, loading: false, failed: false };
const petIds = () => CONFIG.pets?.entities || {};
const petEntity = key => states[petIds()[key]];
const petValue = key => {
  const value = petEntity(key)?.state;
  return value && !["unknown", "unavailable"].includes(value) ? value : "";
};
const petLabel = value => value ? value.replaceAll("_", " ").replace(/^./, c => c.toUpperCase()) : "Unavailable";
const petDate = value => /^\d{4}-\d{2}-\d{2}T/.test(value || "") ? Date.parse(value) : NaN;
const petTime = time => new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const petOffline = () => !petConnected || petValue("online") === "offline";
const petControls = {
  scoop: ["Scoop", ["button"]],
  pause: ["Pause", ["button"]],
  resume: ["Continue", ["button"]],
  light: ["Light", ["light", "switch"]],
  privacy: ["Privacy mode", ["switch"]],
  power: ["Power", ["switch"]],
  autoClean: ["Auto clean", ["switch"]],
  childLock: ["Child lock", ["switch"]],
  dnd: ["Do not disturb", ["switch"]],
  delay: ["Cleaning delay", ["number"]],
};

function petSnapshot(list) {
  if (!CONFIG.pets) return;
  const active = new Set(list.map(s => s.entity_id));
  for (const id of Object.values(petIds())) if (!active.has(id)) delete states[id];
  petConnected = true;
  if (curPg() === "pets") queuePg();
}

function petRemoved(id) {
  if (!id || !Object.values(petIds()).includes(id)) return;
  delete states[id];
  if (curPg() === "pets") queuePg();
}

function petAllowed(key) {
  const id = petIds()[key], domain = id?.split(".")[0], state = petEntity(key)?.state;
  if (!PAGE_ON("pets") || !petControls[key]?.[1].includes(domain) || petOffline() ||
      !ws || ws.readyState !== 1 || petCommand || !state || state === "unavailable") return false;
  // An HA button reports unknown until first pressed. This is still a valid button.
  if (domain === "number") return state !== "unknown" && Number.isFinite(Number(state));
  if (domain !== "button") return state === "on" || state === "off";
  if (key === "pause") return petValue("status") === "cleaning";
  if (petValue("occupied") !== "off" || petValue("power") === "off") return false;
  if (key === "scoop") return petValue("status") === "idle";
  return ["cleaning_paused", "paused"].includes(petValue("status"));
}

function petAct(key, value) {
  if (!petAllowed(key)) return;
  const id = petIds()[key], domain = id.split(".")[0], current = petValue(key);
  const service = { button: "press", number: "set_value" }[domain] || (current === "on" ? "turn_off" : "turn_on");
  const command = {};
  petCommand = command;
  petFeedback = "Sending " + petControls[key][0].toLowerCase() + "…";
  const finish = message => {
    if (petCommand !== command) return;
    clearTimeout(command.timer);
    petCommand = null;
    petFeedback = message;
    if (curPg() === "pets") drawPets();
  };
  command.timer = setTimeout(() => finish("Home Assistant did not confirm the request."), 10000);
  send({ type: "call_service", domain, service, target: { entity_id: id },
    service_data: domain === "number" ? { value } : {} },
  (_, reply) => finish(reply?.success ? "Request accepted by Home Assistant." : "Home Assistant rejected the request."));
  drawPets();
}

function loadPetHistory() {
  const id = petIds().visit;
  if (!/^image\.[a-z0-9_]+$/.test(id || "") || !petConnected ||
      petHistory.loading || Date.now() - petHistory.fetched < 60000) return;
  petHistory.loading = true;
  petHistory.fetched = Date.now();
  const end = new Date(), start = new Date(+end - 7 * 86400000);
  const finish = result => {
    clearTimeout(timer);
    if (!petHistory.loading || petHistory.fetched !== +end) return;
    petHistory.loading = false;
    petHistory.failed = !result;
    if (result) petHistory.rows = (result[id] || [])
      .map(row => petDate(row.s ?? row.state))
      .filter(time => time >= +start && time <= +end);
    if (curPg() === "pets") drawPets();
  };
  petHistory.fetched = +end;
  const timer = setTimeout(() => finish(null), 10000);
  send({ type: "history/history_during_period", start_time: start.toISOString(), end_time: end.toISOString(),
    entity_ids: [id], minimal_response: true, no_attributes: true, significant_changes_only: false }, finish);
}

function petControlHtml(key) {
  if (!petIds()[key]) return "";
  const [label] = petControls[key], ready = petAllowed(key), value = petValue(key);
  if (key === "delay") {
    const { min, max, step, unit_of_measurement: unit } = petEntity(key)?.attributes || {};
    const constraint = (name, v) => typeof v === "number" && Number.isFinite(v) ? ' ' + name + '="' + v + '"' : "";
    return '<form class="pet-delay"><label for="pet-delay">' + label + '</label><input id="pet-delay" type="number" required value="' +
      esc(value) + '"' + constraint("min", min) + constraint("max", max) + (constraint("step", step) || ' step="any"') +
      (ready ? "" : " disabled") + '><span>' + esc(unit || "") + '</span><button type="submit"' +
      (ready ? "" : " disabled") + '>' + (ready ? "Set" : "Unavailable") + '</button></form>';
  }
  const toggle = ["on", "off"].includes(value) && !petControls[key][1].includes("button");
  const available = petEntity(key) && petEntity(key).state !== "unavailable" && !petOffline();
  return '<button type="button" data-pet-action="' + key + '"' + (ready ? "" : " disabled") +
    (toggle ? ' aria-pressed="' + (value === "on") + '"' : "") + '>' + label +
    (toggle ? ' <span>' + petLabel(value) + '</span>' : !available || (!ready && !petCommand) ? ' <span>Unavailable</span>' : "") + '</button>';
}

function drawPets() {
  if (!PAGE_ON("pets")) return;
  const page = $("#pets");
  if (!page.firstChild) {
    page.innerHTML = '<div class="pets-layout"><section class="pn pet-hero"></section>' +
      '<section class="pn pet-controls"><h2>Controls</h2><div class="pet-actions"></div><p role="status"></p>' +
      '<details><summary>Cleaning settings</summary><div class="pet-settings"></div></details></section>' +
      '<section class="pn pet-history"></section></div>';
    for (const el of page.querySelectorAll(".pet-hero,.pet-actions,.pet-settings,.pet-history")) keepH(el);
    page.onclick = e => { const key = e.target.closest("[data-pet-action]")?.dataset.petAction; if (key) petAct(key); };
    page.onsubmit = e => {
      if (!e.target.matches(".pet-delay")) return;
      e.preventDefault();
      const input = $("#pet-delay", page);
      if (input.checkValidity() && Number.isFinite(input.valueAsNumber)) petAct("delay", input.valueAsNumber);
    };
  }
  loadPetHistory();
  const visit = petDate(petValue("visit")), detected = petDate(petValue("visitEvent")), work = petValue("status");
  const status = petOffline() ? "Offline" : petValue("occupied") === "on" ? "Occupied" :
    petValue("power") === "off" ? "Powered off" : petLabel(work);
  const phase = status === "Occupied" ? "occupied" : status === "Cleaning" ? "cleaning" : "";
  const litter = petValue("litter"), waste = petValue("waste");
  const metric = (label, value) => '<div><dt>' + label + '</dt><dd>' + esc(value) + '</dd></div>';
  $(".pet-hero", page).innerHTML = '<div class="pet-title"><h2>' + esc(CONFIG.pets.name || "Purobot Ultra") +
    '</h2><span class="pet-status ' + phase + '">' + esc(status) + '</span></div>' +
    '<div class="pet-art ' + phase + '" aria-hidden="true"><div class="pet-bin"></div><div class="pet-drum"><div class="pet-opening"></div></div><div class="pet-camera"></div><div class="pet-base"></div></div>' +
    '<dl class="pet-metrics">' + metric("Litter", litter ? litter + " " + (petEntity("litter").attributes?.unit_of_measurement || "%") : "Unavailable") +
    metric("Waste bin", waste === "on" ? "Full" : waste === "off" ? "Not full" : "Unavailable") +
    metric("Bag supply", petLabel(petValue("bags"))) + '</dl>';
  const controls = ["scoop", "pause", "resume", "light", "privacy", "power"].map(petControlHtml).join("");
  $(".pet-actions", page).innerHTML = controls || "<p>Map PETKIT controls in Kinetic Settings.</p>";
  const settings = ["autoClean", "childLock", "dnd", "delay"].map(petControlHtml).join("");
  $(".pet-settings", page).innerHTML = settings;
  $(".pet-controls details", page).hidden = !settings;
  const feedback = $(".pet-controls [role=status]", page);
  if (feedback.textContent !== petFeedback) feedback.textContent = petFeedback;

  const now = Date.now();
  const times = [...new Set([...petHistory.rows, visit])].filter(t => t >= now - 7 * 86400000 && t <= now)
    .sort((a, b) => b - a).slice(0, 10);
  const rows = times.map(time => '<li>' + esc(petTime(time)) + '</li>').join("");
  const historyMessage = !petIds().visit ? "Map Last toileting event to see visit history." :
    petHistory.loading ? "Loading recorded visits…" : petHistory.failed ? "Home Assistant history is unavailable." :
      !petConnected ? "Connect to Home Assistant to load recorded visits." : "No visits recorded in the last 7 days.";
  $(".pet-history", page).innerHTML = '<h2>Usage</h2><dl class="pet-metrics">' +
    metric("Last toileting", Number.isFinite(visit) ? petTime(visit) : "Unavailable") +
    (petIds().visitEvent ? metric("Last detected visit", Number.isFinite(detected) ? petTime(detected) : "Unavailable") : "") +
    metric("Last identified cat", petValue("cat") || "Unavailable") +
    metric("Times used", petValue("uses") || "Unavailable") + '</dl>' +
    '<h3>Recent toileting · 7 days</h3>' + (rows ? '<ul>' + rows + '</ul>' : "") +
    (!rows || petHistory.failed ? '<p>' + historyMessage + '</p>' : "");
}
