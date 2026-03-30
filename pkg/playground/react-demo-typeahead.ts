/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";

import { type TypeaheadSelectOption } from "cockpit-components-typeahead-select";
import "cockpit-components-typeahead-select";

@customElement('playground-typeahead-demo')
export class TypeaheadDemo extends LitElement {
    @state() accessor #isCreatable = false;
    @state() accessor #notFoundIsString = false;
    @state() accessor #value: string | number | null = null;
    @state() accessor #toggles = 0;
    @state() accessor #changes = 0;
    @state() accessor #options: TypeaheadSelectOption[] = [];

    override createRenderRoot() {
        return this;
    }

    setOptions(options: TypeaheadSelectOption[]) {
        this.#options = options;
    }

    #onSelect(e: CustomEvent) {
        this.#value = e.detail.value;
    }

    override render() {
        return html`
            <div>
                <cockpit-typeahead-select
                    id="typeahead-widget"
                    placeholder="Select a state"
                    ?isScrollable=${true}
                    .noOptionsFoundMessage=${this.#notFoundIsString ? "Not found" : (val: string) => cockpit.format("'$0' not found", val)}
                    ?isCreatable=${this.#isCreatable}
                    .createOptionMessage=${(val: string) => cockpit.format("Create $0", val)}
                    .onClearSelection=${() => { this.#value = null }}
                    .selectOptions=${this.#options}
                    .selected=${this.#value}
                    @select=${this.#onSelect}
                    @toggle=${() => { this.#toggles++ }}
                    @inputchange=${() => { this.#changes++ }}>
                </cockpit-typeahead-select>
                <div>Selected: <span id="value">${this.#value || "-"}</span></div>
                <div>Toggles: <span id="toggles">${this.#toggles}</span></div>
                <div>Changes: <span id="changes">${this.#changes}</span></div>
                <div class="pf-v6-c-check">
                    <input class="pf-v6-c-check__input" type="checkbox" id="isCreatable"
                        .checked=${this.#isCreatable}
                        @change=${(e: Event) => { this.#isCreatable = (e.target as HTMLInputElement).checked }} />
                    <label class="pf-v6-c-check__label" for="isCreatable">isCreatable</label>
                </div>
                <div class="pf-v6-c-check">
                    <input class="pf-v6-c-check__input" type="checkbox" id="notFoundIsString"
                        .checked=${this.#notFoundIsString}
                        @change=${(e: Event) => { this.#notFoundIsString = (e.target as HTMLInputElement).checked }} />
                    <label class="pf-v6-c-check__label" for="notFoundIsString">notFoundIsString</label>
                </div>
            </div>`;
    }
}

export function showTypeaheadDemo(rootElement: HTMLElement) {
    const states: Record<string, string> = {
        AL: "Alabama",
        AK: "Alaska",
        AZ: "Arizona",
        AR: "Arkansas",
        CA: "California",
        CO: "Colorado",
        CT: "Connecticut",
        DE: "Delaware",
        FL: "Florida",
        GA: "Georgia",
        HI: "Hawaii",
        ID: "Idaho",
        IL: "Illinois",
        IN: "Indiana",
        IA: "Iowa",
        KS: "Kansas",
        KY: "Kentucky",
        LA: "Louisiana",
        ME: "Maine",
        MD: "Maryland",
        MA: "Massachusetts",
        MI: "Michigan",
        MN: "Minnesota",
        MS: "Mississippi",
        MO: "Missouri",
        MT: "Montana",
        NE: "Nebraska",
        NV: "Nevada",
        NH: "New Hampshire",
        NJ: "New Jersey",
        NM: "New Mexico",
        NY: "New York",
        NC: "North Carolina",
        ND: "North Dakota",
        OH: "Ohio",
        OK: "Oklahoma",
        OR: "Oregon",
        PA: "Pennsylvania",
        RI: "Rhode Island",
        SC: "South Carolina",
        SD: "South Dakota",
        TN: "Tennessee",
        TX: "Texas",
        UT: "Utah",
        VT: "Vermont",
        VA: "Virginia",
        WA: "Washington",
        WV: "West Virginia",
        WI: "Wisconsin",
        WY: "Wyoming",
    };

    const options: TypeaheadSelectOption[] = [];
    let last = "";

    options.push({ value: "start", content: "The Start" });

    for (const st of Object.keys(states).sort()) {
        if (st[0] != last) {
            options.push({ decorator: "divider", key: "_divider-" + st });
            options.push({
                decorator: "header",
                key: "_header-" + st,
                content: "Starting with " + st[0]
            });
            last = st[0];
        }
        options.push({ value: st, content: states[st] });
    }

    options.push({ decorator: "divider", key: "_divider-end" });
    options.push({ value: "end", content: "The End" });

    rootElement.innerHTML = '';
    const el = document.createElement('playground-typeahead-demo') as TypeaheadDemo;
    el.setOptions(options);
    rootElement.appendChild(el);
}

declare global {
    interface HTMLElementTagNameMap {
        'playground-typeahead-demo': TypeaheadDemo;
    }
}
