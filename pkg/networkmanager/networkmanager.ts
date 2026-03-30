/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import '../lib/patternfly/patternfly-6-cockpit.scss';
import cockpit from "cockpit";
import 'cockpit-dark-theme';
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { provide } from '@lit/context';

import 'cockpit-components-empty-state.ts';
import { modelContext } from './model-context.ts';
import './network-interface.ts';
import './network-main.ts';
import { UsageMonitor } from './helpers.js';
import { PageLocationController } from "hooks";

import * as service from 'service.js';
import { init as initDialogs, NetworkManagerModel } from './interfaces.js';
import { superuser } from 'superuser';
import { PlotState } from 'plot';

import 'dialogs.ts';

const _ = cockpit.gettext;

@customElement('network-app')
class NetworkApp extends LitElement {
    #location = new PageLocationController(this);

    @provide({ context: modelContext })
    @state()
    accessor #model: any = null;

    @state() accessor #nmService: any = null;
    @state() accessor #nmRunning: boolean | undefined = undefined;
    @state() accessor #superuserAllowed = false;

    #usage_monitor = new UsageMonitor();
    #plot_state_main = new PlotState();
    #plot_state_iface = new PlotState();

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();

        this.#nmService = service.proxy("NetworkManager");
        this.#nmService.addEventListener("changed", () => this.requestUpdate());

        this.#model = new NetworkManagerModel();
        this.#model.addEventListener("changed", () => this.requestUpdate());
        this.#model.client.addEventListener("owner", (_event: Event, owner: string | null) => {
            this.#nmRunning = owner !== null;
            this.requestUpdate();
        });

        superuser.addEventListener("changed", () => {
            this.#superuserAllowed = superuser.allowed;
            this.requestUpdate();
        });
        this.#superuserAllowed = superuser.allowed;
    }

    override render() {
        if (!this.#model) return nothing;

        if (this.#model.curtain == 'testing' || this.#model.curtain == 'restoring') {
            return html`<cockpit-empty-state loading
                title=${this.#model.curtain == 'testing' ? _("Testing connection") : _("Restoring connection")}></cockpit-empty-state>`;
        }

        if (this.#model.ready === undefined)
            return html`<cockpit-empty-state loading></cockpit-empty-state>`;

        if (!this.#nmRunning) {
            if (this.#nmService.enabled) {
                return html`
                    <div id="networking-nm-crashed">
                        <cockpit-empty-state icon="exclamation-circle"
                            title=${_("NetworkManager is not running")}>
                            ${this.#nmService.exists
                                ? html`<pf-v6-button slot="actions" @click=${() => this.#nmService.start()}>${_("Start service")}</pf-v6-button>`
                                : nothing}
                            <pf-v6-button slot="actions" variant="secondary"
                                @click=${() => cockpit.jump("/system/services#/NetworkManager.service", cockpit.transport.host)}>
                                ${_("Troubleshoot...")}
                            </pf-v6-button>
                        </cockpit-empty-state>
                    </div>`;
            } else if (!this.#nmService.exists) {
                return html`
                    <div id="networking-nm-not-found">
                        <cockpit-empty-state icon="exclamation-circle"
                            title=${_("NetworkManager is not installed")}></cockpit-empty-state>
                    </div>`;
            } else {
                return html`
                    <div id="networking-nm-disabled">
                        <cockpit-empty-state icon="exclamation-circle"
                            title=${_("Network devices and graphs require NetworkManager")}>
                            ${this.#nmService.exists
                                ? html`<pf-v6-button slot="actions" @click=${() => { this.#nmService.enable(); this.#nmService.start(); }}>
                                    ${_("Enable service")}
                                </pf-v6-button>`
                                : nothing}
                        </cockpit-empty-state>
                    </div>`;
            }
        }

        const interfaces = this.#model.list_interfaces();
        const path = this.#location.value.path;

        if (path.length == 0) {
            return html`
                <cockpit-dialogs>
                    <network-page
                        ?privileged=${this.#superuserAllowed}
                        ?operationInProgress=${this.#model.operationInProgress}
                        .usage_monitor=${this.#usage_monitor}
                        .plot_state=${this.#plot_state_main}
                        .interfaces=${interfaces}>
                    </network-page>
                </cockpit-dialogs>`;
        } else if (path.length == 1) {
            const iface = interfaces.find((iface: any) => iface.Name == path[0]);
            if (iface) {
                return html`
                    <cockpit-dialogs>
                        <network-interface-page
                            ?privileged=${this.#superuserAllowed}
                            ?operationInProgress=${this.#model.operationInProgress}
                            .usage_monitor=${this.#usage_monitor}
                            .plot_state=${this.#plot_state_iface}
                            .interfaces=${interfaces}
                            .iface=${iface}>
                        </network-interface-page>
                    </cockpit-dialogs>`;
            }
        }

        return nothing;
    }
}

function init() {
    initDialogs();
    const appEl = document.createElement('network-app');
    document.getElementById("network-page")!.appendChild(appEl);
}

document.addEventListener("DOMContentLoaded", init);
