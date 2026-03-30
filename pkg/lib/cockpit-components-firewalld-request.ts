/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'cockpit-components-simple-select';
import './cockpit-components-firewalld-request.scss';

const _ = cockpit.gettext;
const firewalld = cockpit.dbus('org.fedoraproject.FirewallD1', { superuser: "try" });

function debug(...args: unknown[]) {
    if ((window as any).debugging == "all" || (window as any).debugging?.includes("firewall"))
        console.debug(...args);
}

/* Web component for an info alert to enable some new service in firewalld.
 * Use this when enabling some network-facing service. The alert will only be shown
 * if firewalld is running, has at least one active zone, and the service is not enabled
 * in any zone yet. It will allow the user to enable the service in any active zone,
 * or go to the firewall page for more fine-grained configuration.
 *
 * Usage:
 *   <cockpit-firewalld-request
 *     service="http"
 *     alertTitle="Web Server"
 *     ?pageSection=${true}>
 *   </cockpit-firewalld-request>
 */
@customElement('cockpit-firewalld-request')
export class FirewalldRequest extends LitElement {
    @property() accessor service = '';
    @property() accessor alertTitle = '';
    @property({ type: Boolean }) accessor pageSection = false;

    @state() accessor #zones: string[] | null = null;
    @state() accessor #selectedZone: string | null = null;
    @state() accessor #enabledAnywhere: boolean | null = null;
    @state() accessor #enableError: string | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        if (this.service)
            this.#queryZones();
    }

    #queryZones() {
        debug("FirewalldRequest", this.service, "querying zones");

        firewalld.call("/org/fedoraproject/FirewallD1", "org.fedoraproject.FirewallD1.zone", "getActiveZones")
            .then(([info]: [Record<string, unknown>]) => {
                const names = Object.keys(info);
                Promise.all(names.map(name =>
                    firewalld.call("/org/fedoraproject/FirewallD1",
                                   "org.fedoraproject.FirewallD1.zone",
                                   "getZoneSettings2", [name])))
                    .then((zoneInfos: any[]) => {
                        this.#enabledAnywhere = !!zoneInfos.find(
                            zoneInfo => ((zoneInfo[0].services || {}).v || []).indexOf(this.service) >= 0);
                        this.#zones = names;
                    })
                    .catch((ex: any) => {
                        console.warn("FirewalldRequest: getZoneSettings failed:", JSON.stringify(ex));
                        this.#zones = [];
                    });

                firewalld.call("/org/fedoraproject/FirewallD1",
                               "org.fedoraproject.FirewallD1",
                               "getDefaultZone")
                    .then(([zone]: [string]) => { this.#selectedZone = zone })
                    .catch((ex: any) => console.warn("FirewalldRequest: getDefaultZone failed:", JSON.stringify(ex)));
            })
            .catch((ex: any) => {
                debug("FirewalldRequest: getActiveZones failed, considering firewall inactive:", JSON.stringify(ex));
                this.#zones = [];
            });
    }

    #onAddService() {
        firewalld.call("/org/fedoraproject/FirewallD1",
                       "org.fedoraproject.FirewallD1.zone",
                       "addService",
                       [this.#selectedZone, this.service, 0])
            .then(() => firewalld.call("/org/fedoraproject/FirewallD1/config",
                                       "org.fedoraproject.FirewallD1.config",
                                       "getZoneByName", [this.#selectedZone]))
            .then(([path]: [string]) =>
                firewalld.call(path, "org.fedoraproject.FirewallD1.config.zone",
                               "addService", [this.service]))
            .then(() => { this.#enabledAnywhere = true })
            .catch((ex: any) => {
                if (ex.message && ex.message.indexOf("ALREADY_ENABLED") >= 0) {
                    this.#enabledAnywhere = true;
                    return;
                }
                this.#enableError = ex.toString();
                this.#enabledAnywhere = true;
                console.error("Failed to enable", this.service, "in firewalld:", JSON.stringify(ex));
            });
    }

    override render() {
        if (!this.service)
            return nothing;

        debug("FirewalldRequest", this.service, "zones", JSON.stringify(this.#zones),
              "selected zone", this.#selectedZone, "enabledAnywhere", this.#enabledAnywhere);

        let alert;

        if (this.#enableError) {
            alert = html`
                <div class="pf-v6-c-alert pf-m-warning pf-m-inline" aria-label="Warning alert">
                    <div class="pf-v6-c-alert__icon"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i></div>
                    <h4 class="pf-v6-c-alert__title">
                        ${cockpit.format(_("Failed to enable $0 in firewalld"), this.service)}
                    </h4>
                    <div class="pf-v6-c-alert__action">
                        <button class="pf-v6-c-button pf-m-plain" type="button" aria-label=${_("Close")}
                                @click=${() => { this.#enableError = null }}>&times;</button>
                    </div>
                    <div class="pf-v6-c-alert__description">
                        <p>${this.#enableError}</p>
                        <a class="pf-v6-c-button pf-m-link pf-m-inline"
                           @click=${() => cockpit.jump("/network/firewall")}>
                            ${_("Visit firewall")}
                        </a>
                    </div>
                </div>`;
        } else if (!this.#zones || this.#zones.length === 0 || !this.#selectedZone || this.#enabledAnywhere) {
            return nothing;
        } else {
            const zoneOptions = this.#zones.map(zone => ({ value: zone, content: zone }));

            alert = html`
                <div id="firewalld-request-alert"
                     class="pf-v6-c-alert pf-m-info pf-m-inline pf-v6-u-box-shadow-sm"
                     aria-label="Info alert">
                    <div class="pf-v6-c-alert__icon"><i class="fas fa-info-circle" aria-hidden="true"></i></div>
                    <h4 class="pf-v6-c-alert__title">${this.alertTitle}</h4>
                    <div class="pf-v6-c-alert__description">
                        <div class="pf-v6-l-flex pf-m-align-items-center pf-m-gap-md">
                            <span>${_("Zone")}</span>
                            <cockpit-simple-select
                                .options=${zoneOptions}
                                .selected=${this.#selectedZone}
                                @select=${(e: any) => { this.#selectedZone = e.value }}
                                id=${"firewalld-request-" + this.service}
                                aria-label=${_("Zone")}>
                            </cockpit-simple-select>
                            <button class="pf-v6-c-button pf-m-primary" type="button"
                                    @click=${() => this.#onAddService()}>
                                ${cockpit.format(_("Add $0"), this.service)}
                            </button>
                            <span class="pf-v6-c-divider pf-m-vertical" role="separator"></span>
                            <a class="pf-v6-c-button pf-m-link"
                               @click=${() => cockpit.jump("/network/firewall")}>
                                ${_("Visit firewall")}
                            </a>
                        </div>
                    </div>
                </div>`;
        }

        if (this.pageSection)
            return html`<section class="pf-v6-c-page__main-section ct-no-bottom-padding">${alert}</section>`;
        else
            return alert;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-firewalld-request': FirewalldRequest;
    }
}
