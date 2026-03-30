/*
 * Copyright (C) 2010 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { ListingTable } from 'cockpit-components-table.js';

const _ = cockpit.gettext;

export type ServiceUnit = [string, {
    Id: string;
    shortId: string;
    AutomaticStartup: string;
    UnitFileState: string;
    LoadState: string;
    HasFailed: boolean;
    IsPinned: boolean;
    CombinedState: string;
    LastTriggerTime?: string;
    NextRunTime?: string;
    Description: string;
}];

@customElement('services-list')
export class ServicesList extends LitElement {
    @property({ attribute: false }) accessor units: ServiceUnit[] = [];
    @property({ type: Boolean }) accessor isTimer = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        let columns;
        if (!this.isTimer) {
            columns = [
                { title: _("Unit"), header: true },
                { title: _("State") },
            ];
        } else {
            columns = [
                { title: _("Unit"), header: true },
                { title: _("Trigger"), props: { width: 20 } },
                { title: _("State") },
            ];
        }

        const rows = this.units.map(unit => this.#getServicesRow(unit[0], unit[1]));

        const onClearAllFilters = () => {
            this.dispatchEvent(new CustomEvent('clear-all-filters', { bubbles: true, composed: true }));
        };

        return html`
            <cockpit-listing-table
                aria-label=${_("Systemd units")}
                .columns=${columns}
                gridBreakPoint=${this.isTimer ? "grid-xl" : "grid-lg"}
                .showHeader=${false}
                id="services-list"
                .rows=${rows}
                .emptyComponent=${html`
                    <cockpit-empty-state icon="search" title=${_("No matching results")}>
                        ${_("No results match the filter criteria. Clear all filters to show results.")}
                        <span slot="actions">
                            <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline" id="clear-all-filters"
                               @click=${(ev: Event) => { ev.preventDefault(); onClearAllFilters() }}>
                                ${_("Clear all filters")}
                            </a>
                        </span>
                    </cockpit-empty-state>`}
                class="services-list">
            </cockpit-listing-table>`;
    }

    #getServicesRow(shortId: string, unit: ServiceUnit[1]) {
        const { Id, AutomaticStartup, UnitFileState, LoadState, HasFailed, IsPinned, CombinedState, LastTriggerTime, NextRunTime, Description } = unit;
        let displayName = shortId;
        if (shortId.endsWith(".service"))
            displayName = shortId.substring(0, shortId.length - 8);

        const enabled = UnitFileState && UnitFileState.includes("enabled");
        const disabled = UnitFileState && UnitFileState.includes("disabled");
        const isStatic = UnitFileState && UnitFileState == "static";
        const masked = LoadState && LoadState.includes("masked");

        let unitFileState: TemplateResult;
        if (enabled || disabled)
            unitFileState = html`<pf-v6-badge class="service-unit-file-state" ?read=${!enabled}>${AutomaticStartup}</pf-v6-badge>`;
        else
            unitFileState = html`<span class="service-unit-file-state service-unit-file-state-non-badge">${AutomaticStartup}</span>`;

        let tooltipMessage = "";
        if (enabled)
            tooltipMessage = _("Automatically starts");
        else if (disabled)
            tooltipMessage = _("Does not automatically start");
        else if (masked)
            tooltipMessage = _("Forbidden from running");
        else if (isStatic)
            tooltipMessage = _("Cannot be enabled");

        const columns: { title: TemplateResult; props?: Record<string, unknown> }[] = [
            {
                title: html`
                    <div class="service-unit-first-column">
                        <div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center">
                            <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline service-unit-id"
                               @click=${(ev: Event) => { ev.preventDefault(); cockpit.location.go([shortId], cockpit.location.options) }}>
                                ${displayName}
                            </a>
                            ${IsPinned
                                ? html`<span title=${_("Pinned unit")}>
                                    <pf-v6-icon icon="thumbtack" set="fas" class="service-thumbtack-icon-color"></pf-v6-icon>
                                </span>`
                                : nothing}
                        </div>
                        ${Description != shortId ? html`<div class="service-unit-description">${Description}</div>` : nothing}
                    </div>`
            },
            {
                title: html`
                    <div class="pf-v6-l-flex service-unit-status-flex-container"
                         id=${cockpit.format("$0-service-unit-state", Id)}>
                        <span class=${"service-unit-status" + (HasFailed ? " service-unit-status-failed" : "")}>
                            ${HasFailed ? html`<pf-v6-icon icon="exclamation-circle" set="fas" class="ct-exclamation-circle"></pf-v6-icon>` : nothing}
                            ${CombinedState}
                        </span>
                        ${tooltipMessage
                            ? html`<span title=${tooltipMessage}>${unitFileState}</span>`
                            : unitFileState}
                    </div>`,
                props: {
                    className: 'service-unit-second-column'
                }
            },
        ];

        if (this.isTimer) {
            columns.splice(1, 0, {
                title: html`
                    <div class="service-unit-triggers">
                        ${NextRunTime ? html`<div class="service-unit-next-trigger">${cockpit.format("Next run: $0", NextRunTime)}</div>` : nothing}
                        ${LastTriggerTime ? html`<div class="service-unit-last-trigger">${cockpit.format("Last trigger: $0", LastTriggerTime)}</div>` : nothing}
                    </div>`
            });
        }

        return {
            props: {
                'data-goto-unit': shortId,
                id: shortId,
                key: shortId,
                className: HasFailed ? "service-unit-failed" : "",
            },
            columns
        };
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'services-list': ServicesList;
    }
}
