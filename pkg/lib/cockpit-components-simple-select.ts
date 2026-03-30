/*
 * SPDX-License-Identifier: MIT
 *
 * Copyright (c) 2019 Red Hat, Inc.
 */

/* SimpleSelect: a dropdown select component using pf-v6-dropdown.
 *
 * The selection is controlled from the outside.
 * Values can be any JavaScript value. If your values are not suitable
 * as object keys, provide an explicit key.
 *
 * Usage:
 *   <cockpit-simple-select
 *     .options=${options}
 *     .selected=${currentValue}
 *     @select=${(e) => handleSelect(e.detail.value)}>
 *   </cockpit-simple-select>
 *
 * Options can be:
 *   { value, content, key?, disabled?, description? }
 *   { decorator: "divider", key }
 *   { decorator: "header", content, key }
 */

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'cockpit-components-select.scss';

export interface SimpleSelectDividerOption {
    decorator: 'divider';
    key: string | number;
}

export interface SimpleSelectHeaderOption {
    decorator: 'header';
    key: string | number;
    content: TemplateResult | string;
}

export interface SimpleSelectMenuOption<T> {
    decorator?: undefined;
    content: TemplateResult | string;
    value: T;
    key?: string | number;
    disabled?: boolean;
    description?: string;
}

export type SimpleSelectOption<T> =
    | SimpleSelectMenuOption<T>
    | SimpleSelectDividerOption
    | SimpleSelectHeaderOption;

export class SimpleSelectChangeEvent<T> extends Event {
    value: T;
    constructor(value: T) {
        super('select', { bubbles: true, composed: true });
        this.value = value;
    }
}

@customElement('cockpit-simple-select')
export class SimpleSelect<T = unknown> extends LitElement {
    @property({ attribute: false }) accessor options: SimpleSelectOption<T>[] = [];
    @property({ attribute: false }) accessor selected: T | undefined;
    @property({ type: Boolean }) accessor disabled = false;
    @property({ attribute: false }) accessor toggleContent: TemplateResult | string | undefined;
    @property() accessor placeholder = '';
    @property() accessor toggleWidth = '';

    @state() accessor #isOpen = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        let content: TemplateResult | string = this.placeholder;
        if (this.toggleContent) {
            content = this.toggleContent;
        } else if (this.selected !== undefined && this.selected !== null) {
            const found = this.options.find(
                (o): o is SimpleSelectMenuOption<T> => !o.decorator && o.value === this.selected
            );
            if (found) content = found.content;
        }

        return html`
            <pf-v6-dropdown
                ?expanded=${this.#isOpen}
                ?disabled=${this.disabled}
                @expand=${() => { this.#isOpen = true }}
                @collapse=${() => { this.#isOpen = false }}>
                <span slot="toggle-text"
                      style=${this.toggleWidth ? `width: ${this.toggleWidth}; display: inline-block` : ''}
                >${content}</span>
                ${this.options.map(option => {
                    if (option.decorator === 'divider') {
                        return html`<hr key=${option.key}>`;
                    }
                    if (option.decorator === 'header') {
                        return html`<pf-v6-menu-item disabled class="ct-select-header">${option.content}</pf-v6-menu-item>`;
                    }
                    const { content: optContent, value, key, disabled: optDisabled, description } = option;
                    const isSelected = value === this.selected;
                    return html`
                        <pf-v6-menu-item
                            ?disabled=${optDisabled ?? false}
                            value=${key !== undefined ? String(key) : String(value)}
                            description=${description || nothing}
                            class=${isSelected ? 'pf-m-selected' : ''}
                            @select=${() => this.#onSelect(value)}>
                            ${optContent}
                        </pf-v6-menu-item>`;
                })}
            </pf-v6-dropdown>`;
    }

    #onSelect(value: T) {
        this.#isOpen = false;
        this.dispatchEvent(new SimpleSelectChangeEvent(value));
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-simple-select': SimpleSelect;
    }
}
