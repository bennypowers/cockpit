/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import "cockpit-components-table.ts";
import "cockpit-components-dropdown.ts";
import { show_modal_dialog } from "cockpit-components-dialog.ts";
import { show_unexpected_error } from "./dialog-utils.ts";
import * as authorized_keys from './authorized-keys.js';

const _ = cockpit.gettext;

function add_authorized_key_dialog(keys: ReturnType<typeof authorized_keys.instance>) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;
    const addState = {
        text: ""
    };

    function change(field: string, value: string) {
        (addState as Record<string, string>)[field] = value;
        update();
    }

    function update() {
        const props = {
            id: "add-authorized-key-dialog",
            title: _("Add public key"),
            body: html`
                <textarea id="authorized-keys-text"
                    class="pf-v6-c-form-control"
                    placeholder=${_("Paste the contents of your public SSH key file here")}
                    .value=${addState.text}
                    @input=${(e: Event) => change("text", (e.target as HTMLTextAreaElement).value)}></textarea>`
        };

        const footer = {
            actions: [
                {
                    caption: _("Add"),
                    style: "primary",
                    clicked: () => {
                        return keys.add_key(addState.text);
                    }
                }
            ]
        };

        if (!dlg)
            dlg = show_modal_dialog(props, footer);
        else {
            dlg.setProps(props);
            dlg.setFooterProps(footer);
        }
    }

    update();
}

@customElement('cockpit-authorized-keys')
export class AuthorizedKeys extends LitElement {
    @property() accessor name = '';
    @property() accessor home = '';
    @property({ type: Boolean }) accessor allow_mods = false;

    @state() accessor #manager: ReturnType<typeof authorized_keys.instance> | null = null;
    @state() accessor #managerState = 'loading';
    @state() accessor #keys: Array<{ comment?: string; fp?: string; raw: string; valid: boolean }> = [];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#setupManager();
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#manager?.close();
        this.#manager = null;
    }

    #setupManager() {
        this.#manager?.close();
        this.#manager = authorized_keys.instance(this.name, this.home);
        this.#manager.addEventListener("changed", () => {
            this.#managerState = this.#manager!.state;
            this.#keys = [...this.#manager!.keys];
        });
    }

    #removeKey(raw: string) {
        this.#manager!.remove_key(raw).catch(show_unexpected_error);
    }

    override render() {
        let error = "";

        if (this.#managerState == "access-denied")
            error = _("You do not have permission to view the authorized public keys for this account.");
        else if (this.#managerState == "failed")
            error = _("Failed to load authorized keys.");
        else if (this.#managerState == "ready")
            error = _("There are no authorized public keys for this account.");
        else
            return nothing;

        const columns = [
            { title: _("Name"), header: true },
            { title: _("Fingerprint") },
            { title: "" },
        ];

        const rows = this.#keys.map(k => ({
            columns: [
                { title: k.comment || _("Unnamed"), props: { width: 20 } },
                { title: k.fp || _("Invalid key"), props: { width: 80 } },
                {
                    title: html`
                        <pf-v6-button variant="secondary" @click=${() => this.#removeKey(k.raw)}>
                            ${_("Remove")}
                        </pf-v6-button>`,
                    props: { className: "pf-v6-c-table__action" }
                }
            ],
            props: { key: k.fp }
        }));

        return html`
            <div class="pf-v6-c-card pf-m-plain" id="account-authorized-keys">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-c-card__header-main">
                        <div class="pf-v6-c-card__title">
                            <h2 class="pf-v6-c-card__title-text">${_("Authorized public SSH keys")}</h2>
                        </div>
                    </div>
                    ${this.allow_mods ? html`
                        <div class="pf-v6-c-card__actions">
                            <pf-v6-button variant="secondary" id="authorized-key-add"
                                @click=${() => add_authorized_key_dialog(this.#manager!)}>
                                ${_("Add key")}
                            </pf-v6-button>
                        </div>
                    ` : nothing}
                </div>
                <cockpit-listing-table
                    aria-label=${_("Authorized public SSH keys")}
                    id="account-authorized-keys-list"
                    .showHeader=${false}
                    .emptyCaption=${error}
                    .columns=${columns}
                    .rows=${rows}>
                </cockpit-listing-table>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-authorized-keys': AuthorizedKeys;
    }
}
