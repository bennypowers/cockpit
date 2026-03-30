/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'cockpit-dark-theme'; // once per page

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { PageLocationController } from "hooks";

import { checkJournalctlGrep, getGrepFiltersFromOptions, getOptionsFromTextInput } from "./logsHelpers.js";
import './logsJournal.js';
import './logDetails.js';
import '../lib/cockpit-components-empty-state.js';

import "./logs.scss";

const _ = cockpit.gettext;

const timeFilterOptions = [
    { key: 1, value: { key: "boot", value: "0" }, content: _("Current boot") },
    { key: 2, value: { key: "boot", value: "-1" }, content: _("Previous boot") },
    { key: 3, value: { key: "since", value: "-24hours" }, content: _("Last 24 hours"), default: true },
    { key: 4, value: { key: "since", value: "-7days" }, content: _("Last 7 days") },
];

const journalPrioOptions = [
    { value: "emerg", content: _("Only emergency") },
    { value: "alert", content: _("Alert and above") },
    { value: "crit", content: _("Critical and above") },
    { value: "err", content: _("Error and above") },
    { value: "warning", content: _("Warning and above") },
    { value: "notice", content: _("Notice and above") },
    { value: "info", content: _("Info and above") },
    { value: "debug", content: _("Debug and above") },
];

const getPrioFilterOption = (options: any) => options.priority || options.prio;

const getTimeFilterOption = (options: any) => {
    function find_key(key: string, value: string) {
        return timeFilterOptions.find(o => o.value.key == key && o.value.value == value)?.value;
    }
    if (options.boot) return find_key('boot', options.boot);
    else if (options.since) return find_key('since', options.since);
    return timeFilterOptions.find(option => 'default' in option)?.value;
};

@customElement('logs-page')
export class LogsPage extends LitElement {
    #location = new PageLocationController(this);

    @state() accessor #currentIdentifiers: string[] = [];
    @state() accessor #dataFollowing = true;
    @state() accessor #filteredQuery: string | undefined = undefined;
    @state() accessor #journalPrio = '';
    @state() accessor #identifiersFilter = "all";
    @state() accessor #showTextSearch = false;
    @state() accessor #textFilter = '';
    @state() accessor #timeFilter: any = null;
    @state() accessor #updateIdentifiersList = true;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        const options = cockpit.location.options as any;

        let follow = !(options.follow && options.follow === "false");
        if (options.boot && options.boot !== "0") follow = false;
        if (!options.priority && !options.prio) options.priority = 'err';

        const full_grep = getGrepFiltersFromOptions({ options })[0];

        this.#dataFollowing = follow;
        this.#journalPrio = getPrioFilterOption(options);
        this.#identifiersFilter = options.tag || "all";
        this.#textFilter = full_grep;
        this.#timeFilter = getTimeFilterOption(options);

        checkJournalctlGrep((v: boolean) => { this.#showTextSearch = v });

        cockpit.addEventListener("locationchanged", () => {
            const { options, path } = cockpit.location;
            if (path.length == 1) return;
            const full_grep = getGrepFiltersFromOptions({ options })[0];
            this.#journalPrio = getPrioFilterOption(options);
            this.#identifiersFilter = (options as any).tag || "all";
            this.#textFilter = full_grep;
            this.#timeFilter = getTimeFilterOption(options);
        });
    }

    override render() {
        const { path, options } = cockpit.location as any;

        if (path.length == 1)
            return html`<log-entry-page></log-entry-page>`;
        else if (path.length > 1) {
            console.warn("not a journal location: " + path);
            cockpit.location.go('');
        }

        const updateUrl = (opts: any) => cockpit.location.go([], opts);

        const onTimeFilterChange = (value: string) => {
            this.#updateIdentifiersList = true;
            const newFilter = timeFilterOptions.find(o => o.key === parseInt(value))?.value;
            if (!newFilter) return;

            if (newFilter.key == 'boot' && newFilter.value !== "0")
                this.#dataFollowing = false;
            else if (options.boot && options.boot !== "0" && newFilter.key !== "boot")
                this.#dataFollowing = true;

            const opts = { ...options };
            delete opts.boot;
            delete opts.since;
            cockpit.location.go([], { ...opts, [newFilter.key]: newFilter.value });
        };

        const onPrioChange = (value: string) => {
            this.#updateIdentifiersList = true;
            updateUrl({ ...options, priority: value });
        };

        const onIdentifierChange = (value: string) => {
            this.#updateIdentifiersList = false;
            const opts = { ...options };
            if (value == "all") delete opts.tag;
            else opts.tag = value;
            updateUrl(opts);
        };

        const identifiersArray = this.#currentIdentifiers.length > 0
            ? [{ value: "all", label: _("All") }].concat(
                this.#currentIdentifiers.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
                    .map(unit => ({ value: unit, label: unit })))
            : [{ value: this.#identifiersFilter, label: this.#identifiersFilter }];

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <section class="pf-v6-c-page__main-section journal-filters" id="journal">
                    <div class="pf-v6-c-toolbar">
                        <div class="pf-v6-c-toolbar__content">
                            <div class="pf-v6-c-toolbar__group pf-m-filter-group pf-v6-u-flex-wrap pf-v6-u-flex-grow-1">
                                <div class="pf-v6-c-toolbar__item">
                                    <select class="pf-v6-c-form-control" id="logs-predefined-filters"
                                        @change=${(e: Event) => onTimeFilterChange((e.target as HTMLSelectElement).value)}>
                                        ${timeFilterOptions.map(o => html`
                                            <option value=${o.key}
                                                ?selected=${this.#timeFilter && this.#timeFilter.key === o.value.key && this.#timeFilter.value === o.value.value}>
                                                ${o.content}
                                            </option>`)}
                                    </select>
                                </div>
                                <div class="pf-v6-c-toolbar__item">
                                    <label class="pf-v6-c-toolbar__item">${_("Priority")}</label>
                                </div>
                                <div class="pf-v6-c-toolbar__item">
                                    <select class="pf-v6-c-form-control" id="journal-prio-menu"
                                        .value=${this.#journalPrio || 'err'}
                                        @change=${(e: Event) => onPrioChange((e.target as HTMLSelectElement).value)}>
                                        ${journalPrioOptions.map(o => html`
                                            <option value=${o.value} ?selected=${this.#journalPrio === o.value}>${o.content}</option>`)}
                                    </select>
                                </div>
                                <div class="pf-v6-c-toolbar__item">
                                    <label class="pf-v6-c-toolbar__item">${_("Identifier")}</label>
                                </div>
                                <div class="pf-v6-c-toolbar__item" id="journal-identifier-menu">
                                    <select class="pf-v6-c-form-control journal-filters-identifier-menu"
                                        .value=${this.#identifiersFilter}
                                        @change=${(e: Event) => onIdentifierChange((e.target as HTMLSelectElement).value)}>
                                        ${identifiersArray.map(o => html`
                                            <option value=${o.value} ?selected=${this.#identifiersFilter === o.value}>${o.label}</option>`)}
                                    </select>
                                </div>
                            </div>
                            <div class="pf-v6-c-toolbar__group">
                                ${this.#showTextSearch
                                    ? html`
                                        <div class="pf-v6-c-toolbar__item">
                                            <label>${_("Filters")}</label>
                                        </div>
                                        <div class="pf-v6-c-toolbar__item text-search">
                                            <input type="search" class="pf-v6-c-form-control journal-filters-grep" id="journal-grep"
                                                placeholder=${_("Type to filter")}
                                                .value=${this.#textFilter}
                                                @keydown=${(e: KeyboardEvent) => {
                                                    if (e.key === 'Enter') {
                                                        this.#updateIdentifiersList = true;
                                                        updateUrl(getOptionsFromTextInput((e.target as HTMLInputElement).value));
                                                    }
                                                }} />
                                        </div>`
                                    : nothing}
                                <div class="pf-v6-c-toolbar__item">
                                    <pf-v6-button id="journal-follow" variant="secondary"
                                        ?disabled=${options.boot && options.boot !== "0"}
                                        data-following=${this.#dataFollowing}
                                        @click=${() => {
                                            if (!this.#dataFollowing && this.#timeFilter && this.#timeFilter.key == "boot" && this.#timeFilter.value !== "0")
                                                this.#timeFilter = undefined;
                                            this.#dataFollowing = !this.#dataFollowing;
                                        }}>
                                        ${this.#dataFollowing ? _("Pause") : _("Resume")}
                                    </pf-v6-button>
                                </div>
                            </div>
                        </div>
                    </div>
                </section>
                <section class="pf-v6-c-page__main-section journal-filters-box" id="journal-box">
                    <journal-box
                        .dataFollowing=${this.#dataFollowing}
                        .defaultSince=${this.#timeFilter ? this.#timeFilter.value : (getTimeFilterOption({})?.value || '')}
                        .currentIdentifiers=${this.#currentIdentifiers}
                        .setCurrentIdentifiers=${(val: any) => {
                            if (typeof val === 'function')
                                this.#currentIdentifiers = val(this.#currentIdentifiers);
                            else
                                this.#currentIdentifiers = val;
                        }}
                        .setFilteredQuery=${(q: string) => { this.#filteredQuery = q }}
                        .updateIdentifiersList=${this.#updateIdentifiersList}
                        .setUpdateIdentifiersList=${(v: boolean) => { this.#updateIdentifiersList = v }}>
                    </journal-box>
                </section>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'logs-page': LogsPage;
    }
}
