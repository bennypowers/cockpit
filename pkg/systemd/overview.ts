/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills';
import 'cockpit-dark-theme'; // once per page
import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { superuser } from "superuser";
import { dialogsContext, type Dialogs } from "dialogs.js";
import { superuser_proxy } from "superuser-dialogs";

import '../lib/dialogs.js';
import '../lib/cockpit-components-shutdown.js';
import './superuser-alert.js';
import './overview-cards/systemInformationCard.js';
import './overview-cards/configurationCard.js';
import './overview-cards/healthCard.js';
import './overview-cards/motdCard.js';
import './overview-cards/usageCard.js';

import "./overview.scss";

const _ = cockpit.gettext;

cockpit.translate();

@customElement('overview-page')
class OverviewPage extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #actionIsOpen = false;
    @state() accessor #privileged = true;
    @state() accessor #hostnameData: any = null;

    #client: any = null;
    #hostname_proxy: any = null;
    #superuser_proxy: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#superuser_proxy = superuser_proxy();

        superuser.addEventListener("changed", () => {
            this.#privileged = !!superuser.allowed;
        });

        this.#client = cockpit.dbus('org.freedesktop.hostname1');
        this.#hostname_proxy = this.#client.proxy('org.freedesktop.hostname1', '/org/freedesktop/hostname1');
        this.#hostname_proxy.addEventListener("changed", (data: any) => {
            this.#hostnameData = data.detail;
        });
    }

    #hostname_text() {
        if (!this.#hostnameData) return undefined;
        const pretty_hostname = this.#hostnameData.PrettyHostname;
        const static_hostname = this.#hostnameData.StaticHostname;
        let str = this.#hostnameData.Hostname;
        if (pretty_hostname && static_hostname && static_hostname != pretty_hostname)
            str = pretty_hostname + " (" + static_hostname + ")";
        else if (static_hostname)
            str = static_hostname;
        return str || '';
    }

    override render() {
        const hostname = this.#hostname_text();

        const show_superuser = (
            cockpit.transport.host && cockpit.transport.host != "localhost" &&
            !((window.parent as any).name == "cockpit1" && (window.parent as any).features?.navbar_is_for_current_machine));

        let headerActions = nothing;
        if (this.#privileged) {
            headerActions = html`
                <pf-v6-dropdown id="shutdown-group"
                    ?open=${this.#actionIsOpen}
                    @toggle=${() => { this.#actionIsOpen = !this.#actionIsOpen }}
                    @select=${() => { this.#actionIsOpen = false }}>
                    <pf-v6-button slot="trigger" variant="secondary" id="reboot-button"
                        @click=${() => this.dialogs.show(html`<cockpit-shutdown-modal></cockpit-shutdown-modal>`)}>
                        ${_("Reboot")}
                    </pf-v6-button>
                    <pf-v6-menu-item id="reboot"
                        @click=${() => this.dialogs.show(html`<cockpit-shutdown-modal></cockpit-shutdown-modal>`)}>
                        ${_("Reboot")}
                    </pf-v6-menu-item>
                    <pf-v6-menu-item id="shutdown"
                        @click=${() => this.dialogs.show(html`<cockpit-shutdown-modal shutdown></cockpit-shutdown-modal>`)}>
                        ${_("Shutdown")}
                    </pf-v6-menu-item>
                </pf-v6-dropdown>`;
        }

        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <superuser-alert></superuser-alert>
                <section class="pf-v6-c-page__main-section ct-overview-header">
                    <div class="ct-overview-header-hostname">
                        <h1>${hostname}</h1>
                        ${this.#hostnameData?.OperatingSystemPrettyName
                            ? html`<div class="ct-overview-header-subheading" id="system_information_os_text">
                                ${cockpit.format(_("running $0"), this.#hostnameData.OperatingSystemPrettyName)}
                            </div>`
                            : nothing}
                    </div>
                    <div class="ct-overview-header-actions">
                        ${show_superuser ? html`<cockpit-superuser-indicator .proxy=${this.#superuser_proxy}></cockpit-superuser-indicator>` : nothing}
                        ${headerActions}
                    </div>
                </section>
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery pf-m-gutter ct-system-overview">
                        <motd-card></motd-card>
                        <health-card></health-card>
                        <usage-card></usage-card>
                        <system-information-card></system-information-card>
                        <configuration-card .hostname=${hostname || ''}></configuration-card>
                    </div>
                </section>
            </div>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'overview-page': OverviewPage; } }
