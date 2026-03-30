/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { superuser } from 'superuser';
import s_bus from "./busnames.js";

import './service-details.js';
import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-logs-panel.js';
import '../lib/dialogs.js';

const _ = cockpit.gettext;

function debug(...args: any[]) {
    if ((window as any).debugging == "all" || (window as any).debugging?.includes("service-details"))
        console.debug.apply(console, args);
}

@customElement('service-page')
export class ServicePage extends LitElement {
    @property({ attribute: false }) accessor dbusClient: any = null;
    @property() accessor owner = 'system';
    @property() accessor unitId = '';
    @property({ attribute: false }) accessor unitIsValid: (id: string) => boolean = () => false;
    @property({ attribute: false }) accessor addTimerProperties: any = null;
    @property({ attribute: false }) accessor pinnedUnits: string[] = [];

    @state() accessor #error: string | null = null;
    @state() accessor #reloading = false;
    @state() accessor #unitProps: any = null;

    #path: { unitId: string; path: string; propSub: any } | null = null;
    #propSub: any = null;
    #reloadSub: any = null;
    #jobSub: any = null;

    override createRenderRoot() { return this; }

    #updateProperties() {
        const path = this.#path?.path;
        if (!path) return;

        const promises = [this.dbusClient.call(path, s_bus.I_PROPS, "GetAll", [s_bus.I_UNIT])];

        if (this.unitId.endsWith(".timer"))
            promises.push(this.dbusClient.call(path, s_bus.I_PROPS, "GetAll", [s_bus.I_TIMER]));
        else if (this.unitId.endsWith(".socket"))
            promises.push(this.dbusClient.call(path, s_bus.I_PROPS, "GetAll", [s_bus.I_SOCKET]));

        Promise.all(promises)
            .then((replies: any) => {
                const unit_props = replies[0][0];
                for (const key in unit_props)
                    unit_props[key] = unit_props[key].v;

                if (this.unitId.endsWith(".timer"))
                    this.addTimerProperties(replies[1][0], unit_props);
                else if (this.unitId.endsWith(".socket"))
                    unit_props.Listen = replies[1][0].Listen.v;

                unit_props.path = path;
                debug("Service detail", this.unitId, "updated properties:", JSON.stringify(unit_props));
                this.#unitProps = { ...unit_props };
                this.#error = null;
            })
            .catch((ex: any) => this.#error = ex.toString());
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#loadUnit();

        this.#reloadSub = this.dbusClient.subscribe(
            { interface: s_bus.I_MANAGER, member: "Reloading" },
            (_: any, _i: any, _s: any, [is_reloading]: [boolean]) => {
                debug("Service detail", this.unitId, "Reloading", is_reloading);
                this.#reloading = is_reloading;
                if (!is_reloading && this.#path)
                    this.#updateProperties();
            });

        this.#jobSub = this.dbusClient.subscribe(
            { interface: s_bus.I_MANAGER, member: "JobRemoved" },
            (_p: any, _i: any, _s: any, [_job_id, _job_path, unit, result]: [any, any, string, string]) => {
                if (result === "done" && this.unitId === this.#path?.unitId) {
                    debug("Service detail", this.unitId, "JobRemoved");
                    this.#updateProperties();
                }
            });
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#path?.propSub?.remove();
        this.#reloadSub?.remove();
        this.#jobSub?.remove();
    }

    #loadUnit() {
        this.dbusClient.call(s_bus.O_MANAGER, s_bus.I_MANAGER, "LoadUnit", [this.unitId])
            .then(([path]: [string]) => {
                debug("Service detail", this.unitId, "loaded path", path);

                this.#path?.propSub?.remove();
                const propSub = this.dbusClient.subscribe(
                    { path, interface: s_bus.I_PROPS, member: "PropertiesChanged" },
                    () => {
                        debug("Service detail", this.unitId, "PropertiesChanged; path", path);
                        this.#updateProperties();
                    });

                this.#path = { unitId: this.unitId, path, propSub };
                this.#updateProperties();
            })
            .catch((ex: any) => this.#error = ex.toString());
    }

    override render() {
        if (this.#error)
            return html`<cockpit-empty-state icon="exclamation-circle" title=${_("Loading unit failed")}>${this.#error}</cockpit-empty-state>`;

        if (this.#unitProps === null)
            return html`<cockpit-empty-state loading title=${_("Loading...")}>${this.unitId}</cockpit-empty-state>`;

        const cur_unit_id = this.#unitProps.Id;
        const unit_type = this.owner == "system" ? "UNIT" : "USER_UNIT";
        const match = [
            "_SYSTEMD_" + unit_type + "=" + cur_unit_id, "+",
            "COREDUMP_" + unit_type + "=" + cur_unit_id, "+",
            unit_type + "=" + cur_unit_id,
        ];
        const service_type = this.owner == "system" ? "service" : "user-service";
        const url = "/system/logs/#/?prio=debug&" + service_type + "=" + cur_unit_id;
        const load_state = this.#unitProps.LoadState;

        return html`
            <cockpit-dialogs>
                <nav class="pf-v6-c-breadcrumb" aria-label="breadcrumb"
                     style="position:sticky;top:0;z-index:100;background:var(--pf-v6-global--BackgroundColor--100);padding:var(--pf-v6-global--spacer--md)">
                    <ol class="pf-v6-c-breadcrumb__list">
                        <li class="pf-v6-c-breadcrumb__item">
                            <a class="pf-v6-c-breadcrumb__link" href=${"#" + cockpit.location.href.replace(/\/[^?]*/, '')}>${_("Services")}</a>
                        </li>
                        <li class="pf-v6-c-breadcrumb__item">
                            <span class="pf-v6-c-breadcrumb__link pf-m-current">${cur_unit_id}</span>
                        </li>
                    </ol>
                </nav>
                <section class="pf-v6-c-page__main-section" id="service-details">
                    <div class="pf-v6-l-stack pf-m-gutter">
                        <service-details-element
                            .unit=${this.#unitProps}
                            .owner=${this.owner}
                            .permitted=${superuser.allowed}
                            .loadingUnits=${this.#reloading}
                            .isValid=${this.unitIsValid}
                            .pinnedUnits=${this.pinnedUnits}>
                        </service-details-element>
                        ${(load_state === "loaded" || load_state === "masked")
                            ? html`<cockpit-logs-panel
                                title=${_("Service logs")}
                                .match=${match}
                                .emptyMessage=${[_("No log entries")]}
                                .max=${10}
                                goto_url=${url}
                                .search_options=${{ prio: "debug", [service_type]: cur_unit_id }}>
                            </cockpit-logs-panel>`
                            : nothing}
                    </div>
                </section>
            </cockpit-dialogs>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'service-page': ServicePage;
    }
}
