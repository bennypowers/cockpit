/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import client from "./client";

import {
    decode_filename, block_short_name, fmt_size,
    reset_available_spaces
} from "./utils.js";
import { StorageButton, StorageBarMenu, StorageMenuItem, StorageSize } from "./storage-controls.js";
import { MultipathAlert } from "./multipath.js";
import { JobsPanel } from "./jobs-panel.js";

const _ = cockpit.gettext;

/* PAGES and CARDS - see original comment block in pages.jsx for full docs */

let pages: Map<string, any> | null = null;
let crossrefs: Map<any, any[]> | null = null;

export const PAGE_CATEGORY_PHYSICAL = 1;
export const PAGE_CATEGORY_VIRTUAL = 2;
export const PAGE_CATEGORY_NETWORK = 3;

export function reset_pages() {
    pages = new Map();
    crossrefs = new Map();
    reset_available_spaces();
}

function name_from_card(card: any): string | null {
    if (!card) return null;
    return name_from_card(card.next) || card.page_name;
}

function icon_from_card(card: any): any {
    if (!card) return null;
    return icon_from_card(card.next) || card.page_icon;
}

function category_from_card(card: any): number | null {
    if (!card) return null;
    return category_from_card(card.next) || card.page_category;
}

function key_from_card(card: any): string | null {
    if (!card) return null;
    return key_from_card(card.next) || card.page_key;
}

function location_from_card(card: any): string[] | null {
    if (!card) return null;
    return location_from_card(card.next) || card.page_location;
}

function size_from_card(card: any): number | null {
    if (!card) return null;
    if (card.page_size) return card.page_size;
    return size_from_card(card.next);
}

const not_found_page: any = { name: _("Not found"), parent: null, children: [], card: null, options: {}, location: null, columns: [] };

export function new_page(parent: any, card: any, options?: any) {
    const page: any = {
        location: location_from_card(card),
        name: name_from_card(card),
        icon: icon_from_card(card),
        category: category_from_card(card),
        key: key_from_card(card),
        parent,
        children: [],
        card,
        options: options || {},
    };
    page.columns = [
        card.title,
        card.location,
        size_from_card(card),
    ];
    if (parent)
        parent.children.push(page);
    while (card) {
        card.page = page;
        card = card.next;
    }
    if (page.location) {
        pages!.set(JSON.stringify(page.location), page);
        if (page.location.length == 0) {
            not_found_page.parent = page;
        }
    }
    return page;
}

export function new_card({
    title, location, next,
    type_extra, id_extra,
    page_name, page_icon, page_category, page_key, page_location, page_size,
    page_block,
    for_summary,
    has_warning, has_danger, job_path,
    component, props,
    actions,
}: any) {
    if (page_block) {
        page_location = [block_location(page_block)];
        page_name = block_short_name(page_block);
        page_size = page_block.Size;
        job_path = page_block.path;
    }
    return {
        title,
        location,
        next,
        type_extra,
        page_name,
        page_icon,
        page_category: page_category || PAGE_CATEGORY_PHYSICAL,
        page_key,
        page_location,
        page_size,
        for_summary,
        component,
        props,
        has_warning,
        has_danger,
        job_path,
        actions: actions ? actions.filter((a: any) => !!a) : null,
        id_extra,
    };
}

export function register_crossref(crossref: any) {
    const val = crossrefs!.get(crossref.key) || [];
    crossref.actions = crossref.actions ? crossref.actions.filter((a: any) => !!a) : null;
    val.push(crossref);
    crossrefs!.set(crossref.key, val);
}

export function get_crossrefs(key: any) {
    return crossrefs?.get(key);
}

// Initialize the not_found_page card now that new_card is defined
not_found_page.card = new_card({
    page_name: _("Not found"),
    component: (_props: any) => html`
        <div data-test-card-title="Not found">
            <div class="pf-v6-c-card__body">${_("Not found")}</div>
        </div>`,
    props: {},
});
not_found_page.card.page = not_found_page;

export function get_page_from_location(location: string[]) {
    return pages?.get(JSON.stringify(location)) || not_found_page;
}

export function navigate_away_from_card(card: any) {
    if (!card) return;
    const loc = cockpit.location;
    const page = card.page;
    if (page.parent && JSON.stringify(loc.path) == JSON.stringify(page.location))
        loc.go(page.parent.location);
}

export function navigate_to_new_card_location(card: any, location: string[]) {
    if (!card) return;
    const loc = cockpit.location;
    const page = card.page;
    if (JSON.stringify(loc.path) == JSON.stringify(page.location))
        loc.go(location);
}

// --- Menu/action rendering helpers ---

function make_menu_item(action: any): TemplateResult {
    return StorageMenuItem({
        onClick: () => action.action(true),
        danger: action.danger,
        excuse: action.excuse,
        children: action.title,
    });
}

function make_page_kebab(page: any): TemplateResult | typeof nothing {
    const items: TemplateResult[] = [];

    function card_item_group(card: any): TemplateResult | null {
        const a = card.actions || [];
        if (a.length > 0) {
            const menuItems = html`${a.map(make_menu_item)}`;
            if (card.title) {
                return html`
                    <div class="pf-v6-c-menu__group">
                        <div class="pf-v6-c-menu__group-title storage-menu-title">${card.title}</div>
                        ${menuItems}
                    </div>`;
            }
            return menuItems;
        }
        return null;
    }

    let c = page.card;
    while (c) {
        const g = card_item_group(c);
        if (g) {
            if (items.length > 0)
                items.push(html`<hr class="pf-v6-c-divider" />`);
            items.push(g);
        }
        c = c.next;
    }

    if (items.length == 0)
        return nothing;

    return StorageBarMenu({ menuItems: html`${items}`, isKebab: true });
}

function make_actions_kebab(actions: any[]): TemplateResult | typeof nothing {
    if (!actions || actions.length == 0)
        return nothing;

    return StorageBarMenu({ menuItems: html`${actions.map(make_menu_item)}`, isKebab: true });
}

// --- Narrow media query ---

let narrow_query: MediaQueryList | null = null;

function isNarrow(): boolean {
    if (!narrow_query) {
        const val = window.getComputedStyle(window.document.body).getPropertyValue("--pf-t--global--breakpoint--md");
        narrow_query = window.matchMedia(`(max-width: ${val})`);
    }
    return narrow_query.matches;
}

// Exported for components that need to react to narrow changes
export function useIsNarrow(_onChange?: () => void): boolean {
    // In Lit, components should listen to the media query themselves if needed.
    // This is a simple synchronous check.
    return isNarrow();
}

// --- Actions ---

export function Actions({ actions, onlyMenu }: { actions: any[], onlyMenu?: boolean }): TemplateResult | typeof nothing {
    const narrow = isNarrow();

    function for_menu(action: any) {
        if (onlyMenu || narrow) return true;
        if (action.danger) return true;
        return false;
    }

    const buttons: TemplateResult[] = [];
    const items: TemplateResult[] = [];

    if (!actions)
        return nothing;

    for (const action of actions) {
        if (for_menu(action))
            items.push(make_menu_item(action));
        else
            buttons.push(StorageButton({
                onClick: () => action.action(false),
                kind: action.danger ? "danger" : undefined,
                excuse: action.excuse,
                spinner: action.spinner,
                children: action.title,
            }));
    }

    if (items.length > 0)
        buttons.push(StorageBarMenu({ menuItems: html`${items}`, isKebab: true }) as TemplateResult);

    return html`${buttons}`;
}

// --- Page type/name helpers ---

function page_type_extra(page: any) {
    const extra: string[] = [];
    let c = page.card;
    while (c) {
        if (c.type_extra) extra.push(c.type_extra);
        c = c.next;
    }
    return extra;
}

function page_type(page: any) {
    const type = page.card.title;
    const extra = page_type_extra(page);
    return extra.length > 0 ? type + " (" + extra.join(", ") + ")" : type;
}

function page_block_summary_1(page: any) {
    let description: string | null = null;
    const extra: string[] = [];
    for (let card = page.card; card; card = card.next) {
        if (card.for_summary) {
            description = card.id_extra || card.title;
            break;
        }
        if (card.type_extra) extra.push(card.type_extra);
    }
    if (description && extra.length > 0)
        description += " (" + extra.join(", ") + ")";
    return description;
}

function page_block_summary(page: any) {
    const desc1 = page_block_summary_1(page);
    const desc2 = page.parent && page.parent.parent && page_block_summary_1(page.parent);
    if (desc1 && desc2) return desc1 + " - " + desc2;
    return desc1 || desc2;
}

function page_id_extra(page: any) {
    let extra = "";
    let c = page.card;
    while (c) {
        if (c.id_extra) extra += " " + c.id_extra;
        c = c.next;
    }
    return extra;
}

function page_display_name(page: any) {
    const name = page.name;
    const extra = page_id_extra(page);
    return extra ? name + " - " + extra : name;
}

// --- PageTable ---

@customElement('storage-page-table')
export class PageTableElement extends LitElement {
    @property() accessor emptyCaption = '';
    @property() accessor aria_label = '';
    @property({ attribute: false }) accessor pages: any[] | null = null;
    @property({ attribute: false }) accessor crossrefs: any[] | null = null;
    @property({ type: Boolean }) accessor sorted = true;
    @property({ type: Boolean }) accessor show_icons = false;

    @state() accessor #collapsed = true;

    #firstKeys: Set<string> | false = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        narrow_query?.addEventListener("change", () => {
            this.#firstKeys = false;
            this.requestUpdate();
        });
    }

    override render() {
        const narrow = isNarrow();
        let rows: TemplateResult[] = [];
        const row_keys = new Set<string>();

        const make_row = (page: any, crossref: any, level: number, border: boolean, key: string) => {
            function card_has_danger(card: any): boolean {
                return card ? (card.has_danger || card_has_danger(card.next)) : false;
            }
            function card_has_warning(card: any): boolean {
                return card ? (card.has_warning || card_has_warning(card.next)) : false;
            }
            function card_has_job(card: any): boolean {
                return card ? (client.path_jobs[card.job_path] || card_has_job(card.next)) : false;
            }

            let info = nothing as TemplateResult | typeof nothing;
            if (card_has_job(page.card))
                info = html`<span class="pf-v6-c-spinner pf-m-md" role="progressbar"></span>`;
            if (card_has_danger(page.card))
                info = html`<pf-v6-icon icon="exclamation-circle" set="fas" class="ct-icon-times-circle"></pf-v6-icon>${info}`;
            else if (card_has_warning(page.card))
                info = html`<pf-v6-icon icon="exclamation-triangle" set="fas" class="ct-icon-exclamation-triangle"></pf-v6-icon>${info}`;

            const icon = (this.show_icons && page.icon) ? page.icon() : nothing;
            const name = crossref ? page.name : page_display_name(page);
            const type = crossref ? page_block_summary(page) : page_type(page);
            const location = crossref ? crossref.extra : page.columns[1];
            let size: any = crossref ? crossref.size : page.columns[2];
            const actions = crossref ? make_actions_kebab(crossref.actions) : make_page_kebab(page);

            if (typeof size === "number") {
                size = narrow
                    ? html`<span class="usage-text">${fmt_size(size)}</span>`
                    : StorageSize({ size });
            }

            function location_link(id: string, loc: any) {
                if (!loc) return nothing;
                if (typeof loc == "string") return loc;
                if (!loc.to) return loc.label;
                return html`<pf-v6-button variant="link" inline
                    @click=${() => cockpit.location.go(loc.to)}>${loc.label}</pf-v6-button>`;
            }

            const is_new = this.#firstKeys !== false && !this.#firstKeys.has(key);
            row_keys.add(key);

            if (narrow) {
                rows.push(html`
                    <div class="pf-v6-c-card pf-m-plain ct-small-table-card ${is_new ? 'ct-new-item' : ''}"
                         data-test-row-name=${name}
                         data-test-row-location=${location?.label || location || nothing}>
                        <div class="pf-v6-c-card__body">
                            <div class="pf-v6-l-split pf-m-gutter">
                                ${icon !== nothing ? html`<div class="pf-v6-l-split__item">${icon}</div>` : nothing}
                                <div class="pf-v6-l-split__item pf-m-fill">
                                    ${location_link("id-link", { to: page.location, label: html`<strong>${name}</strong>` })}
                                    ${info}
                                </div>
                                <div class="pf-v6-l-split__item">${actions}</div>
                            </div>
                            <div class="pf-v6-l-split pf-m-gutter pf-m-wrap">
                                <div class="pf-v6-l-split__item">${type}</div>
                                <div class="pf-v6-l-split__item pf-m-fill">${location_link("location-link", location)}</div>
                                <div class="pf-v6-l-split__item pf-m-fill" style="text-align: end">${size}</div>
                            </div>
                        </div>
                    </div>`);
            } else {
                const iconTd = this.show_icons ? html`<pf-v6-td class="storage-device-icon">${icon}</pf-v6-td>` : nothing;
                rows.push(html`
                    <pf-v6-tr class="${border ? '' : 'remove-border'} ${is_new ? 'ct-new-item' : ''}"
                        data-test-row-name=${name}
                        data-test-row-location=${location?.label || location || nothing}>
                        ${iconTd}
                        <pf-v6-td>
                            <div class="indent" style="--level: ${level}">
                                ${location_link("id-link", { to: page.location, label: name })}
                                ${info}
                            </div>
                        </pf-v6-td>
                        <pf-v6-td style="white-space: nowrap">${type}</pf-v6-td>
                        <pf-v6-td style="white-space: nowrap">${location_link("location-link", location)}</pf-v6-td>
                        <pf-v6-td class="storage-size-column">${size}</pf-v6-td>
                        <pf-v6-td class="pf-v6-c-table__action">${actions || html`<div></div>`}</pf-v6-td>
                    </pf-v6-tr>`);
            }
        };

        function page_compare(a: any, b: any) {
            if (a.category < b.category) return -1;
            if (a.category > b.category) return 1;
            return a.name.localeCompare(b.name);
        }

        function sort(things: any[], accessor: (t: any) => any, doSort: any) {
            if (doSort === false) return things;
            return things.slice().sort((a, b) => page_compare(accessor(a), accessor(b)));
        }

        const make_page_rows = (pages: any[], level: number, last_has_border: boolean, key: string, doSort: any) => {
            const sorted_pages = sort(pages, p => p, doSort);
            for (const p of sorted_pages) {
                const is_last = (level == 0 || p == sorted_pages[pages.length - 1]);
                const p_key = key + ":" + (p.key || p.name);
                make_row(p, null, level, is_last && p.children.length == 0 && last_has_border, p_key);
                make_page_rows(p.children, level + 1, is_last && last_has_border, p_key, p.options.sorted);
            }
        };

        const make_crossref_rows = (crossrefs: any[]) => {
            for (const c of sort(crossrefs, c => c.card.page, this.sorted))
                make_row(c.card.page, c, 0, true, c.card.page.name);
        };

        if (this.pages)
            make_page_rows(this.pages, 0, true, "", this.sorted);
        else if (this.crossrefs)
            make_crossref_rows(this.crossrefs);

        if (this.#firstKeys === false)
            this.#firstKeys = row_keys;
        else {
            this.#firstKeys.forEach(v => {
                if (!row_keys.has(v))
                    this.#firstKeys && (this.#firstKeys as Set<string>).delete(v);
            });
        }

        if (rows.length == 0) {
            return html`
                <div class="pf-v6-c-empty-state">
                    <div class="pf-v6-c-empty-state__body">${this.emptyCaption}</div>
                </div>`;
        }

        let show_all_button = nothing;
        if (rows.length > 50 && this.#collapsed) {
            show_all_button = html`
                <div class="pf-v6-l-bullseye">
                    <pf-v6-button variant="link" @click=${() => { this.#collapsed = false }}>
                        ${cockpit.format(_("Show all $0 rows"), rows.length)}
                    </pf-v6-button>
                </div>`;
            rows = rows.slice(0, 50);
        }

        if (narrow) {
            return html`${rows}${show_all_button}`;
        }

        return html`
            <pf-v6-table compact class="page-table" aria-label=${this.aria_label || nothing}>
                ${this.pages ? html`
                    <pf-v6-thead>
                        <pf-v6-tr>
                            ${this.show_icons ? html`<pf-v6-th aria-label=${_("Category")}></pf-v6-th>` : nothing}
                            <pf-v6-th>${_("ID")}</pf-v6-th>
                            <pf-v6-th>${_("Type")}</pf-v6-th>
                            <pf-v6-th>${_("Location")}</pf-v6-th>
                            <pf-v6-th class="storage-size-column-header">${_("Size")}</pf-v6-th>
                            <pf-v6-th aria-label=${_("Actions")}></pf-v6-th>
                        </pf-v6-tr>
                    </pf-v6-thead>
                ` : nothing}
                <pf-v6-tbody>${rows}</pf-v6-tbody>
            </pf-v6-table>
            ${show_all_button}`;
    }
}

// Convenience wrapper functions matching the old React component API

export function PageTable(props: {
    emptyCaption?: string;
    aria_label?: string;
    pages?: any[];
    crossrefs?: any[];
    sorted?: boolean;
    show_icons?: boolean;
}): TemplateResult {
    return html`<storage-page-table
        emptyCaption=${props.emptyCaption || nothing}
        aria_label=${props.aria_label || nothing}
        .pages=${props.pages || null}
        .crossrefs=${props.crossrefs || null}
        ?sorted=${props.sorted !== false}
        ?show_icons=${!!props.show_icons}></storage-page-table>`;
}

export function ChildrenTable({ emptyCaption, aria_label, page, show_icons }: {
    emptyCaption?: string;
    aria_label?: string;
    page: any;
    show_icons?: boolean;
}): TemplateResult {
    return PageTable({
        emptyCaption,
        aria_label,
        pages: page.children,
        sorted: page.options.sorted,
        show_icons,
    });
}

// --- block_location ---

export function block_location(block: any) {
    return decode_filename(block.PreferredDevice).replace(/^\/dev\//, "");
}

// --- StorageCard ---

export function StorageCard({ card, alert, alerts, actions, children }: {
    card: any;
    alert?: TemplateResult;
    alerts?: TemplateResult[];
    actions?: TemplateResult;
    children?: TemplateResult;
}): TemplateResult {
    const isOverview = card.page_location && card.page_location.length == 0;
    const showBreadcrumb = client.in_anaconda_mode() && card.page.parent && !card.next;

    return html`
        <div class="pf-v6-c-card${isOverview ? ' pf-m-plain' : ''}" data-test-card-title=${card.title}>
            ${showBreadcrumb ? html`
                <div class="pf-v6-c-card__body">
                    ${StorageBreadcrumb(card.page)}
                </div>
            ` : nothing}
            <div class="pf-v6-c-card__header">
                <div class="pf-v6-c-card__header-main">
                    <div class="pf-v6-c-card__title"><h2>${card.title}</h2></div>
                </div>
                <div class="pf-v6-c-card__actions">
                    ${actions || Actions({ actions: card.actions })}
                </div>
            </div>
            ${(alert || (alerts && alerts.length > 0))
                ? html`<div class="pf-v6-c-card__body"><pf-v6-alert-group>${alert}${alerts}</pf-v6-alert-group></div>`
                : nothing}
            ${children}
            ${JobsPanel({ client, path: card.job_path })}
        </div>`;
}

// --- StorageDescription ---

export function StorageDescription({ title, value, action, help, children }: {
    title: string;
    value?: string | TemplateResult;
    action?: TemplateResult;
    help?: string | TemplateResult;
    children?: TemplateResult;
}): TemplateResult | typeof nothing {
    if (!value && !action && !children)
        return nothing;

    let content: any;
    if (action && value) {
        content = html`
            <div class="pf-v6-l-flex">
                <div class="pf-v6-l-flex__item" data-test-value>${value}</div>
                <div class="pf-v6-l-flex__item" data-test-action>${action}</div>
            </div>`;
    } else {
        content = value || action;
    }

    let help_popover = nothing;
    if (help) {
        help_popover = html`
            <pf-v6-popover>
                <pf-v6-button slot="trigger" variant="link" inline aria-label=${_("more info")}>
                    <pf-v6-icon icon="question-circle" set="fas" style="color: var(--pf-v6-global--info-color--100)"></pf-v6-icon>
                </pf-v6-button>
                ${help}
            </pf-v6-popover>`;
    }

    return html`
        <div class="pf-v6-c-description-list__group" data-test-desc-title=${title}>
            <dt class="pf-v6-c-description-list__term">${title} ${help_popover}</dt>
            <dd class="pf-v6-c-description-list__description" data-test-value=${!(action && value) || nothing}>
                ${content}${children}
            </dd>
        </div>`;
}

// --- StorageBreadcrumb ---

function StorageBreadcrumb(page: any): TemplateResult {
    const crumbs: TemplateResult[] = [];
    let pp = page.parent;
    while (pp) {
        const loc = pp.location;
        const name = page_display_name(pp);
        crumbs.unshift(html`
            <li class="pf-v6-c-breadcrumb__item">
                <a class="pf-v6-c-breadcrumb__link" href=${"#" + cockpit.location.encode(loc)}>${name}</a>
                <span class="pf-v6-c-breadcrumb__item-divider">/</span>
            </li>`);
        pp = pp.parent;
    }

    return html`
        <nav class="pf-v6-c-breadcrumb" aria-label="breadcrumb">
            <ol class="pf-v6-c-breadcrumb__list">
                ${crumbs}
                <li class="pf-v6-c-breadcrumb__item">${page_display_name(page)}</li>
            </ol>
        </nav>`;
}

// --- PageCardStackItems ---

function PageCardStackItems(page: any, plot_state: any): TemplateResult {
    const items: TemplateResult[] = [];
    let c = page.card;
    while (c) {
        // c.component is now a function returning TemplateResult
        items.push(html`<div>${c.component({ card: c, plot_state, ...c.props })}</div>`);
        c = c.next;
    }
    items.reverse();
    return html`${items}`;
}

// --- StoragePage (top-level, needs to be a custom element) ---

@customElement('storage-page')
export class StoragePageElement extends LitElement {
    @property({ attribute: false }) accessor location: string[] = [];
    @property({ attribute: false }) accessor plot_state: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        client.addEventListener("changed", () => { if (!client.busy) this.requestUpdate() });
    }

    override render() {
        const page = get_page_from_location(this.location);

        return html`
            <pf-v6-page id="storage" class="${client.in_anaconda_mode() ? 'pf-m-no-sidebar anaconda' : 'pf-m-no-sidebar'}">
                ${(!client.in_anaconda_mode() && page.parent) ? html`
                    <pf-v6-page-main>
                        ${StorageBreadcrumb(page)}
                    </pf-v6-page-main>
                ` : nothing}
                <pf-v6-page-main>
                    <div class="pf-v6-l-stack pf-m-gutter">
                        ${MultipathAlert({ client })}
                        ${PageCardStackItems(page, this.plot_state)}
                    </div>
                </pf-v6-page-main>
            </pf-v6-page>`;
    }
}

// Function wrapper for use in templates
export function StoragePage({ location, plot_state }: { location: string[], plot_state: any }): TemplateResult {
    return html`<storage-page .location=${location} .plot_state=${plot_state}></storage-page>`;
}

declare global {
    interface HTMLElementTagNameMap {
        'storage-page-table': PageTableElement;
        'storage-page': StoragePageElement;
    }
}
