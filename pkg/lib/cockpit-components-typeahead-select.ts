/*
SPDX-License-Identifier: MIT

Copyright (c) 2019 Red Hat, Inc.
*/

/* Typeahead select: a dropdown select with text filtering.
 *
 * Usage:
 *   <cockpit-typeahead-select
 *     .selectOptions=${options}
 *     .selected=${currentValue}
 *     @select=${(e) => handleSelect(e.detail.value)}>
 *   </cockpit-typeahead-select>
 *
 * Options can be:
 *   { value, content, key?, isDisabled?, isAriaDisabled? }
 *   { decorator: "divider", key }
 *   { decorator: "header", content, key }
 *
 * Features:
 *   - selectedIsTrusted: treat the selected value as valid even when not in the option list
 *   - isCreatable: allow creating new values from filter text
 *   - onClearSelection: show a clear button when a value is selected
 *   - footer: optional content rendered below the option list
 *   - dividers and headers in the option list
 */

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'cockpit-components-select.scss';

const _ = cockpit.gettext;

export interface TypeaheadSelectDividerOption {
    decorator: "divider";
    key: string | number;
}

export interface TypeaheadSelectHeaderOption {
    decorator: "header";
    content: string | number;
    key: string | number;
}

export interface TypeaheadSelectMenuOption {
    decorator?: undefined;
    content: string | number;
    value: string | number;
    isSelected?: boolean;
    isDisabled?: boolean;
    isAriaDisabled?: boolean;
}

export type TypeaheadSelectOption = TypeaheadSelectMenuOption |
                                    TypeaheadSelectDividerOption |
                                    TypeaheadSelectHeaderOption;

export class TypeaheadSelectChangeEvent extends Event {
    value: string | number;
    constructor(value: string | number) {
        super('select', { bubbles: true, composed: true });
        this.value = value;
    }
}

const defaultFilterFunction = (filterValue: string, options: TypeaheadSelectOption[]) => {
    // Filter by search term, keep headers and dividers
    const filtered = options.filter((o) => {
        return o.decorator || String(o.content).toLowerCase().includes(filterValue.toLowerCase());
    });

    // Remove headers that have nothing following them, and dividers that have nothing in front of them.
    const filtered2 = filtered.filter((o, i) => {
        if (o.decorator == "header" && (i >= filtered.length - 1 || filtered[i + 1].decorator))
            return false;
        if (o.decorator == "divider" && (i <= 0 || filtered[i - 1].decorator))
            return false;
        return true;
    });

    // If the last item is now a divider, remove it as well.
    if (filtered2.length > 0 && filtered2[filtered2.length - 1].decorator == "divider")
        filtered2.pop();

    return filtered2;
};

const isMenu = (o: TypeaheadSelectOption): o is TypeaheadSelectMenuOption => !o.decorator;
const isEnabledMenu = (o: TypeaheadSelectOption): o is TypeaheadSelectMenuOption =>
    !(o.decorator || (o as TypeaheadSelectMenuOption).isDisabled);

@customElement('cockpit-typeahead-select')
export class TypeaheadSelect extends LitElement {
    @property({ attribute: false }) accessor selectOptions: TypeaheadSelectOption[] = [];
    @property({ attribute: false }) accessor selected: string | number | undefined;
    @property({ type: Boolean }) accessor selectedIsTrusted = false;
    @property({ attribute: false }) accessor filterFunction: (filterValue: string, options: TypeaheadSelectOption[]) => TypeaheadSelectOption[] = defaultFilterFunction;
    @property({ attribute: false }) accessor onClearSelection: (() => void) | undefined;
    @property({ attribute: false }) accessor onInputChange: ((value: string) => void) | undefined;
    @property({ attribute: false }) accessor onToggle: ((isOpen: boolean) => void) | undefined;
    @property() accessor placeholder = _("Select an option");
    @property() accessor noOptionsAvailableMessage = _("No results found");
    @property({ attribute: false }) accessor noOptionsFoundMessage: string | ((filter: string) => string) = _("No results found");
    @property({ type: Boolean }) accessor isCreatable = false;
    @property({ type: Boolean }) accessor isCreateOptionOnTop = false;
    @property({ attribute: false }) accessor createOptionMessage: string | ((newValue: string) => string) = "";
    @property({ type: Boolean }) accessor disabled = false;
    @property({ attribute: false }) accessor footer: TemplateResult | null = null;
    @property() accessor toggleWidth = '';

    @state() accessor #isOpen = false;
    @state() accessor #filterValue = '';
    @state() accessor #isFiltering = false;
    @state() accessor #focusedItemIndex: number | null = null;

    #NO_RESULTS = 'no results';

    override createRenderRoot() {
        return this;
    }

    get #effectiveSelectedIsTrusted(): boolean {
        return this.isCreatable || this.selectedIsTrusted;
    }

    get #resolvedSelected(): TypeaheadSelectMenuOption | undefined {
        let res = this.selectOptions?.find((o): o is TypeaheadSelectMenuOption =>
            isEnabledMenu(o) && (o.value === this.selected || !!o.isSelected));
        if (!res && this.selected !== undefined && this.selected !== null && this.#effectiveSelectedIsTrusted)
            res = { value: this.selected, content: this.selected };
        return res;
    }

    get #filteredSelections(): TypeaheadSelectOption[] {
        let newSelectOptions: TypeaheadSelectOption[] = this.selectOptions;

        if (this.#isFiltering && this.#filterValue) {
            newSelectOptions = this.filterFunction(this.#filterValue, this.selectOptions);

            if (
                this.isCreatable &&
                this.#filterValue.trim() &&
                !newSelectOptions.find((o) => isMenu(o) && String(o.content).toLowerCase() === this.#filterValue.toLowerCase())
            ) {
                const msg = this.createOptionMessage;
                const createOption: TypeaheadSelectMenuOption = {
                    content: typeof msg === 'string' ? msg : msg(this.#filterValue),
                    value: this.#filterValue
                };
                newSelectOptions = this.isCreateOptionOnTop
                    ? [createOption, ...newSelectOptions]
                    : [...newSelectOptions, createOption];
            }

            if (!newSelectOptions.length) {
                const msg = this.noOptionsFoundMessage;
                newSelectOptions = [{
                    isAriaDisabled: true,
                    isDisabled: true,
                    content: typeof msg === 'string' ? msg : msg(this.#filterValue),
                    value: this.#NO_RESULTS
                }];
            }
        }

        if (!newSelectOptions.length) {
            newSelectOptions = [{
                isAriaDisabled: true,
                isDisabled: true,
                content: this.noOptionsAvailableMessage,
                value: this.#NO_RESULTS
            }];
        }

        return newSelectOptions;
    }

    #openMenu() {
        if (!this.#isOpen) {
            this.onToggle?.(true);
            this.#isOpen = true;
            setTimeout(() => {
                const input = this.querySelector<HTMLInputElement>('.ct-typeahead-input');
                input?.focus();
            }, 100);
        }
    }

    #closeMenu() {
        this.onToggle?.(false);
        this.#isOpen = false;
        this.#focusedItemIndex = null;
        this.#isFiltering = false;
        this.#filterValue = String(this.#resolvedSelected?.content ?? '');
    }

    #onInputClick() {
        if (!this.#isOpen) {
            this.#openMenu();
        } else if (this.#isFiltering) {
            this.#closeMenu();
        }
    }

    #onTextInputChange(e: Event) {
        const value = (e.target as HTMLInputElement).value;
        this.#isFiltering = true;
        this.#filterValue = value || '';
        this.onInputChange?.(value);
        this.#focusedItemIndex = null;

        if (this.#isFiltering) {
            this.#openMenu();
        }
    }

    #selectOption(option: TypeaheadSelectMenuOption) {
        this.dispatchEvent(new TypeaheadSelectChangeEvent(option.value));
        this.#closeMenu();
    }

    #onSelect(value: string | number) {
        if (value && value !== this.#NO_RESULTS) {
            const optionToSelect = this.selectOptions.find(
                (option): option is TypeaheadSelectMenuOption => isMenu(option) && option.value === value);
            if (optionToSelect) {
                this.#selectOption(optionToSelect);
            } else if (this.isCreatable) {
                this.#selectOption({ value, content: value });
            }
        }
    }

    #handleMenuArrowKeys(key: string) {
        const filtered = this.#filteredSelections;
        this.#openMenu();

        if (filtered.every(o => !isEnabledMenu(o)))
            return;

        let indexToFocus = 0;

        if (key === 'ArrowUp') {
            if (this.#focusedItemIndex === null || this.#focusedItemIndex === 0) {
                indexToFocus = filtered.length - 1;
            } else {
                indexToFocus = this.#focusedItemIndex - 1;
            }
            while (!isEnabledMenu(filtered[indexToFocus])) {
                indexToFocus--;
                if (indexToFocus === -1) indexToFocus = filtered.length - 1;
            }
        }

        if (key === 'ArrowDown') {
            if (this.#focusedItemIndex === null || this.#focusedItemIndex === filtered.length - 1) {
                indexToFocus = 0;
            } else {
                indexToFocus = this.#focusedItemIndex + 1;
            }
            while (!isEnabledMenu(filtered[indexToFocus])) {
                indexToFocus++;
                if (indexToFocus === filtered.length) indexToFocus = 0;
            }
        }

        this.#focusedItemIndex = indexToFocus;
    }

    #onInputKeyDown(event: KeyboardEvent) {
        const filtered = this.#filteredSelections;
        const focusedItem = (this.#focusedItemIndex !== null ? filtered[this.#focusedItemIndex] : null) as TypeaheadSelectMenuOption | null;

        switch (event.key) {
            case 'Enter':
                if (this.#isOpen && focusedItem && focusedItem.value !== this.#NO_RESULTS && !focusedItem.isAriaDisabled) {
                    this.#selectOption(focusedItem);
                }
                this.#openMenu();
                break;
            case 'ArrowUp':
            case 'ArrowDown':
                event.preventDefault();
                this.#handleMenuArrowKeys(event.key);
                break;
        }
    }

    #onToggleClick() {
        if (!this.#isOpen) {
            this.#openMenu();
        } else {
            this.#closeMenu();
        }
        const input = this.querySelector<HTMLInputElement>('.ct-typeahead-input');
        input?.focus();
    }

    #onClearButtonClick() {
        const sel = this.#resolvedSelected;
        if (sel) {
            this.dispatchEvent(new TypeaheadSelectChangeEvent(sel.value));
        }
        this.#filterValue = '';
        this.onInputChange?.('');
        this.#isFiltering = false;
        this.#focusedItemIndex = null;
        const input = this.querySelector<HTMLInputElement>('.ct-typeahead-input');
        input?.focus();
        this.onClearSelection?.();
    }

    #onDocumentClick = (event: MouseEvent) => {
        if (this.#isOpen && !this.contains(event.target as Node)) {
            this.#closeMenu();
        }
    };

    override connectedCallback() {
        super.connectedCallback();
        document.addEventListener('click', this.#onDocumentClick, true);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        document.removeEventListener('click', this.#onDocumentClick, true);
    }

    override render() {
        if (this.isCreatable && !this.createOptionMessage)
            throw new Error("isCreatable requires createOptionMessage");

        const selected = this.#resolvedSelected;
        const filtered = this.#filteredSelections;
        const inputValue = this.#isFiltering ? this.#filterValue : (selected?.content ?? '');
        const showClear = (this.#isFiltering && this.#filterValue) || (selected && this.onClearSelection);

        return html`
            <div class="pf-v6-c-select ct-typeahead-select ${this.#isOpen ? 'pf-m-expanded' : ''}"
                 style=${this.toggleWidth ? `width: ${this.toggleWidth}` : nothing}>
                <div class="pf-v6-c-select__toggle pf-m-typeahead"
                     @click=${() => this.#onToggleClick()}>
                    <div class="pf-v6-c-input-group">
                        <input class="pf-v6-c-form-control ct-typeahead-input"
                               type="text"
                               autocomplete="off"
                               .value=${String(inputValue)}
                               placeholder=${this.placeholder}
                               ?disabled=${this.disabled}
                               role="combobox"
                               aria-expanded=${this.#isOpen}
                               aria-controls="select-typeahead-listbox"
                               @input=${(e: Event) => this.#onTextInputChange(e)}
                               @click=${(e: Event) => { e.stopPropagation(); this.#onInputClick() }}
                               @keydown=${(e: KeyboardEvent) => this.#onInputKeyDown(e)} />
                        ${showClear
                            ? html`<button class="pf-v6-c-button pf-m-plain" type="button"
                                           aria-label="Clear input value"
                                           @click=${(e: Event) => { e.stopPropagation(); this.#onClearButtonClick() }}>
                                       <span class="pf-v6-c-button__icon">&times;</span>
                                   </button>`
                            : nothing}
                        <button class="pf-v6-c-button pf-m-plain pf-v6-c-select__toggle-button" type="button"
                                ?disabled=${this.disabled}
                                aria-label="Typeahead menu toggle"
                                @click=${(e: Event) => { e.stopPropagation(); this.#onToggleClick() }}>
                            <span class="pf-v6-c-select__toggle-arrow">&#x25BE;</span>
                        </button>
                    </div>
                </div>
                ${this.#isOpen
                    ? html`
                        <div class="pf-v6-c-select__menu" id="select-typeahead-listbox">
                            <ul class="pf-v6-c-select__menu-list" role="listbox">
                                ${filtered.map((option, index) => {
                                    if (option.decorator === "divider")
                                        return html`<li class="pf-v6-c-divider" role="separator"></li>`;
                                    if (option.decorator === "header")
                                        return html`<li class="pf-v6-c-select__menu-item ct-select-header pf-m-disabled"
                                                        role="option" aria-disabled="true">
                                                        ${option.content}
                                                    </li>`;
                                    const { content, value, isDisabled, isAriaDisabled } = option;
                                    const isFocused = this.#focusedItemIndex === index;
                                    const isSelected = selected && selected.value === value;
                                    return html`
                                        <li class="pf-v6-c-select__menu-item ${isFocused ? 'pf-m-focus' : ''} ${isSelected ? 'pf-m-selected' : ''} ${isDisabled || isAriaDisabled ? 'pf-m-disabled' : ''}"
                                            role="option"
                                            aria-disabled=${isDisabled || isAriaDisabled ? 'true' : 'false'}
                                            aria-selected=${isSelected ? 'true' : 'false'}
                                            @click=${() => { if (!isDisabled && !isAriaDisabled) this.#onSelect(value) }}>
                                            ${content}
                                            ${isSelected ? html`<span class="pf-v6-c-select__menu-item-icon">&#x2713;</span>` : nothing}
                                        </li>`;
                                })}
                            </ul>
                            ${this.footer
                                ? html`<div class="pf-v6-c-select__menu-footer">${this.footer}</div>`
                                : nothing}
                        </div>`
                    : nothing}
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-typeahead-select': TypeaheadSelect;
    }
}
