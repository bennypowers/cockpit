/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { ShellState } from "./state";
import { ManifestDocs, ManifestParentSection } from "./manifests";
import { superuser_proxy, SuperuserProxy } from "superuser-dialogs";
import { read_os_release } from "os-release.js";
import { dialogsContext, type Dialogs } from "dialogs.js";

import './shell-modals.js';
import './active-pages-modal.js';
import './credentials.js';

const _ = cockpit.gettext;

@customElement('cockpit-topnav')
export class TopNav extends LitElement {
    @property({ attribute: false }) accessor state!: ShellState;

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    @state() accessor #docsOpened = false;
    @state() accessor #menuOpened = false;
    @state() accessor #showActivePages = false;
    @state() accessor #osRelease: cockpit.JsonObject = {};
    @state() accessor #theme = localStorage.getItem('shell:style') || 'auto';

    #supConnection: cockpit.DBusClient | null = null;
    #superuser: SuperuserProxy | null = null;

    override createRenderRoot() {
        return this;
    }

    #handleClickOutside = () => {
        this.#menuOpened = false;
        this.#docsOpened = false;
    };

    override connectedCallback() {
        super.connectedCallback();
        read_os_release().then((os: any) => { this.#osRelease = os || {} });
        window.addEventListener("blur", this.#handleClickOutside);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        window.removeEventListener("blur", this.#handleClickOutside);
        if (this.#supConnection) {
            this.#supConnection.close();
            this.#supConnection = null;
        }
    }

    #handleModeClick(theme: string) {
        this.#theme = theme;
        window.dispatchEvent(new CustomEvent("cockpit-style", { detail: { style: theme } }));
        localStorage.setItem("shell:style", theme);
        this.state.update();
    }

    override render() {
        const { current_machine, current_manifest_item, current_manifest, current_frame } = this.state;
        cockpit.assert(current_machine && current_manifest && current_manifest_item);

        const connected = current_machine.state === "connected";

        // Manage superuser proxy
        if (!this.#supConnection || (this.#supConnection.options.host != current_machine.connection_string)) {
            if (this.#supConnection) {
                this.#supConnection.close();
                this.#supConnection = null;
            }
            if (connected) {
                this.#supConnection = cockpit.dbus(null, { bus: "internal", host: current_machine.connection_string });
                this.#superuser = superuser_proxy(this.#supConnection);
            }
        }

        // Docs
        let docs: ManifestDocs[] = [];
        const parent = (current_manifest.parent || {}) as ManifestParentSection;
        if (parent.docs)
            docs = parent.docs;
        else if (current_manifest_item.docs)
            docs = current_manifest_item.docs;

        const shell_manifest = this.state.config.manifest;

        return html`
            <pf-v6-masthead>
                <pf-v6-toolbar id="toolbar">
                    <pf-v6-toolbar-item class="ct-topnav-content">
                        ${(current_frame && !current_frame.ready) ? html`
                            <pf-v6-toolbar-item id="machine-spinner">
                                <span class="pf-v6-c-spinner pf-m-lg" role="progressbar" style="--pf-v6-c-spinner--diameter: 2rem">
                                    <span class="pf-v6-c-spinner__clipper"></span>
                                    <span class="pf-v6-c-spinner__lead-ball"></span>
                                    <span class="pf-v6-c-spinner__tail-ball"></span>
                                </span>
                            </pf-v6-toolbar-item>` : nothing}
                        ${connected ? html`
                            <pf-v6-toolbar-item id="super-user-indicator" class="super-user-indicator desktop_v">
                                <cockpit-superuser-indicator .proxy=${this.#superuser}
                                    .host=${current_machine.connection_string}>
                                </cockpit-superuser-indicator>
                            </pf-v6-toolbar-item>` : nothing}
                        ${this.state.has_oops ? html`
                            <pf-v6-toolbar-item>
                                <pf-v6-button id="navbar-oops" variant="link" size="lg"
                                    @click=${() => this.#dialogs?.show(html`
                                        <cockpit-oops-modal .dialogResult=${{ resolve: () => this.#dialogs.close() }}>
                                        </cockpit-oops-modal>
                                    `)}>
                                    ${_("Ooops!")}
                                </pf-v6-button>
                            </pf-v6-toolbar-item>` : nothing}
                        <pf-v6-toolbar-item>
                            <pf-v6-dropdown id="toggle-docs-menu"
                                ?open=${this.#docsOpened}
                                @toggle=${() => { this.#docsOpened = !this.#docsOpened; this.#menuOpened = false }}>
                                <pf-v6-button slot="trigger" variant="plain" class="ct-nav-toggle" id="toggle-docs">
                                    <pf-v6-icon icon="question-circle" set="far" size="lg"></pf-v6-icon>
                                    ${_("Help")}
                                </pf-v6-button>
                                ${typeof this.#osRelease?.DOCUMENTATION_URL == "string" ? html`
                                    <a href=${this.#osRelease.DOCUMENTATION_URL} target="blank" rel="noopener noreferrer">
                                        <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon>
                                        ${cockpit.format(_("$0 documentation"), this.#osRelease.NAME)}
                                    </a>` : nothing}
                                ${(shell_manifest.docs ?? []).map((doc: any) => html`
                                    <a href=${doc.url} target="blank" rel="noopener noreferrer">
                                        <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon>
                                        ${doc.label}
                                    </a>`)}
                                ${docs.length > 0 ? html`<hr />` : nothing}
                                ${docs.map((e: ManifestDocs) => html`
                                    <a href=${e.url} target="blank" rel="noopener noreferrer">
                                        <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon>
                                        ${_(e.label)}
                                    </a>`)}
                                <hr />
                                <button @click=${() => {
                                    this.#docsOpened = false;
                                    this.#dialogs?.show(html`
                                        <cockpit-about-modal .dialogResult=${{ resolve: () => this.#dialogs.close() }}>
                                        </cockpit-about-modal>`);
                                }}>${_("About Web Console")}</button>
                            </pf-v6-dropdown>
                        </pf-v6-toolbar-item>
                        <pf-v6-toolbar-item>
                            <pf-v6-dropdown id="toggle-menu-menu"
                                ?open=${this.#menuOpened}
                                @toggle=${(ev: MouseEvent) => {
                                    this.#menuOpened = !this.#menuOpened;
                                    this.#docsOpened = false;
                                    this.#showActivePages = ev.altKey;
                                }}>
                                <pf-v6-button slot="trigger" variant="plain" class="ct-nav-toggle" id="toggle-menu">
                                    <pf-v6-icon icon="cog" set="fas" size="lg"></pf-v6-icon>
                                    ${_("Session")}
                                </pf-v6-button>
                                ${connected ? html`
                                    <div id="super-user-indicator-mobile" class="mobile_v">
                                        <cockpit-superuser-indicator .proxy=${this.#superuser}
                                            .host=${current_machine.connection_string}>
                                        </cockpit-superuser-indicator>
                                    </div>
                                    <hr class="mobile_v" />` : nothing}
                                <div>
                                    <label>${_("Style")}</label>
                                    <pf-v6-toggle-group>
                                        <pf-v6-toggle-group-item text=${_("Default")}
                                            ?selected=${this.#theme === "auto"}
                                            @click=${() => this.#handleModeClick("auto")}>
                                        </pf-v6-toggle-group-item>
                                        <pf-v6-toggle-group-item text=${_("Light")}
                                            ?selected=${this.#theme === "light"}
                                            @click=${() => this.#handleModeClick("light")}>
                                        </pf-v6-toggle-group-item>
                                        <pf-v6-toggle-group-item text=${_("Dark")}
                                            ?selected=${this.#theme === "dark"}
                                            @click=${() => this.#handleModeClick("dark")}>
                                        </pf-v6-toggle-group-item>
                                    </pf-v6-toggle-group>
                                </div>
                                <hr />
                                ${shell_manifest.locales ? html`
                                    <button class="display-language-menu" @click=${() => {
                                        this.#menuOpened = false;
                                        this.#dialogs?.show(html`
                                            <cockpit-lang-modal
                                                .dialogResult=${{ resolve: () => this.#dialogs.close() }}
                                                .state=${this.state}>
                                            </cockpit-lang-modal>`);
                                    }}>${_("Display language")}</button>` : nothing}
                                ${this.#showActivePages ? html`
                                    <button id="active-pages" @click=${() => {
                                        this.#menuOpened = false;
                                        this.#dialogs?.show(html`
                                            <cockpit-active-pages-dialog
                                                .dialogResult=${{ resolve: () => this.#dialogs.close() }}
                                                .state=${this.state}>
                                            </cockpit-active-pages-dialog>`);
                                    }}>${_("Active pages")}</button>` : nothing}
                                <button id="sshkeys" @click=${() => {
                                    this.#menuOpened = false;
                                    this.#dialogs?.show(html`
                                        <cockpit-credentials-modal
                                            .dialogResult=${{ resolve: () => this.#dialogs.close() }}>
                                        </cockpit-credentials-modal>`);
                                }}>${_("SSH keys")}</button>
                                <hr />
                                <button id="logout" @click=${() => cockpit.logout()}>
                                    ${_("Log out")}
                                </button>
                            </pf-v6-dropdown>
                        </pf-v6-toolbar-item>
                    </pf-v6-toolbar-item>
                </pf-v6-toolbar>
            </pf-v6-masthead>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-topnav': TopNav;
    }
}
