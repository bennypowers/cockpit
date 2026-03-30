/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';
import { dialogsContext, type Dialogs } from "dialogs.js";
import { superuser } from "superuser";
import { ServerTimeConfig } from 'serverTime.js';
import { RealmdClient } from "./realmd.js";

import './realmd.js';
import './tuned-dialog.js';
import './cryptoPolicies.js';
import '../../lib/cockpit-components-empty-state.js';
import '../../lib/cockpit-components-inline-notification.js';
import '../../lib/cockpit-components-form-helper.js';

import host_keys_script from "./ssh-list-host-keys.sh";

import "./configurationCard.scss";

const _ = cockpit.gettext;

@customElement('configuration-card')
export class ConfigurationCard extends LitElement {
    @property() accessor hostname = '';

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #tick = 0;
    #realmd_client = new RealmdClient();

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#realmd_client.addEventListener("changed", () => { this.#tick++ });
        superuser.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        void this.#tick;
        const hostname_button = (superuser.allowed && this.#realmd_client.allowHostnameChange())
            ? html`<pf-v6-button id="system_information_hostname_button" variant="link"
                    @click=${() => this.dialogs.show(html`<hostname-change-dialog></hostname-change-dialog>`)}
                    aria-label="edit hostname">
                    ${this.hostname !== "" ? _("edit") : _("Set hostname")}
                </pf-v6-button>`
            : nothing;

        return html`
            <div class="pf-v6-c-card system-configuration">
                <div class="pf-v6-c-card__title">${_("Configuration")}</div>
                <div class="pf-v6-c-card__body">
                    <pf-v6-table compact grid-breakpoint="grid-md">
                        <tbody class="pf-v6-c-table__tbody">
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" scope="row">${_("Hostname")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td">
                                    ${this.hostname ? html`<span id="system_information_hostname_text">${this.hostname}</span>` : nothing}
                                    <span>${hostname_button}</span>
                                </pf-v6-td>
                            </pf-v6-tr>
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" scope="row">${_("System time")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td" data-label="system-time"><cockpit-server-time></cockpit-server-time></pf-v6-td>
                            </pf-v6-tr>
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" scope="row">${_("Domain")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td"><realm-button .realmd_client=${this.#realmd_client}></realm-button></pf-v6-td>
                            </pf-v6-tr>
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" scope="row">${_("Performance profile")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td"><tuned-performance-profile></tuned-performance-profile></pf-v6-td>
                            </pf-v6-tr>
                            <crypto-policy-row></crypto-policy-row>
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" scope="row">${_("Secure shell keys")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td">
                                    <pf-v6-button variant="link" id="system-ssh-keys-link"
                                        @click=${() => this.dialogs.show(html`<ssh-keys-dialog></ssh-keys-dialog>`)}>
                                        ${_("Show fingerprints")}
                                    </pf-v6-button>
                                </pf-v6-td>
                            </pf-v6-tr>
                        </pf-v6-tbody>
                    </pf-v6-table>
                </div>
            </div>`;
    }
}

@customElement('ssh-keys-dialog')
export class SshKeysDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #keys: { title: string; fps: string[] }[] = [];
    @state() accessor #error = '';
    @state() accessor #loading = true;

    #interval: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#keysUpdate();
        this.#interval = setInterval(() => this.#keysUpdate(), 10000);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        clearInterval(this.#interval);
    }

    #keysUpdate() {
        cockpit.script(host_keys_script, [], { superuser: "try", err: "message" })
            .then((data: string) => {
                const seen: Record<string, boolean> = {};
                const keys: Record<string, string[]> = {};
                data.trim().split("\n").forEach(line => {
                    if (!line) return;
                    const parts = line.trim().split(" ");
                    const fp = parts[1];
                    if (!seen[fp]) {
                        seen[fp] = true;
                        let title = parts[parts.length - 1];
                        if (title) { const m = title.match(/^\((.*)\)$/); if (m?.[1]) title = m[1]; }
                        if (!keys[title]) keys[title] = [];
                        keys[title].push(fp);
                    }
                });
                let arr = Object.keys(keys).sort();
                this.#keys = arr.map(k => ({ title: k, fps: keys[k] }));
                this.#loading = false;
                this.#error = '';
            })
            .catch((ex: any) => { this.#loading = false; this.#error = cockpit.format(_("failed to list ssh host keys: $0"), ex.message); });
    }

    override render() {
        let body;
        if (this.#error)
            body = html`<pf-v6-alert variant="danger" inline><span slot="header">${_("Loading of SSH keys failed")}</span><p>${_("Error message")}: ${this.#error}</p></pf-v6-alert>`;
        else if (this.#loading)
            body = html`<cockpit-empty-state loading title=${_("Loading keys...")}></cockpit-empty-state>`;
        else if (!this.#keys.length)
            body = html`<cockpit-empty-state title=${_("No host keys found.")}></cockpit-empty-state>`;
        else
            body = html`<ul class="pf-v6-c-list pf-m-plain pf-m-bordered">
                ${this.#keys.map(key => html`<li><h4>${key.title}</h4>${key.fps.map(fp => html`<div><small>${fp}</small></div>`)}</li>`)}
            </ul>`;

        return html`
            <pf-v6-modal ?open=${true} position="top" variant="medium" id="system_information_ssh_keys"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Machine SSH key fingerprints")}</span>
                ${body}
                <pf-v6-button slot="footer" variant="secondary" @click=${() => this.dialogs.close()}>${_("Close")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

@customElement('hostname-change-dialog')
export class HostnameChangeDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #hostname = '';
    @state() accessor #initHostname = '';
    @state() accessor #pretty = '';
    @state() accessor #initPretty = '';
    @state() accessor #error: string[] = [];
    @state() accessor #updateFromPretty = true;

    #proxy: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        const client = cockpit.dbus('org.freedesktop.hostname1', { superuser: "try" });
        const proxy = client.proxy();
        proxy.wait().then(() => {
            this.#proxy = proxy;
            this.#hostname = proxy.StaticHostname || "";
            this.#initHostname = this.#hostname;
            this.#pretty = proxy.PrettyHostname || "";
            this.#initPretty = this.#pretty;
        });
    }

    #onPrettyChanged(value: string) {
        this.#pretty = value;
        if (this.#updateFromPretty) {
            const old = this.#hostname;
            const first_dot = old.indexOf(".");
            let newHost = value.toLowerCase().replace(/['".]+/g, "").replace(/[^a-zA-Z0-9]+/g, "-").substring(0, 64);
            if (first_dot >= 0) newHost = newHost + old.substring(first_dot);
            this.#hostname = newHost;
        }
    }

    #onHostnameChanged(value: string) {
        const error: string[] = [];
        if (value.length > 64) error.push(_("Real host name must be 64 characters or less"));
        if (value.match(/[.a-z0-9-]*/)?.[0] !== value || value.indexOf("..") !== -1)
            error.push(_("Real host name can only contain lower-case characters, digits, dashes, and periods (with populated subdomains)"));
        this.#hostname = value;
        this.#updateFromPretty = false;
        this.#error = error;
    }

    #onSubmit(event?: Event) {
        if (event) event.preventDefault();
        Promise.all([
            this.#proxy.call("SetStaticHostname", [this.#hostname, true]),
            this.#proxy.call("SetPrettyHostname", [this.#pretty, true])
        ]).then(() => this.dialogs.close());
        return false;
    }

    override render() {
        const disabled = this.#error.length || (this.#initHostname == this.#hostname && this.#initPretty == this.#pretty);
        return html`
            <pf-v6-modal ?open=${true} position="top" variant="medium" id="system_information_change_hostname"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Change host name")}</span>
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${(e: Event) => this.#onSubmit(e)}>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="sich-pretty-hostname">${_("Pretty host name")}</label>
                        <input class="pf-v6-c-form-control" id="sich-pretty-hostname" .value=${this.#pretty}
                            @input=${(e: Event) => this.#onPrettyChanged((e.target as HTMLInputElement).value)} />
                    </div>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="sich-hostname">${_("Real host name")}</label>
                        <input class="pf-v6-c-form-control" id="sich-hostname" .value=${this.#hostname}
                            @input=${(e: Event) => this.#onHostnameChanged((e.target as HTMLInputElement).value)} />
                        ${this.#error.length > 0 ? html`<div class="pf-v6-c-form__helper-text">
                            ${this.#error.map(err => html`<div class="pf-v6-c-helper-text__item pf-m-error">${err}</div>`)}
                        </div>` : nothing}
                    </div>
                </form>
                <pf-v6-button slot="footer" variant="primary" ?disabled=${!!disabled} @click=${() => this.#onSubmit()}>${_("Change")}</pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.dialogs.close()}>${_("Cancel")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'configuration-card': ConfigurationCard; 'ssh-keys-dialog': SshKeysDialog; 'hostname-change-dialog': HostnameChangeDialog; } }
