"use strict";

document.addEventListener("DOMContentLoaded", async () => {
    const list = document.getElementById("popup-rule-list");
    document.getElementById("manage-rules-button").addEventListener("click", () => chrome.runtime.openOptionsPage());
    const message = document.getElementById("popup-message");
    const showError = text => { message.textContent = text; message.hidden = !text; };

    let rules;
    try {
        rules = await RedirectStorage.loadRules();
    } catch (error) {
        showError(`Could not load rules: ${error.message}`);
        return;
    }
    if (!rules.length) {
        const empty = document.createElement("div");
        empty.className = "popup-empty";
        empty.textContent = "No redirect rules.";
        list.append(empty);
        return;
    }
    for (const rule of rules) {
        const row = document.createElement("label");
        row.className = "popup-rule";
        const text = document.createElement("span");
        text.className = "popup-rule-text";
        const name = document.createElement("strong");
        name.textContent = rule.name;
        const count = document.createElement("small");
        count.textContent = `${rule.sources.length} source${rule.sources.length === 1 ? "" : "s"}`;
        text.append(name, count);
        const toggle = document.createElement("input");
        toggle.type = "checkbox";
        toggle.checked = rule.enabled;
        toggle.addEventListener("change", async () => {
            const enabled = toggle.checked;
            try {
                await RedirectStorage.setRuleEnabled(rule.id, enabled);
                showError("");
            } catch (error) {
                toggle.checked = !enabled;
                showError(error.message);
            }
        });
        row.append(text, toggle);
        list.append(row);
    }
});
