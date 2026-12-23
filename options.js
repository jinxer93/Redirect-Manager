"use strict";

const State = { rules: [], editingRuleId: null, draggedRuleId: null, sourceDrafts: [], editorSnapshot: "", returnFocus: null, closeTimer: null };
const E = {};

document.addEventListener("DOMContentLoaded", init);

async function init() {
    cacheElements();
    bindEvents();
    chrome.storage.onChanged.addListener(handleStorageChange);
    try {
        State.rules = await RedirectStorage.loadRules();
        renderRules();
        await renderLogs();
    } catch (error) {
        showPageMessage(`Could not load your data: ${error.message}`, "error");
    }
}

function handleStorageChange(changes, areaName) {
    const rules = changes[RedirectStorage.RULES_KEY];
    if (areaName === "sync" && rules) {
        State.rules = RedirectStorage.normalizeRules(rules.newValue);
        renderRules();
    }
    if (areaName === "local" && changes[RedirectStorage.LOGS_KEY]) renderLogs().catch(console.error);
}

// Applies a change to the stored rules. The page only updates if the save works.
async function commitRules(change) {
    try {
        State.rules = await RedirectStorage.updateRules(change);
        E["page-message"].hidden = true;
        return { saved: true };
    } catch (error) {
        return { saved: false, error: error.message };
    } finally {
        renderRules();
    }
}

async function commitFromList(change) {
    const result = await commitRules(change);
    if (!result.saved) showPageMessage(result.error, "error");
    return result.saved;
}

function cacheElements() {
    for (const id of [
        "rule-list", "empty-state", "new-rule-button", "import-button", "export-button", "import-file",
        "editor-backdrop", "editor-drawer", "editor-title", "close-editor-button", "cancel-button", "save-button",
        "rule-name", "rule-enabled", "destination", "source-list", "source-input", "add-source-button",
        "bulk-sources", "add-bulk-sources-button", "source-heading", "source-hint", "redirect-method",
        "top-level-only", "ignore-query-string", "ignore-fragment", "logging-enabled", "editor-message",
        "test-url", "test-button", "test-result", "clear-logs-button", "log-list",
        "app-shell", "page-message", "announcer", "import-dialog", "import-summary"
    ]) E[id] = document.getElementById(id);
    E.matchTypes = document.querySelectorAll('input[name="match-type"]');
    E.expandableSections = document.querySelectorAll(".bulk-section, .advanced-section");
}

function bindEvents() {
    E["new-rule-button"].addEventListener("click", openNewRule);
    E["close-editor-button"].addEventListener("click", requestCloseEditor);
    E["cancel-button"].addEventListener("click", requestCloseEditor);
    E["editor-backdrop"].addEventListener("click", requestCloseEditor);
    E["save-button"].addEventListener("click", saveRule);
    E["add-source-button"].addEventListener("click", addSingleSource);
    E["source-input"].addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); addSingleSource(); } });
    E["add-bulk-sources-button"].addEventListener("click", addBulkSources);
    E.matchTypes.forEach(input => input.addEventListener("change", updateSourceLabels));
    E["import-button"].addEventListener("click", () => E["import-file"].click());
    E["import-file"].addEventListener("change", importRules);
    E["export-button"].addEventListener("click", exportRules);
    E["test-button"].addEventListener("click", () => evaluateTestUrl());
    E["test-url"].addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); evaluateTestUrl(); } });
    E["clear-logs-button"].addEventListener("click", async () => {
        try {
            await RedirectStorage.clearLogs();
            await renderLogs();
        } catch (error) {
            showPageMessage(`Could not clear the log: ${error.message}`, "error");
        }
    });

    E.expandableSections.forEach(section => {
        section.addEventListener("toggle", () => {
            if (!section.open) return;

            // Let <details> finish laying out, then move the opened section
            // as high as the scrollable drawer allows.
            requestAnimationFrame(() => {
                section.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                    inline: "nearest"
                });
            });
        });
    });

    document.addEventListener("keydown", event => { if (event.key === "Escape" && E["editor-drawer"].classList.contains("open")) requestCloseEditor(); });
}

function renderRules() {
    // Rebuilding the cards would otherwise drop keyboard focus.
    const active = document.activeElement;
    const focusedId = active?.closest?.(".rule-card")?.dataset.ruleId;
    const focusedControl = active?.dataset?.control;
    E["rule-list"].replaceChildren();
    E["empty-state"].hidden = State.rules.length !== 0;
    State.rules.forEach((rule, index) => E["rule-list"].append(createRuleCard(rule, index)));
    if (focusedId && focusedControl) focusCardControl(focusedId, focusedControl);
}

function focusCardControl(ruleId, control) {
    const card = [...E["rule-list"].children].find(item => item.dataset.ruleId === ruleId);
    const target = card?.querySelector(`[data-control="${control}"]`);
    target?.focus();
    return Boolean(target);
}

function createRuleCard(rule, index) {
    const card = el("article", "rule-card");
    card.dataset.ruleId = rule.id;
    card.draggable = true;

    const drag = button("⋮⋮", "drag-handle", `Reorder ${rule.name}, priority ${index + 1}. Use the up and down arrow keys.`);
    drag.dataset.control = "drag";
    drag.addEventListener("keydown", event => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!step) return;
        event.preventDefault();
        moveRuleByStep(rule.id, step);
    });
    const toggleLabel = el("label", "switch");
    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.checked = rule.enabled;
    toggle.setAttribute("aria-label", `Enable ${rule.name}`);
    toggle.dataset.control = "toggle";
    toggle.addEventListener("change", () => toggleRule(rule, toggle.checked));
    toggleLabel.append(toggle, el("span", "switch-track"));

    const content = el("div", "rule-card-content");
    const heading = el("div", "rule-heading-row");
    const title = el("h3", "rule-name", rule.name);
    const priority = el("span", "priority-badge", `Priority ${index + 1}`);
    heading.append(title, priority);
    const meta = el("div", "rule-meta", `${rule.sources.length} source${rule.sources.length === 1 ? "" : "s"} · ${rule.matchType === "exact" ? "Exact URL" : "Host match"}`);
    const previewText = rule.sources.length ? `${rule.sources.slice(0, 4).join(", ")}${rule.sources.length > 4 ? ` and ${rule.sources.length - 4} more` : ""}` : "No sources configured";
    content.append(heading, meta, el("div", "source-preview", previewText), el("div", "destination-preview", rule.destination));

    const actions = el("div", "rule-actions");
    actions.append(
        actionButton("Edit", () => openEditRule(rule.id), "primary-small"),
        actionButton("Duplicate", () => duplicateRule(rule.id)),
        actionButton("Test", () => testRule(rule)),
        actionButton("Delete", () => deleteRule(rule.id), "danger-small")
    );
    for (const node of actions.children) {
        node.dataset.control = node.textContent.toLowerCase();
        node.setAttribute("aria-label", `${node.textContent} ${rule.name}`);
    }

    card.append(drag, toggleLabel, content, actions);
    attachDrag(card);
    return card;
}

function toggleRule(rule, enabled) {
    const cycle = RedirectMatcher.findCycle({ ...rule, enabled }, State.rules);
    if (cycle) {
        renderRules();
        return showPageMessage(`"${rule.name}" was not enabled. These rules would redirect in an endless loop: ${cycle.join(" → ")}.`, "error");
    }
    return commitFromList(rules => {
        const stored = rules.find(item => item.id === rule.id);
        if (!stored) throw new Error("This rule no longer exists.");
        stored.enabled = enabled;
        return rules;
    });
}

async function moveRuleByStep(id, step) {
    const saved = await commitFromList(rules => {
        const from = rules.findIndex(rule => rule.id === id);
        const to = from + step;
        if (from < 0 || to < 0 || to >= rules.length) return rules;
        const [moved] = rules.splice(from, 1);
        rules.splice(to, 0, moved);
        return rules;
    });
    const index = State.rules.findIndex(rule => rule.id === id);
    if (saved && index >= 0) E.announcer.textContent = `${State.rules[index].name} is now priority ${index + 1} of ${State.rules.length}.`;
}

function attachDrag(card) {
    card.addEventListener("dragstart", event => {
        State.draggedRuleId = card.dataset.ruleId;
        card.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", State.draggedRuleId);
    });
    card.addEventListener("dragend", clearDragStates);
    card.addEventListener("dragover", event => {
        // Ignore text, links and files dragged in from elsewhere.
        if (!State.draggedRuleId) return;
        event.preventDefault();
        if (card.dataset.ruleId === State.draggedRuleId) return;
        const before = event.clientY < card.getBoundingClientRect().top + card.offsetHeight / 2;
        card.classList.toggle("drag-over-before", before);
        card.classList.toggle("drag-over-after", !before);
    });
    card.addEventListener("dragleave", event => {
        if (!card.contains(event.relatedTarget)) card.classList.remove("drag-over-before", "drag-over-after");
    });
    card.addEventListener("drop", async event => {
        const draggedId = State.draggedRuleId;
        if (!draggedId) return;
        event.preventDefault();
        const targetId = card.dataset.ruleId;
        if (draggedId === targetId) return clearDragStates();
        const before = event.clientY < card.getBoundingClientRect().top + card.offsetHeight / 2;
        clearDragStates();
        await commitFromList(rules => {
            const moved = rules.find(rule => rule.id === draggedId);
            const others = rules.filter(rule => rule.id !== draggedId);
            const target = others.findIndex(rule => rule.id === targetId);
            if (!moved || target < 0) return rules;
            others.splice(before ? target : target + 1, 0, moved);
            return others;
        });
    });
}

function clearDragStates() {
    document.querySelectorAll(".rule-card").forEach(card => card.classList.remove("dragging", "drag-over-before", "drag-over-after"));
    State.draggedRuleId = null;
}

function openNewRule() {
    State.editingRuleId = null;
    populateEditor(RedirectStorage.createBlankRule());
    E["editor-title"].textContent = "New Rule";
    openEditor();
}

function openEditRule(id) {
    const rule = State.rules.find(item => item.id === id);
    if (!rule) return;
    State.editingRuleId = id;
    populateEditor(rule);
    E["editor-title"].textContent = "Edit Rule";
    openEditor();
}

function openEditor() {
    clearTimeout(State.closeTimer);
    State.returnFocus = document.activeElement;
    State.editorSnapshot = editorSnapshot();
    E["editor-backdrop"].hidden = false;
    E["editor-drawer"].hidden = false;
    requestAnimationFrame(() => {
        E["editor-backdrop"].classList.add("open");
        E["editor-drawer"].classList.add("open");
    });
    document.body.classList.add("drawer-open");
    E["app-shell"].inert = true;
    E["rule-name"].focus();
}

function editorSnapshot() {
    const { id, ...fields } = editorRule();
    return JSON.stringify([fields, E["source-input"].value.trim(), E["bulk-sources"].value.trim()]);
}

function requestCloseEditor() {
    if (editorSnapshot() !== State.editorSnapshot && !confirm("Discard your unsaved changes?")) return;
    closeEditor();
}

function closeEditor() {
    const ruleId = State.editingRuleId;
    E["editor-backdrop"].classList.remove("open");
    E["editor-drawer"].classList.remove("open");
    document.body.classList.remove("drawer-open");
    E["app-shell"].inert = false;
    if (State.returnFocus?.isConnected && State.returnFocus !== document.body) State.returnFocus.focus();
    else if (!focusCardControl(ruleId, "edit")) E["new-rule-button"].focus();
    State.returnFocus = null;
    State.closeTimer = setTimeout(() => {
        E["editor-backdrop"].hidden = true;
        E["editor-drawer"].hidden = true;
    }, 180);
    State.editingRuleId = null;
    State.sourceDrafts = [];
}

function populateEditor(rule) {
    E["rule-name"].value = rule.name || "";
    E["rule-enabled"].checked = rule.enabled !== false;
    E.destination.value = rule.destination || "";
    E.matchTypes.forEach(input => input.checked = input.value === rule.matchType);
    State.sourceDrafts = [...(rule.sources || [])];
    E["redirect-method"].value = rule.options?.redirectMethod === "newTab" ? "newTab" : "replace";
    E["top-level-only"].checked = rule.options?.topLevelOnly !== false;
    E["ignore-query-string"].checked = rule.options?.ignoreQueryString === true;
    E["ignore-fragment"].checked = rule.options?.ignoreFragment !== false;
    E["logging-enabled"].checked = rule.options?.loggingEnabled === true;
    E["source-input"].value = "";
    E["bulk-sources"].value = "";
    E["editor-message"].hidden = true;
    renderSources();
    updateSourceLabels();
}

function renderSources() {
    E["source-list"].replaceChildren();
    if (!State.sourceDrafts.length) return E["source-list"].append(el("div", "source-empty", "No sources added."));
    State.sourceDrafts.forEach((source, index) => {
        const row = el("div", "source-item");
        const remove = actionButton("Remove", () => { State.sourceDrafts.splice(index, 1); renderSources(); }, "remove-source");
        row.append(el("span", "", source), remove);
        E["source-list"].append(row);
    });
}

function matchType() {
    return [...E.matchTypes].find(input => input.checked)?.value || "host";
}

function updateSourceLabels() {
    const exact = matchType() === "exact";
    E["source-heading"].textContent = exact ? "Source URLs" : "Source hosts";
    E["source-hint"].textContent = exact ? "Enter complete URLs. https:// is assumed if you leave it out." : "Enter hosts such as bing.com or *.bing.com.";
    E["source-input"].placeholder = exact ? "https://example.com/" : "*.example.com";
}

function addSingleSource() {
    addSources([E["source-input"].value]);
    E["source-input"].value = "";
    E["source-input"].focus();
}

function addBulkSources() {
    addSources(E["bulk-sources"].value.split(/\r?\n/));
    E["bulk-sources"].value = "";
}

function addSources(values) {
    const type = matchType();
    const sources = [...State.sourceDrafts, ...values];
    State.sourceDrafts = RedirectStorage.cleanSources(
        type === "exact" ? sources.map(RedirectValidator.normalizeHttpUrl) : sources,
        type
    );
    renderSources();
}

function editorRule() {
    return {
        id: State.editingRuleId || RedirectStorage.createId(),
        name: E["rule-name"].value.trim(),
        enabled: E["rule-enabled"].checked,
        matchType: matchType(),
        sources: RedirectStorage.cleanSources(State.sourceDrafts, matchType()),
        destination: E.destination.value.trim(),
        options: {
            topLevelOnly: E["top-level-only"].checked,
            ignoreQueryString: E["ignore-query-string"].checked,
            ignoreFragment: E["ignore-fragment"].checked,
            redirectMethod: E["redirect-method"].value === "newTab" ? "newTab" : "replace",
            loggingEnabled: E["logging-enabled"].checked
        }
    };
}

async function saveRule() {
    // Text still waiting in the source fields counts as added.
    addSources([E["source-input"].value, ...E["bulk-sources"].value.split(/\r?\n/)]);
    E["source-input"].value = "";
    E["bulk-sources"].value = "";
    E.destination.value = RedirectValidator.normalizeHttpUrl(E.destination.value);

    const rule = editorRule();
    const validation = RedirectValidator.validateRule(rule, State.rules);
    if (!validation.valid) return showMessage(validation.errors.join("\n"), "error");

    E["save-button"].disabled = true;
    const result = await commitRules(rules => {
        const index = rules.findIndex(item => item.id === rule.id);
        if (index >= 0) rules[index] = rule;
        else rules.push(rule);
        return rules;
    });
    E["save-button"].disabled = false;

    if (!result.saved) return showMessage(result.error, "error");
    closeEditor();
    if (validation.warnings.length) showPageMessage(`Rule saved. ${validation.warnings.join(" ")}`, "warning");
}

function showPageMessage(message, type) {
    E["page-message"].hidden = false;
    E["page-message"].className = `editor-message page-message ${type}`;
    E["page-message"].textContent = message;
    E["page-message"].scrollIntoView({ block: "nearest" });
}

function showMessage(message, type) {
    E["editor-message"].hidden = false;
    E["editor-message"].className = `editor-message ${type}`;
    E["editor-message"].textContent = message;
}

async function duplicateRule(id) {
    const source = State.rules.find(item => item.id === id);
    if (!source) return;

    const copy = RedirectStorage.normalizeRule({
        ...JSON.parse(JSON.stringify(source)),
        id: RedirectStorage.createId(),
        name: `${source.name} Copy`,
        enabled: false
    });

    const saved = await commitFromList(rules => {
        const index = rules.findIndex(item => item.id === id);
        rules.splice(index < 0 ? rules.length : index + 1, 0, copy);
        return rules;
    });
    if (!saved) return;

    openEditRule(copy.id);
}

async function deleteRule(id) {
    const rule = State.rules.find(item => item.id === id);
    if (!rule || !confirm(`Delete "${rule.name}"?`)) return;
    await commitFromList(rules => rules.filter(item => item.id !== id));
}

function testRule(rule) {
    E["test-url"].value = rule.matchType === "exact" ? (rule.sources[0] || "") : `https://${String(rule.sources[0] || "").replace(/^\*\./, "www.")}/`;
    evaluateTestUrl(rule);
    E["test-url"].focus();
}

// expectedRule is set when testing from a rule card.
function evaluateTestUrl(expectedRule = null) {
    const value = RedirectValidator.normalizeHttpUrl(E["test-url"].value);
    if (!RedirectValidator.isHttpUrl(value)) {
        return testResult("Enter a valid host or HTTP/HTTPS URL.", "error");
    }
    E["test-url"].value = value;

    const match = RedirectMatcher.findFirstMatch(value, State.rules, { frameId: 0 });
    if (match) return showMatch(match, "matched", expectedRule);

    const disabledRules = State.rules.filter(rule => !rule.enabled).map(rule => ({ ...rule, enabled: true }));
    const disabledMatch = RedirectMatcher.findFirstMatch(value, disabledRules, { frameId: 0 });
    if (disabledMatch) return showMatch(disabledMatch, "disabled", expectedRule);

    testResult("No available rule matches this URL.", "no-match");
}

function showMatch(match, type, expectedRule) {
    const lines = [
        `Matched rule: ${match.rule.name}${type === "disabled" ? " (Disabled)" : ""}`,
        `Matched source: ${match.matchedSource}`,
        `Destination: ${match.destination}`
    ];
    if (expectedRule && expectedRule.id !== match.rule.id) {
        lines.push(expectedRule.enabled || type === "disabled"
            ? `"${expectedRule.name}" is not used for this URL because "${match.rule.name}" has a higher priority.`
            : `"${expectedRule.name}" is disabled, so "${match.rule.name}" is used.`);
    }
    E["test-result"].className = `test-result ${type}`;
    E["test-result"].replaceChildren(...lines.map(line => el("div", "", line)));
}

function testResult(text, type) {
    E["test-result"].className = `test-result ${type}`;
    E["test-result"].textContent = text;
}

function exportRules() {
    const data = { format: "redirect-manager-rules", version: 1, exportedAt: new Date().toISOString(), rules: State.rules };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "redirect-manager-rules.json";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}

async function importRules(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
        const imported = parseImport(await file.text());
        const choice = await askImportMode(imported.length);
        if (!choice) return;
        const saved = await commitFromList(rules => {
            const next = RedirectStorage.normalizeRules(choice === "replace" ? imported : [...rules, ...imported]);
            // Appended rules can form loops with the rules already here.
            next.slice(next.length - imported.length).forEach(rule => assertValidRule(rule, next));
            return next;
        });
        if (saved) showPageMessage(`Imported ${countRules(imported.length)}.`, "success");
    } catch (error) {
        showPageMessage(`Import failed: ${error.message}`, "error");
    }
}

function parseImport(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch { throw new Error("The file is not valid JSON."); }
    const raw = Array.isArray(parsed) ? parsed : parsed?.rules;
    if (!Array.isArray(raw)) throw new Error("The file does not contain a rules array.");
    if (!raw.length) throw new Error("The file contains no rules.");
    const invalid = raw.findIndex(item => !RedirectStorage.isObject(item));
    if (invalid >= 0) throw new Error(`Entry ${invalid + 1} is not a rule.`);
    const imported = RedirectStorage.normalizeRules(raw);
    imported.forEach(rule => assertValidRule(rule, imported));
    return imported;
}

function assertValidRule(rule, rules) {
    const { valid, errors } = RedirectValidator.validateRule(rule, rules);
    if (!valid) throw new Error(`${rule.name}: ${errors.join(" ")}`);
}

function countRules(count) {
    return `${count} rule${count === 1 ? "" : "s"}`;
}

// Resolves to "replace", "append", or "" when cancelled.
function askImportMode(count) {
    const dialog = E["import-dialog"];
    E["import-summary"].textContent = `The file contains ${countRules(count)}. You currently have ${countRules(State.rules.length)}.`;
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
}

async function renderLogs() {
    const logs = await RedirectStorage.loadLogs();
    E["log-list"].replaceChildren();
    if (!logs.length) return E["log-list"].append(el("div", "log-empty", "Log empty. Only rules with logging enabled appear."));
    for (const log of logs) {
        const item = el("div", "log-item");
        const header = el("div", "log-header");
        const time = document.createElement("time");
        time.dateTime = log.timestamp;
        time.textContent = new Date(log.timestamp).toLocaleString();
        header.append(el("strong", "", log.ruleName || "Unknown rule"), time);
        item.append(header, el("div", "log-url", `${log.source}  →  ${log.destination}`));
        E["log-list"].append(item);
    }
}

function el(tag, className = "", text = "") {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
}

function button(text, className, label) {
    const node = actionButton(text, () => {}, className);
    if (label) node.setAttribute("aria-label", label);
    return node;
}

function actionButton(text, onClick, className = "") {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = text;
    if (className) node.className = className;
    node.addEventListener("click", onClick);
    return node;
}
