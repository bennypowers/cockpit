/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { superuser } from 'superuser';
import { LoggedInUserController } from "hooks";

/**
 * Convenience element for a privilege-gated button.
 * When superuser access is not allowed, the button is disabled with a tooltip.
 *
 * Usage:
 *   <cockpit-privileged-button excuse="Not permitted for $0"
 *       @click=${handler}>
 *     Do privileged thing
 *   </cockpit-privileged-button>
 */
@customElement('cockpit-privileged-button')
export class PrivilegedButton extends LitElement {
    @property() accessor excuse = '';
    @property() accessor buttonId = '';
    @property() accessor variant = 'secondary';
    @property({ type: Boolean }) accessor isDanger = false;
    @property() accessor ariaLabel = '';

    #user = new LoggedInUserController(this);

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        superuser.addEventListener("changed", () => this.requestUpdate());
    }

    override render() {
        const allowed = superuser.allowed;
        const excuse = cockpit.format(this.excuse, this.#user.value?.name ?? '');

        return html`
            <span title=${allowed ? '' : excuse}>
                <pf-v6-button
                    id=${this.buttonId || ''}
                    variant=${this.variant}
                    ?disabled=${!allowed}
                    aria-label=${this.ariaLabel || ''}>
                    <slot></slot>
                </pf-v6-button>
            </span>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-privileged-button': PrivilegedButton;
    }
}
