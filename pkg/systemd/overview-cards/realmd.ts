/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

// The RealmdClient class is pure JS with no React - we re-export it unchanged.
// Only the React components (LeaveDialog, JoinDialog, RealmButton) need porting.

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { dialogsContext, type Dialogs } from "dialogs.js";
import { superuser } from "superuser";
import { install_dialog } from "cockpit-components-install-dialog.js";
import { getPackageManager } from 'packagemanager';

import '../../lib/cockpit-components-privileged.js';
import '../../lib/cockpit-components-empty-state.js';
import '../../lib/cockpit-components-form-helper.js';

import "./realmd.scss";

const _ = cockpit.gettext;

const MANAGER = "/org/freedesktop/realmd";
const PROVIDER = "org.freedesktop.realmd.Provider";
const KERBEROS = "org.freedesktop.realmd.Kerberos";
const KERBEROS_MEMBERSHIP = "org.freedesktop.realmd.KerberosMembership";
const REALM = "org.freedesktop.realmd.Realm";

function find_detail(realm: any, field: string) {
    let result = null;
    if (realm && realm.Details) {
        realm.Details.forEach((value: any) => {
            if (value[0] === field) result = value[1];
        });
    }
    return result;
}

export class RealmdClient {
    joined: any[] = [];
    detected: any = null;
    error: string | null = null;
    install_realmd = false;
    callSerial = 1;
    dbus_realmd: any = null;
    realms: any = null;
    private _listeners: ((event: string) => void)[] = [];

    constructor() {
        cockpit.event_target(this);
        this.initProxy();
        superuser.addEventListener("changed", () => this.initProxy());
    }

    addEventListener(event: string, cb: () => void) { (this as any).addEventListener(event, cb); }
    removeEventListener(event: string, cb: () => void) { (this as any).removeEventListener(event, cb); }
    dispatchEvent(name: string) { (this as any).dispatchEvent(name); }

    initProxy() {
        if (superuser.allowed === null) return;
        if (this.dbus_realmd) {
            this.dbus_realmd.removeEventListener("close", this.onClose);
            this.dbus_realmd.close();
        }
        this.error = null;
        this.dbus_realmd = cockpit.dbus("org.freedesktop.realmd", { superuser: "try" });
        this.dbus_realmd.watch(MANAGER);
        this.dbus_realmd.addEventListener("close", this.onClose);
        this.realms = this.dbus_realmd.proxies(REALM, MANAGER);
        this.realms.addEventListener("changed", this.onRealmsChanged);
    }

    onClose = (_ev: any, options: any) => {
        if (options.problem === "not-found") {
            getPackageManager().then(() => {
                this.error = _("Joining a domain requires installation of realmd");
                this.install_realmd = true;
                this.dispatchEvent("changed");
            }).catch(() => {
                this.error = _("Cannot join a domain because realmd is not available on this system");
                this.dispatchEvent("changed");
            });
        } else {
            this.error = cockpit.message(options);
            this.dispatchEvent("changed");
        }
        this.dbus_realmd.removeEventListener("close", this.onClose);
        this.dbus_realmd.close();
        this.dbus_realmd = null;
    };

    onRealmsChanged = () => {
        this.joined = [];
        for (const path in this.realms) {
            const realm = this.realms[path];
            if (realm.Configured) this.joined.push(realm);
        }
        this.dispatchEvent("changed");
    };

    checkRealm(name: string) {
        return this.dbus_realmd.call(MANAGER, PROVIDER, "Discover", [name, {}])
            .then(([_relevance, realms]: any) => {
                if (realms.length == 0) return { result: false };
                const path = realms[0];
                const realm = this.dbus_realmd.proxy(REALM, path);
                const kerberos_membership = this.dbus_realmd.proxy(KERBEROS_MEMBERSHIP, path);
                return Promise.allSettled([realm.wait(), kerberos_membership.wait()])
                    .then(() => ({ result: true, realm, kerberos_membership }));
            });
    }

    join(realm: any, kerberosMembership: any, user: string, password: string) {
        const id = "cockpit-" + this.callSerial;
        this.callSerial += 1;
        let diagnostics = "";
        const options = { operation: cockpit.variant('s', id) };
        const diagnostics_sub = this.dbus_realmd.subscribe({ member: "Diagnostics" }, (_p: any, _i: any, _s: any, args: any) => {
            if (args[1] === id) diagnostics += args[0];
        });
        if (kerberosMembership.valid) {
            const credentials = ["password", "administrator", cockpit.variant('(ss)', [user, password])];
            return kerberosMembership.call("Join", [credentials, options])
                .then(() => this.installWSCredentials(realm, user, password))
                .catch((ex: any) => {
                    if (ex.name == "org.freedesktop.realmd.Error.Cancelled") return Promise.resolve();
                    ex.diagnostics = diagnostics;
                    return Promise.reject(ex);
                })
                .finally(() => diagnostics_sub.remove());
        }
        return Promise.reject(new Error(_("Joining this domain is not supported")));
    }

    leave(realm: any) {
        return this.cleanupWSCredentials(realm)
            .then(() => realm.Deconfigure({ operation: cockpit.variant('s', "cockpit-leave-domain") }));
    }

    installWSCredentials(realm: any, user: string, password: string) {
        if (cockpit.transport.host !== "localhost") return true;
        const server_sw = find_detail(realm, "server-software");
        if (server_sw !== "ipa") return true;
        const kerberos = this.dbus_realmd.proxy(KERBEROS, realm.path);
        return kerberos.wait().then(() => {
            const helper = cockpit.manifests.system.libexecdir + "/cockpit-certificate-helper";
            const proc = cockpit.spawn([helper, "ipa", "request", kerberos.RealmName, user], { superuser: "require", err: "message" });
            proc.input(password);
            proc.catch((ex: any) => console.warn("Failed to run", helper, "ipa request:", ex.toString()));
            return proc;
        }).catch(() => true);
    }

    cleanupWSCredentials(realm: any) {
        if (cockpit.transport.host !== "localhost") return Promise.resolve();
        const server_sw = find_detail(realm, "server-software");
        if (server_sw !== "ipa") return Promise.resolve();
        const kerberos = this.dbus_realmd.proxy(KERBEROS, realm.path);
        return kerberos.wait().then(() => {
            const helper = cockpit.manifests.system.libexecdir + "/cockpit-certificate-helper";
            return cockpit.spawn([helper, "ipa", "cleanup", kerberos.RealmName], { superuser: "require", err: "message" })
                .catch(() => true);
        }).catch(() => true);
    }

    allowHostnameChange() { return this.joined.length === 0; }

    installPackage() {
        if (this.install_realmd) {
            return install_dialog("realmd")
                .then(() => { this.install_realmd = false; this.initProxy(); return true; })
                .catch(() => false);
        }
        return null;
    }
}

@customElement('realm-button')
export class RealmButton extends LitElement {
    @property({ attribute: false }) accessor realmd_client!: RealmdClient;

    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #tick = 0;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.realmd_client.addEventListener("changed", () => { this.#tick++ });
        superuser.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        void this.#tick;
        const buttonTooltip = superuser.allowed ? this.realmd_client.error : _("Not permitted to configure realms");
        const buttonText = !this.realmd_client.install_realmd
            ? (this.realmd_client.joined.length ? this.realmd_client.joined.map((r: any) => r.Name).join(", ") : _("Join domain"))
            : _("Install realmd support");
        const buttonDisabled = !superuser.allowed || (this.realmd_client.error && !this.realmd_client.install_realmd);

        return html`
            <span title=${buttonTooltip || ''}>
                <pf-v6-button id="system_information_domain_button" variant="link"
                    ?disabled=${!!buttonDisabled} aria-label=${buttonText}
                    @click=${() => this.#onClicked()}>
                    ${buttonText}
                </pf-v6-button>
            </span>`;
    }

    #onClicked() {
        const install_promise = this.realmd_client.installPackage();
        if (install_promise) {
            install_promise.then((success: boolean) => success && this.#onClicked());
            return;
        }
        if (this.realmd_client.joined.length > 0)
            this.dialogs.show(html`<leave-dialog .realmd_client=${this.realmd_client}></leave-dialog>`);
        else
            this.dialogs.show(html`<join-dialog .realmd_client=${this.realmd_client}></join-dialog>`);
    }
}

@customElement('leave-dialog')
export class LeaveDialog extends LitElement {
    @property({ attribute: false }) accessor realmd_client!: RealmdClient;
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #pending = false;
    @state() accessor #error: any = null;
    @state() accessor #expanded = false;

    override createRenderRoot() { return this; }

    override render() {
        const realm = this.realmd_client.joined[0];
        return html`
            <pf-v6-modal id="realms-leave-dialog" ?open=${true} position="top" variant="medium"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("dialog-title", "Domain")}</span>
                <dl class="pf-v6-c-description-list pf-m-horizontal">
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Domain")}</dt>
                        <dd class="pf-v6-c-description-list__description" id="realms-op-info-domain">${realm?.Name}</dd>
                    </div>
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Login format")}</dt>
                        <dd class="pf-v6-c-description-list__description" id="realms-op-info-login-format">
                            ${realm?.LoginFormats?.[0]?.replace("%U", "username") || ''}
                        </dd>
                    </div>
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Server software")}</dt>
                        <dd class="pf-v6-c-description-list__description" id="realms-op-info-server-sw">${find_detail(realm, "server-software")}</dd>
                    </div>
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Client software")}</dt>
                        <dd class="pf-v6-c-description-list__description" id="realms-op-info-client-sw">${find_detail(realm, "client-software")}</dd>
                    </div>
                </dl>
                <pf-v6-expandable-section toggleText=${_("Leave domain")} ?expanded=${this.#expanded}
                    @toggle=${() => { this.#expanded = !this.#expanded }}>
                    <pf-v6-alert variant="warning" inline>
                        <span slot="header">${realm?.Name ? cockpit.format(_("Leave $0"), realm.Name) : _("Leave domain")}</span>
                        ${_("After leaving the domain, only users with local credentials will be able to log into this machine. This may also affect other services as DNS resolution settings and the list of trusted CAs may change.")}
                        <span slot="action">
                            <pf-v6-button variant="danger" id="realms-op-leave" ?disabled=${this.#pending}
                                @click=${() => this.#onLeave()}>${_("Leave domain")}</pf-v6-button>
                        </span>
                    </pf-v6-alert>
                </pf-v6-expandable-section>
                ${this.#error ? html`<pf-v6-alert variant="danger" inline class="realms-op-error"><span slot="header">${this.#error.toString()}</span></pf-v6-alert>` : nothing}
                <pf-v6-button slot="footer" variant="secondary" ?disabled=${this.#pending} @click=${() => this.dialogs.close()}>${_("Close")}</pf-v6-button>
            </pf-v6-modal>`;
    }

    #onLeave() {
        this.#pending = true;
        this.realmd_client.leave(this.realmd_client.joined[0])
            .then(() => this.dialogs.close())
            .catch((err: any) => { this.#pending = false; this.#error = err });
    }
}

@customElement('join-dialog')
export class JoinDialog extends LitElement {
    @property({ attribute: false }) accessor realmd_client!: RealmdClient;
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #pending = false;
    @state() accessor #address = '';
    @state() accessor #addressValid: string | null = null;
    @state() accessor #admin = '';
    @state() accessor #adminPassword = '';
    @state() accessor #realm: any = null;
    @state() accessor #kerberosMembership: any = null;
    @state() accessor #error: any = null;
    @state() accessor #diagnosticsExpanded = false;

    #validateTimeout: any = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#checkAddress("");
    }

    #checkAddress(name: string) {
        this.#addressValid = "default";
        this.realmd_client.checkRealm(name).then((reply: any) => {
            if (reply.result) {
                this.#realm = reply.realm;
                if (name == "" && !this.#address) this.#address = reply.realm.Name;
                if (reply.kerberos_membership?.valid) {
                    this.#addressValid = "success";
                    if (!this.#admin && reply.kerberos_membership.SuggestedAdministrator)
                        this.#admin = reply.kerberos_membership.SuggestedAdministrator;
                    this.#kerberosMembership = reply.kerberos_membership;
                } else {
                    this.#addressValid = "unsupported";
                }
            } else {
                this.#addressValid = name ? "error" : "error_detect";
            }
        }).catch((err: any) => console.error("checkRealm failed", JSON.stringify(err)));
    }

    #validateAddress(value: string) {
        this.#address = value;
        this.#addressValid = null;
        clearTimeout(this.#validateTimeout);
        if (value) this.#validateTimeout = setTimeout(() => this.#checkAddress(value), 1000);
    }

    #onJoin() {
        this.#error = null;
        this.#pending = true;
        this.realmd_client.join(this.#realm, this.#kerberosMembership, this.#admin, this.#adminPassword)
            .then(() => this.dialogs.close())
            .catch((err: any) => { this.#pending = false; this.#error = err });
    }

    override render() {
        const join_disabled = this.#pending || this.#addressValid !== "success" || !this.#admin || !this.#kerberosMembership;
        const helperTexts: Record<string, string> = {
            default: _("Validating address"), success: _("Contacted domain"),
            error: _("Domain could not be contacted"), unsupported: _("Domain is not supported"),
        };
        const helperText = this.#addressValid ? helperTexts[this.#addressValid] : '';

        return html`
            <pf-v6-modal id="realms-join-dialog" ?open=${true} position="top" variant="medium"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("dialog-title", "Join a domain")}</span>
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${(e: Event) => { e.preventDefault(); this.#onJoin() }}>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="realms-op-address">${_("Domain address")}</label>
                        <input class="pf-v6-c-form-control" id="realms-op-address" placeholder="domain.example.com"
                            data-discover=${(!this.#addressValid || this.#addressValid == "default") ? nothing : "done"}
                            .value=${this.#address} @input=${(e: Event) => this.#validateAddress((e.target as HTMLInputElement).value)}
                            ?disabled=${this.#pending} autocomplete="url" />
                    </div>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="realms-op-admin">${_("Domain administrator name")}</label>
                        <input class="pf-v6-c-form-control" id="realms-op-admin" placeholder="admin"
                            .value=${this.#admin} @input=${(e: Event) => this.#admin = (e.target as HTMLInputElement).value}
                            ?disabled=${this.#pending} autocomplete="username" />
                    </div>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label" for="realms-op-admin-password">${_("Domain administrator password")}</label>
                        <input class="pf-v6-c-form-control" type="password" id="realms-op-admin-password"
                            .value=${this.#adminPassword} @input=${(e: Event) => this.#adminPassword = (e.target as HTMLInputElement).value}
                            ?disabled=${this.#pending} autocomplete="current-password" />
                    </div>
                    ${helperText ? html`<div class="pf-v6-c-form__helper-text"><div class="pf-v6-c-helper-text__item ${this.#addressValid === 'error' || this.#addressValid === 'unsupported' ? 'pf-m-error' : ''}">${helperText}</div></div>` : nothing}
                </form>
                ${this.#error
                    ? html`<pf-v6-alert variant="danger" inline class="realms-op-error">
                        <span slot="header">${this.#error.toString()}</span>
                        ${this.#error.diagnostics && this.#diagnosticsExpanded ? html`<pre class="realms-op-diagnostics">${this.#error.diagnostics}</pre>` : nothing}
                        ${this.#error.diagnostics && !this.#diagnosticsExpanded
                            ? html`<span slot="action"><a href="#" @click=${(ev: Event) => { ev.preventDefault(); this.#diagnosticsExpanded = true }}>${_("Details")}</a></span>`
                            : nothing}
                    </pf-v6-alert>`
                    : nothing}
                <pf-v6-button slot="footer" variant="primary" ?disabled=${join_disabled} ?loading=${this.#pending}
                    @click=${() => this.#onJoin()}>${_("Join")}</pf-v6-button>
                <pf-v6-button slot="footer" variant="link" ?disabled=${this.#pending} @click=${() => this.dialogs.close()}>${_("Cancel")}</pf-v6-button>
                ${this.#pending ? html`<span slot="footer" class="realms-op-wait-message">${_("This may take a while")}</span>` : nothing}
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'realm-button': RealmButton;
        'leave-dialog': LeaveDialog;
        'join-dialog': JoinDialog;
    }
}
