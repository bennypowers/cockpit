/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import { DialogResult } from "dialogs.js";
import { ShellState } from "./state";

const _ = cockpit.gettext;

interface Package {
    name: string;
    version: string;
}

@customElement('cockpit-about-modal')
export class AboutCockpitModal extends LitElement {
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;
    @state() accessor #packages: Package[] = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        const packages: Package[] = [];
        const cmd = "(set +e; rpm -qa --qf '%{NAME} %{VERSION}\\n'; dpkg-query -f '${Package} ${Version}\n' --show; pacman -Q) 2> /dev/null | grep cockpit | sort";
        cockpit.spawn(["bash", "-c", cmd], { err: "message" })
            .then(pkgs =>
                pkgs.trim().split("\n").forEach(p => {
                    const parts = p.split(" ");
                    packages.push({ name: parts[0], version: parts[1] });
                })
            )
            .catch(error => console.error("Could not read packages versions:", error))
            .finally(() => { this.#packages = packages });
    }

    override render() {
        return html`
            <pf-v6-modal open position="top" variant="medium"
                         id="about-cockpit-modal"
                         @close=${() => this.dialogResult.resolve()}>
                <span slot="header">${_("About Web Console")}</span>
                <div class="pf-v6-c-about-modal__body">
                    <img src="../shell/images/cockpit-icon-gray.svg" alt=${_("Web console logo")}
                         class="pf-v6-c-about-modal__brand-image" />
                    <p>${_("Cockpit is an interactive Linux server admin interface.")}</p>
                    <p><a href="https://cockpit-project.org" target="_blank" rel="noopener noreferrer">${_("Project website")}</a></p>
                    <dl>
                        ${this.#packages.map(p => html`
                            <dt>${p.name}</dt>
                            <dd>${p.version}</dd>
                        `)}
                    </dl>
                    <p class="trademark">${_("Licensed under GNU LGPL version 2.1")}</p>
                </div>
                <pf-v6-button slot="footer" variant="secondary" @click=${() => this.dialogResult.resolve()}>
                    ${_("Close")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

@customElement('cockpit-lang-modal')
export class LangModal extends LitElement {
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;
    @property({ attribute: false }) accessor state!: ShellState;

    @state() accessor #selected = '';
    @state() accessor #searchInput = '';

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#selected = document.cookie.replace(/(?:(?:^|.*;\s*)CockpitLang\s*=\s*([^;]*).*$)|^.*$/, "$1") || "en-us";
    }

    #onSelect() {
        if (!this.#selected) return;
        const cookie = "CockpitLang=" + encodeURIComponent(this.#selected) + "; path=/; expires=Sun, 16 Jul 3567 06:23:41 GMT";
        document.cookie = cookie;
        window.localStorage.setItem("cockpit.lang", this.#selected);
        window.location.reload();
    }

    override render() {
        const locales = this.state.config.manifest.locales || {};
        const filtered = Object.keys(locales)
            .filter(key => !this.#searchInput || locales[key].toLowerCase().includes(this.#searchInput.toLowerCase()));

        return html`
            <pf-v6-modal open position="top" variant="small"
                         id="display-language-modal"
                         class="display-language-modal"
                         @close=${() => this.dialogResult.resolve()}>
                <span slot="header">${_("Display language")}</span>
                <div class="pf-v6-l-flex pf-m-column">
                    <p>${_("Choose the language to be used in the application")}</p>
                    <pf-v6-menu id="display-language-list" class="ct-menu-select-widget">
                        <pf-v6-text-input slot="search"
                            .value=${this.#searchInput}
                            @input=${(e: InputEvent) => { this.#searchInput = (e.target as HTMLInputElement).value }}
                            type="search"
                            placeholder=${_("Filter menu items")}>
                        </pf-v6-text-input>
                        ${filtered.length === 0
                            ? html`<pf-v6-menu-item disabled>${_("No languages match")}</pf-v6-menu-item>`
                            : filtered.map(key => html`
                                <pf-v6-menu-item
                                    ?selected=${key === this.#selected}
                                    @click=${() => { this.#selected = key }}>
                                    ${locales[key]}
                                </pf-v6-menu-item>
                            `)
                        }
                    </pf-v6-menu>
                </div>
                <pf-v6-button slot="footer" variant="primary" @click=${() => this.#onSelect()}>${_("Select")}</pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.dialogResult.resolve()}>${_("Cancel")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

@customElement('cockpit-oops-modal')
export class OopsModal extends LitElement {
    @property({ attribute: false }) accessor dialogResult!: DialogResult<void>;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-modal open position="top" variant="medium"
                         @close=${() => this.dialogResult.resolve()}>
                <span slot="header">${_("Unexpected error")}</span>
                <p>${_("Cockpit had an unexpected internal error.")}</p>
                <br />
                <span>
                    ${_("You can try restarting Cockpit by pressing refresh in your browser. The javascript console contains details about this error") + " ("}
                    <b>${_("Ctrl-Shift-I")}</b>
                    ${" " + _("in most browsers") + ")."}
                </span>
                <pf-v6-button slot="footer" variant="secondary" @click=${() => this.dialogResult.resolve()}>
                    ${_("Close")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-about-modal': AboutCockpitModal;
        'cockpit-lang-modal': LangModal;
        'cockpit-oops-modal': OopsModal;
    }
}
