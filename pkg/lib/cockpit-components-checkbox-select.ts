/*
SPDX-License-Identifier: MIT

Copyright (c) 2019 Red Hat, Inc.
*/

/* Checkbox multi-select component using pf-v6-select.
 *
 * The selection is controlled from the outside.
 * Values can be any JavaScript value. If your values are not suitable
 * as object keys, provide an explicit key.
 *
 * Usage:
 *   <cockpit-checkbox-select
 *     .options=${options}
 *     .selected=${selectedValues}
 *     .toggleContent=${"Toggle label"}
 *     @select=${(e) => handleSelect(e.detail.value, e.detail.checked)}>
 *   </cockpit-checkbox-select>
 */

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

export interface CheckboxSelectOption<T> {
    /** Content of the select option. */
    content: TemplateResult | string;
    /** Value of the select option. */
    value: T;
    /** Explicit key, if value is not suitable. */
    key?: string | number;
    /** Whether the option is disabled. */
    disabled?: boolean;
}

@customElement('cockpit-checkbox-select')
export class CockpitCheckboxSelect<T = unknown> extends LitElement {
    @property({ attribute: false }) accessor options: CheckboxSelectOption<T>[] = [];
    @property({ attribute: false }) accessor selected: T[] = [];
    @property({ type: Boolean }) accessor isDisabled = false;
    @property({ attribute: false }) accessor toggleContent: TemplateResult | string = '';
    @property() accessor toggleWidth = '';
    @property({ type: Boolean }) accessor noBadge = false;

    @state() accessor #isOpen = false;

    override createRenderRoot() {
        return this;
    }

    #onToggleClick() {
        this.#isOpen = !this.#isOpen;
        this.dispatchEvent(new CustomEvent('toggle', { detail: { isOpen: this.#isOpen } }));
    }

    #onSelect(value: T, checked: boolean) {
        this.dispatchEvent(new CustomEvent('select', {
            detail: { value, checked },
            bubbles: true,
            composed: true,
        }));
    }

    #onOpenChange(isOpen: boolean) {
        this.#isOpen = isOpen;
        this.dispatchEvent(new CustomEvent('toggle', { detail: { isOpen } }));
    }

    override render() {
        const badgeVisibility = this.selected.length > 0 ? 'visible' : 'hidden';

        return html`
            <pf-v6-select
                ?open=${this.#isOpen}
                role="menu"
                @toggle=${() => this.#onToggleClick()}
                @open-change=${(e: CustomEvent) => this.#onOpenChange(e.detail.isOpen)}>
                <pf-v6-menu-toggle slot="toggle"
                    ?expanded=${this.#isOpen}
                    ?disabled=${this.isDisabled}
                    style=${this.toggleWidth ? `width: ${this.toggleWidth}` : ''}
                    @click=${() => this.#onToggleClick()}>
                    ${this.toggleContent}
                    ${!this.noBadge
                        ? html`<pf-v6-badge read style="visibility: ${badgeVisibility}">${this.selected.length}</pf-v6-badge>`
                        : nothing}
                </pf-v6-menu-toggle>
                <pf-v6-select-list>
                    ${this.options.map(option => {
                        const isSelected = this.selected.includes(option.value);
                        return html`
                            <pf-v6-select-option
                                has-checkbox
                                ?selected=${isSelected}
                                ?disabled=${option.disabled ?? false}
                                @click=${(e: Event) => {
                                    this.#onSelect(option.value, !(isSelected));
                                    e.stopPropagation();
                                }}>
                                ${option.content}
                            </pf-v6-select-option>`;
                    })}
                </pf-v6-select-list>
            </pf-v6-select>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-checkbox-select': CockpitCheckboxSelect;
    }
}
