/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import './cockpit-components-inline-notification.css';

const _ = cockpit.gettext;

@customElement('cockpit-inline-notification')
export class InlineNotification extends LitElement {
    @property() accessor text = '';
    @property() accessor detail = '';
    @property() accessor type: 'danger' | 'warning' | 'info' | 'success' = 'danger';
    @property({ type: Boolean }) accessor inline = true;
    @property({ type: Boolean }) accessor dismissable = false;

    @state() accessor #showDetail = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-alert variant=${this.type} ?inline=${this.inline}>
                <span slot="header">
                    ${this.text}
                    ${this.detail ? html`
                        <pf-v6-button variant="link" class="alert-link more-button"
                            @click=${(e: Event) => { e.preventDefault(); this.#showDetail = !this.#showDetail }}>
                            ${this.#showDetail ? _("show less") : _("show more")}
                        </pf-v6-button>
                    ` : nothing}
                </span>
                ${this.#showDetail ? html`<p>${this.detail}</p>` : nothing}
            </pf-v6-alert>`;
    }
}

@customElement('cockpit-modal-error')
export class ModalError extends LitElement {
    @property() accessor dialogError = '';
    @property() accessor dialogErrorDetail = '';
    @property({ type: Boolean }) accessor isExpandable = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        if (!this.dialogError) return nothing;
        return html`
            <pf-v6-alert variant="danger" inline>
                <span slot="header">${this.dialogError}</span>
                ${this.dialogErrorDetail ? html`<p>${this.dialogErrorDetail}</p>` : nothing}
            </pf-v6-alert>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-inline-notification': InlineNotification;
        'cockpit-modal-error': ModalError;
    }
}
