/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { Status } from "notifications";
import { Location, encode_location, ManifestItem } from "./util.js";
import { ShellState } from "./state";
import { ManifestKeyword } from "./manifests";

const _ = cockpit.gettext;

@customElement('cockpit-sidebar-toggle')
export class SidebarToggle extends LitElement {
    @state() accessor #active = false;

    #handleClickOutside = (ev: Event) => {
        if ((ev.target as Element).id == "nav-system-item")
            return;
        this.#active = false;
    };

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        window.addEventListener("blur", this.#handleClickOutside);
        window.addEventListener("click", this.#handleClickOutside);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener("blur", this.#handleClickOutside);
        window.removeEventListener("click", this.#handleClickOutside);
    }

    override updated() {
        document.getElementById("nav-system")!.classList.toggle("interact", this.#active);
    }

    override render() {
        return html`
            <pf-v6-button
                class="pf-v6-c-select__toggle ct-nav-toggle ${this.#active ? 'active' : ''}"
                id="nav-system-item"
                variant="plain"
                @click=${() => { this.#active = !this.#active }}>
                <pf-v6-icon icon="container-node" set="fas" size="xl"></pf-v6-icon>
                ${_("System")}
            </pf-v6-button>`;
    }
}

interface ItemGroup<T> {
    name: string;
    items: T[];
    action?: {
        label: string;
        target: Partial<Location>;
    } | undefined;
}

interface PageKeyword {
    keyword: string;
    score: number;
    goto: string | null;
}

interface PageItem extends ManifestItem {
    keyword: PageKeyword;
}

function splitText(text: string, term: string): [string, string, string] {
    const b = text.toLowerCase().indexOf(term);
    const e = b + term.length;
    return [text.substring(0, b), text.substring(b, e), text.substring(e, text.length)];
}

@customElement('cockpit-page-nav')
export class PageNav extends LitElement {
    @property({ attribute: false }) accessor state!: ShellState;
    @state() accessor #search = '';

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const sel = "host-apps";
        const navigate_apps = (ev: KeyboardEvent) => {
            if (ev.key == "Enter") {
                const cur = document.activeElement;
                if (cur instanceof HTMLInputElement) {
                    const el = document.querySelector<HTMLElement>("#" + sel + " li:first-of-type a");
                    el?.click();
                } else if (cur instanceof HTMLElement) {
                    cur.click();
                }
            } else if (ev.key == "ArrowDown") {
                this.#focusNextItem(sel, 0, 1);
            } else if (ev.key == "ArrowUp") {
                this.#focusNextItem(sel, -1, -1);
            } else if (ev.key == "Escape") {
                this.#search = "";
                document.querySelector<HTMLElement>("#" + sel + " .pf-v6-c-text-input-group__text-input")?.focus();
            }
        };
        document.getElementById(sel)?.addEventListener("keyup", navigate_apps);
    }

    #focusNextItem(sel: string, begin: number, step: number) {
        const cur = document.activeElement;
        const all = Array.from(document.querySelectorAll<HTMLElement>("#" + sel + " li a"));
        if (cur instanceof HTMLInputElement && all.length > 0) {
            if (begin < 0) begin = all.length - 1;
            all[begin].focus();
        } else {
            let i = all.findIndex(item => item === cur);
            i += step;
            if (i < 0 || i >= all.length)
                document.querySelector<HTMLElement>("#" + sel + " .pf-v6-c-text-input-group__text-input")?.focus();
            else
                all[i].focus();
        }
    }

    #keywordFilter(item: ManifestItem, term: string): PageItem | null {
        function keyword_relevance(current_best: PageKeyword, item: ManifestKeyword) {
            const translate = item.translate || false;
            const weight = item.weight || 0;
            let score: number;
            let _m = "";
            let best: PageKeyword = { keyword: "", score: -1, goto: null };
            item.matches.forEach(m => {
                if (translate) _m = _(m);
                score = -1;
                if (translate && _m.indexOf(term) == 0) score = 4 + weight;
                else if (m.indexOf(term) == 0) score = 3 + weight;
                else if (term.length >= 3) {
                    if (translate && _m.indexOf(term) >= 0) score = 2 + weight;
                    else if (m.indexOf(term) >= 0) score = 1 + weight;
                }
                if (score > best.score) {
                    best = { keyword: m, score, goto: item.goto || null };
                }
            });
            if (best.score > current_best.score) current_best = best;
            return current_best;
        }

        const new_item: PageItem = Object.assign({ keyword: { keyword: "", score: -1, goto: null } }, item);
        if (!term) return new_item;
        const best_keyword = new_item.keywords.reduce(keyword_relevance, { keyword: "", score: -1, goto: null });
        if (best_keyword.score > -1) {
            new_item.keyword = best_keyword;
            return new_item;
        }
        return null;
    }

    override render() {
        const { current_machine, current_manifest_item, current_machine_manifest_items, page_status } = this.state;
        if (!current_machine || current_machine.state != "connected") return nothing;

        cockpit.assert(current_machine_manifest_items && current_manifest_item);

        const raw_groups: ItemGroup<ManifestItem>[] = [
            { name: _("Apps"), items: current_machine_manifest_items.ordered("dashboard") },
            { name: _("System"), items: current_machine_manifest_items.ordered("menu") },
            { name: _("Tools"), items: current_machine_manifest_items.ordered("tools") },
        ].filter(i => i.items.length > 0);

        if (current_machine_manifest_items.items.apps && raw_groups.length === 3)
            raw_groups[0].action = {
                label: _("Edit"),
                target: { host: current_machine.address, path: current_machine_manifest_items.items.apps.path },
            };

        const term = this.#search.toLowerCase();
        const groups: ItemGroup<PageItem>[] = [];
        raw_groups.forEach(g => {
            const new_items = g.items.map(i => this.#keywordFilter(i, term)).filter(i => i != null);
            new_items.sort((a, b) => b.keyword.score - a.keyword.score);
            if (new_items.length > 0)
                groups.push({ name: g.name, items: new_items, action: g.action });
        });

        return html`
            <pf-v6-text-input placeholder=${_("Search")} .value=${this.#search}
                @input=${(e: InputEvent) => { this.#search = (e.target as HTMLInputElement).value }}
                class="search">
            </pf-v6-text-input>
            <pf-v6-navigation>
                ${groups.map(g => html`
                    <section class="pf-v6-c-nav__section" aria-labelledby=${"section-title-" + g.name}>
                        <div class="nav-group-heading">
                            <h2 class="pf-v6-c-nav__section-title" id=${"section-title-" + g.name}>${g.name}</h2>
                            ${g.action ? html`
                                <a class="pf-v6-c-nav__section-title nav-item"
                                   href=${encode_location(g.action.target)}
                                   @click=${(ev: Event) => { this.state.jump(g.action!.target); ev.preventDefault() }}>
                                    ${g.action.label}
                                </a>` : nothing}
                        </div>
                        <ul class="pf-v6-c-nav__list">
                            ${g.items.map(item => {
                                const active = current_manifest_item?.path === item.path;
                                let path = item.path;
                                let hash = item.hash;
                                if (item.keyword.goto) {
                                    if (item.keyword.goto[0] === "/") path = item.keyword.goto.substring(1);
                                    else hash = item.keyword.goto;
                                }
                                let status: Status | null = null;
                                if (page_status[current_machine!.key])
                                    status = page_status[current_machine!.key][item.path];
                                const target_location = { host: current_machine!.address, path, hash };
                                const name_matches = item.keyword.keyword === item.label.toLowerCase();

                                return html`
                                    <li class="pf-v6-c-nav__item nav-item">
                                        <a class="pf-v6-c-nav__link ${active ? 'pf-m-current' : ''}"
                                           aria-current=${active ? 'page' : nothing}
                                           href=${encode_location(target_location)}
                                           @click=${(ev: Event) => { this.state.jump(target_location); ev.preventDefault() }}>
                                            <span class="pf-v6-c-nav__link-text">
                                                <span class="nav-item-name">${item.label}</span>
                                            </span>
                                            <span class="pf-v6-c-nav__link-icon">
                                                ${status?.type ? this.#renderStatus(status, item.label) : nothing}
                                            </span>
                                            ${!name_matches && item.keyword.keyword ? html`
                                                <span class="nav-item-hint nav-item-hint-contains">
                                                    ${_("Contains:")} ${this.#renderFormatted(item.keyword.keyword, term)}
                                                </span>` : nothing}
                                        </a>
                                    </li>`;
                            })}
                        </ul>
                    </section>
                `)}
                ${groups.length < 1 ? html`<span class="non-menu-item no-results">${_("No results found")}</span>` : nothing}
                ${this.#search !== "" ? html`
                    <span class="non-menu-item">
                        <pf-v6-button variant="link" @click=${() => { this.#search = '' }} class="nav-item-hint">
                            ${_("Clear search")}
                        </pf-v6-button>
                    </span>` : nothing}
            </pf-v6-navigation>`;
    }

    #renderStatus(status: Status, name: string) {
        const desc = name.toLowerCase().split(" ").concat([status.type || ""]).join("-");
        const color = status.type == "error" ? "#f54f42" : status.type == "warning" ? "#f0ab00" : "#73bcf7";
        const icon = status.type == "error" ? "exclamation-circle"
            : status.type == "warning" ? "exclamation-triangle"
            : "info-circle";
        return html`
            <span id=${desc} class="nav-item-status" title=${status.title}>
                <pf-v6-icon icon=${icon} set="fas" style="color: ${color}"></pf-v6-icon>
            </span>`;
    }

    #renderFormatted(keyword: string, term: string) {
        const [before, match, after] = splitText(keyword, term);
        return html`${before}<mark>${match}</mark>${after}`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-sidebar-toggle': SidebarToggle;
        'cockpit-page-nav': PageNav;
    }
}
