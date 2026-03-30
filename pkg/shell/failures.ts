/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { codes } from "./hosts_dialog.js";
import { Machine } from "./machines/machines";

const _ = cockpit.gettext;

@customElement('cockpit-early-failure')
export class EarlyFailure extends LitElement {
    override createRenderRoot() {
        return this;
    }

    override render() {
        let ca_cert_url = null;
        if (window.navigator.userAgent.indexOf("Safari") >= 0)
            ca_cert_url = window.sessionStorage.getItem("CACertUrl");

        return html`
            <div id="early-failure" class="early-failure">
                <pf-v6-page class="pf-m-no-sidebar">
                    <pf-v6-page-main>
                        <cockpit-empty-state icon="exclamation-circle"
                            title=${_("Connection failed")}>
                            <div class="pf-v6-l-stack pf-m-gutter">
                                <div>${_("There was an unexpected error while connecting to the machine.")}</div>
                                <div>${_("Messages related to the failure might be found in the journal:")}</div>
                                <code>journalctl -u cockpit</code>
                                ${ca_cert_url ? html`
                                    <div id="safari-cert-help">
                                        <div>${_("Safari users need to import and trust the certificate of the self-signing CA:")}</div>
                                        <pf-v6-button variant="link" id="safari-cert">
                                            <a href=${ca_cert_url} download>ca.cer</a>
                                        </pf-v6-button>
                                    </div>
                                ` : nothing}
                            </div>
                        </cockpit-empty-state>
                    </pf-v6-page-main>
                </pf-v6-page>
            </div>`;
    }
}

@customElement('cockpit-disconnected')
export class Disconnected extends LitElement {
    @property() accessor problem = '';

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <cockpit-early-failure-ready
                title=${_("Disconnected")}
                reconnect
                .paragraph=${cockpit.message(this.problem)}
                @reconnect=${() => {
                    cockpit.sessionStorage.clear();
                    window.location.reload();
                }}>
            </cockpit-early-failure-ready>`;
    }
}

@customElement('cockpit-machine-troubleshoot')
export class MachineTroubleshoot extends LitElement {
    @property({ attribute: false }) accessor machine!: Machine;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const machine = this.machine;
        if (!machine) return nothing;

        const connecting = (machine.state == "connecting");
        let title: string;
        let message: string;
        if (machine.restarting) {
            title = _("The machine is rebooting");
            message = "";
        } else if (connecting) {
            title = _("Connecting to the machine");
            message = "";
        } else {
            title = _("Not connected to host");
            if (machine.problem == "not-found") {
                message = _("Cannot connect to an unknown host");
            } else {
                const error = machine.problem || machine.state;
                message = error ? cockpit.message(error) : "";
            }
        }

        let troubleshooting = false;
        if (!machine.restarting && (machine.problem === "no-host" || (machine.problem && machine.problem in codes))) {
            troubleshooting = true;
        }

        const restarting = !!machine.restarting;
        const reconnect = !connecting && machine.problem != "not-found" && !troubleshooting;

        return html`
            <cockpit-early-failure-ready
                ?loading=${connecting || restarting}
                title=${title}
                ?reconnect=${reconnect}
                ?troubleshoot=${troubleshooting}
                .paragraph=${message}
                @troubleshoot=${() => this.dispatchEvent(new Event('troubleshoot'))}
                @reconnect=${() => this.dispatchEvent(new Event('troubleshoot'))}>
            </cockpit-early-failure-ready>`;
    }
}

@customElement('cockpit-early-failure-ready')
export class EarlyFailureReady extends LitElement {
    @property({ type: Boolean }) accessor loading = false;
    @property() accessor title = '';
    @property() accessor paragraph = '';
    @property({ type: Boolean }) accessor reconnect = false;
    @property({ type: Boolean }) accessor troubleshoot = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div id="early-failure-ready" class="curtains-ct">
                <pf-v6-page class="pf-m-no-sidebar">
                    <pf-v6-page-main>
                        <cockpit-empty-state
                            ?loading=${this.loading}
                            icon=${this.loading ? '' : 'exclamation-circle'}
                            title=${this.title}>
                            ${this.paragraph}
                            <div slot="actions">
                                ${this.reconnect ? html`
                                    <pf-v6-button id="machine-reconnect"
                                        @click=${() => this.dispatchEvent(new Event('reconnect'))}>
                                        ${_("Reconnect")}
                                    </pf-v6-button>
                                ` : nothing}
                                ${this.troubleshoot ? html`
                                    <pf-v6-button id="machine-troubleshoot"
                                        @click=${() => this.dispatchEvent(new Event('troubleshoot'))}>
                                        ${_("Log in")}
                                    </pf-v6-button>
                                ` : nothing}
                            </div>
                        </cockpit-empty-state>
                    </pf-v6-page-main>
                </pf-v6-page>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-early-failure': EarlyFailure;
        'cockpit-disconnected': Disconnected;
        'cockpit-machine-troubleshoot': MachineTroubleshoot;
        'cockpit-early-failure-ready': EarlyFailureReady;
    }
}
