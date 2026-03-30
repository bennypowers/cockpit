/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

/*
 * A dropdown with a Kebab button. Manages its own open/close state unless
 * isOpen/setIsOpen are provided externally.
 *
 * Usage:
 *   <cockpit-kebab-dropdown>
 *     <button @click=${...}>Action 1</button>
 *     <button @click=${...}>Action 2</button>
 *   </cockpit-kebab-dropdown>
 */
@customElement('cockpit-kebab-dropdown')
export class KebabDropdown extends LitElement {
    @property() accessor position: 'start' | 'end' = 'end';
    @property({ type: Boolean }) accessor disabled = false;
    @property() accessor toggleButtonId = '';

    @state() accessor #isOpen = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <pf-v6-dropdown
                ?open=${this.#isOpen}
                @toggle=${() => { this.#isOpen = !this.#isOpen }}
                @select=${() => { this.#isOpen = false }}>
                <pf-v6-button slot="trigger"
                    id=${this.toggleButtonId || ''}
                    ?disabled=${this.disabled}
                    variant="plain">
                    <pf-v6-icon icon="ellipsis-v" set="fas"></pf-v6-icon>
                </pf-v6-button>
                <slot></slot>
            </pf-v6-dropdown>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-kebab-dropdown': KebabDropdown;
    }
}
