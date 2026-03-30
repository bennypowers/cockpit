/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';
import { dialogsContext, type Dialogs } from "dialogs.js";
import { superuser } from "superuser";
import '../../lib/cockpit-components-inline-notification.js';

import './motdCard.scss';

const _ = cockpit.gettext;

@customElement('motd-card')
export class MotdCard extends LitElement {
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    @state() accessor #motdText = '';
    @state() accessor #motdTag: string | null = null;
    @state() accessor #motdVisible = false;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.file("/etc/motd").watch((content: string | null, tag: string) => {
            if (content) content = content.trimEnd().replace(/^\s*\n/, '');
            if (content && content != cockpit.localStorage.getItem('dismissed-motd')) {
                this.#motdText = content;
                this.#motdTag = tag;
                this.#motdVisible = true;
            } else {
                this.#motdVisible = false;
            }
        });
    }

    override render() {
        if (!this.#motdVisible) return nothing;
        return html`
            <pf-v6-alert id="motd-box" inline variant="custom" class="motd-box">
                <span slot="header"><pre id="motd">${this.#motdText}</pre></span>
                <span slot="action">
                    ${superuser.allowed
                        ? html`<pf-v6-button variant="plain" id="motd-box-edit" aria-label=${_("Edit motd")}
                            @click=${() => this.dialogs.show(html`<motd-edit-dialog .text=${this.#motdText} .expectedTag=${this.#motdTag}></motd-edit-dialog>`)}>
                            <pf-v6-icon icon="edit" set="fas"></pf-v6-icon>
                        </pf-v6-button>`
                        : nothing}
                    <pf-v6-button variant="plain" aria-label=${_("Close")}
                        @click=${() => { this.#motdVisible = false; cockpit.localStorage.setItem('dismissed-motd', this.#motdText) }}>
                        <pf-v6-icon icon="times" set="fas"></pf-v6-icon>
                    </pf-v6-button>
                </span>
            </pf-v6-alert>`;
    }
}

@customElement('motd-edit-dialog')
export class MotdEditDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true }) accessor dialogs!: Dialogs;
    accessor text = '';
    accessor expectedTag = '';
    @state() accessor #value = '';
    @state() accessor #error: string | null = null;
    @state() accessor #errorDetail: string | null = null;

    override createRenderRoot() { return this; }
    override connectedCallback() { super.connectedCallback(); this.#value = this.text; }

    override render() {
        return html`
            <pf-v6-modal position="top" variant="medium" ?open=${true} id="motd-box-edit-modal"
                @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Edit /etc/motd")}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${this.#error ? html`<cockpit-modal-error .dialogError=${this.#error} .dialogErrorDetail=${this.#errorDetail || ''}></cockpit-modal-error>` : nothing}
                    <textarea class="pf-v6-c-form-control" style="resize:vertical" .value=${this.#value}
                        @input=${(e: Event) => this.#value = (e.target as HTMLTextAreaElement).value}></textarea>
                </div>
                <pf-v6-button slot="footer" variant="primary"
                    @click=${() => cockpit.file("/etc/motd", { superuser: "try", err: "message" })
                        .replace(this.#value, this.expectedTag)
                        .then(() => this.dialogs.close())
                        .catch((exc: any) => { this.#error = _("Failed to save changes in /etc/motd"); this.#errorDetail = exc.message })}>
                    ${_("Save changes")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.dialogs.close()}>${_("Cancel")}</pf-v6-button>
            </pf-v6-modal>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'motd-card': MotdCard; 'motd-edit-dialog': MotdEditDialog; } }
