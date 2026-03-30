// SPDX-License-Identifier: LGPL-2.1-or-later
import '../lib/patternfly/patternfly-6-cockpit.scss';

import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";

import { install_dialog } from "cockpit-components-install-dialog.ts";

import 'cockpit-dark-theme'; // once per page
import 'page.scss';

@customElement('playground-packagemanager')
export class PackageManagerPage extends LitElement {
    @state() accessor #isInstalling = false;
    @state() accessor #installPackages = "";

    override createRenderRoot() {
        return this;
    }

    async #openInstallDialog() {
        this.#isInstalling = true;
        try {
            await install_dialog(this.#installPackages.split(","));
        } finally {
            this.#isInstalling = false;
        }
    }

    override render() {
        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <main class="pf-v6-c-page__main-section">
                    <div class="pf-v6-c-content">
                        <div class="pf-v6-c-card">
                            <div class="pf-v6-c-card__title" id="install-card-title">Install dialog test</div>
                            <div class="pf-v6-c-card__body">
                                <input class="pf-v6-c-form-control" type="text" id="install-packages"
                                    .value=${this.#installPackages}
                                    @input=${(e: Event) => { this.#installPackages = (e.target as HTMLInputElement).value }} />
                                <pf-v6-button id="install-button" variant="primary"
                                    ?loading=${this.#isInstalling}
                                    @click=${() => this.#openInstallDialog()}>
                                    Install Package
                                </pf-v6-button>
                            </div>
                        </div>
                    </div>
                </main>
            </div>`;
    }
}

// Component is declared in HTML

declare global {
    interface HTMLElementTagNameMap {
        'playground-packagemanager': PackageManagerPage;
    }
}
