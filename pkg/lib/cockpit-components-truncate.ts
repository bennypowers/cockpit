/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/* Our version of PF Truncate without the unconditional tooltip.
 * Only truncation at the end (middle doesn't work in mixed RTL/LTR).
 */

import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import './cockpit-components-truncate.scss';

@customElement('cockpit-truncate')
export class Truncate extends LitElement {
    @property() accessor content = '';

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <span class="pf-v6-c-truncate ct-no-truncate-min-width">
                <span class="pf-v6-c-truncate__start">${this.content}</span>
            </span>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-truncate': Truncate;
    }
}
