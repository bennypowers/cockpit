/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";

import { type MultiTypeaheadSelectOption } from "cockpit-components-multi-typeahead-select";
import "cockpit-components-multi-typeahead-select";

@customElement('playground-multi-typeahead-demo')
export class MultiTypeaheadDemo extends LitElement {
    @state() accessor #notFoundIsString = false;
    @state() accessor #selected: (string | number)[] = [];
    @state() accessor #toggles = 0;
    @state() accessor #changes = 0;
    @state() accessor #options: MultiTypeaheadSelectOption[] = [];

    override createRenderRoot() {
        return this;
    }

    setOptions(options: MultiTypeaheadSelectOption[]) {
        this.#options = options;
    }

    #onAdd(e: CustomEvent) {
        this.#selected = [...this.#selected, e.detail.value];
    }

    #onRemove(e: CustomEvent) {
        this.#selected = this.#selected.filter(v => v != e.detail.value);
    }

    override render() {
        return html`
            <div>
                <cockpit-multi-typeahead-select
                    id="multi-typeahead-widget"
                    placeholder="Select flavors"
                    ?isScrollable=${true}
                    .noOptionsFoundMessage=${this.#notFoundIsString ? "Not found" : (val: string) => cockpit.format("'$0' not found", val)}
                    .options=${this.#options}
                    .selected=${this.#selected}
                    @add=${this.#onAdd}
                    @remove=${this.#onRemove}
                    @toggle=${() => { this.#toggles++ }}
                    @inputchange=${() => { this.#changes++ }}>
                </cockpit-multi-typeahead-select>
                <div>Selected: <span id="multi-value">${JSON.stringify(this.#selected)}</span></div>
                <div>Toggles: <span id="multi-toggles">${this.#toggles}</span></div>
                <div>Changes: <span id="multi-changes">${this.#changes}</span></div>
                <div class="pf-v6-c-check">
                    <input class="pf-v6-c-check__input" type="checkbox" id="notFoundIsStringMulti"
                        .checked=${this.#notFoundIsString}
                        @change=${(e: Event) => { this.#notFoundIsString = (e.target as HTMLInputElement).checked }} />
                    <label class="pf-v6-c-check__label" for="notFoundIsStringMulti">notFoundIsString</label>
                </div>
            </div>`;
    }
}

export function showMultiTypeaheadDemo(rootElement: HTMLElement) {
    const flavors: string[] = [
        "Alumni Swirl",
        "Apple Cobbler Crunch",
        "Arboretum Breeze",
        "August Pie",
        "Autumn Delight",
        "Bavarian Raspberry Crunch",
        "Berkey Brickle",
        "Birthday Bash",
        "Bittersweet Mint",
        "Black Cow",
        "Black Raspberry",
        "Blueberry Cheesecake",
        "Butter Pecan",
        "Candy Bar/Snickers",
        "Caramel Critters",
        "Centennial Vanilla Bean",
        "Cherry Cheesecake",
        "Cherry Chip",
        "Cherry Quist",
        "Cherry Sherbet",
        "Chocolate",
        "Chocolate Cherry Cordia",
        "Chocolate Chip",
        "Chocolate Chip Cheesecake",
        "Chocolate Chip Cookie Dough",
        "Chocolate Chocolate Nut",
        "Chocolate Marble",
        "Chocolate Marshmallow",
        "Chocolate Pretzel Crunch",
        "Chunky Chocolate",
        "Chunky Chocolate- Vanilla",
        "Coconut Chip",
        "Coffee Mocha Fudge",
        "Coffee w/Cream and Sugar",
        "Crazy Charlie Sundae Swirl",
        "Death By Chocolate",
        "Egg Nog",
        "Espresso Fudge Pie",
        "German Chocolate Cake",
        "Golden Chocolate Pecan",
        "Goo Goo Cluster",
        "Grape Sherbet",
        "Happy Happy Joy Joy",
        "Heath Bar Candy",
        "Just Fudge",
        "Kenney Beany Chocolate",
        "Lion Tracks",
        "LionS'more",
        "Mallo Cup",
        "Maple Nut",
        "Mint Nittany",
        "Monster Mash",
        "Orange Vanilla Sundae",
        "Palmer Mousseum With Almonds",
        "Peachy Paterno",
        "Peanut Butter Cup",
        "Peanut Butter Fudge Cluster",
        "Peanut Butter Marshmallow",
        "Peanut Butter Swirl",
        "Pecan Apple Danish",
        "Peppermint Stick",
        "Pistachio",
        "Pralines N Cream",
        "Pumpkin Pie",
        "Raspberry Fudge Torte",
        "Raspberry Parfait",
        "Rum Raisin",
        "Russ 'Digs' Roseberry",
        "Santa Fe Banana",
        "Scholar's Chip",
        "Sea Salt Chocolate Caramel",
        "Somerset Shortcake",
        "Southern Chocolate Pie",
        "Southern Pecan Cheesecake",
        "Strawberry",
        "Strawberry Cheesecake",
        "Teaberry",
        "Tin Roof Sundae",
        "Toasted Almond",
        "Toasted Almond Fudge",
        "Turtle Creek",
        "Vanilla",
        "White House",
        "Wicked Caramel Sundae",
        "WPSU Coffee Break",
    ];

    const options: MultiTypeaheadSelectOption[] = flavors.map((f, i) => ({ value: i + 1, content: f }));

    rootElement.innerHTML = '';
    const el = document.createElement('playground-multi-typeahead-demo') as MultiTypeaheadDemo;
    el.setOptions(options);
    rootElement.appendChild(el);
}

declare global {
    interface HTMLElementTagNameMap {
        'playground-multi-typeahead-demo': MultiTypeaheadDemo;
    }
}
