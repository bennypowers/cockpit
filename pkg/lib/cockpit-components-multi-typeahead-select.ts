/*
SPDX-License-Identifier: MIT

Copyright (c) 2019 Red Hat, Inc.
*/

/* Multi-select with typeahead filtering.
 *
 * The selection is controlled from the outside and not maintained
 * as internal state.
 *
 * Changes are announced via incremental onAdd and onRemove handlers.
 *
 * Usage:
 *   <cockpit-multi-typeahead-select
 *     .options=${options}
 *     .selected=${selectedValues}
 *     @add=${(e) => handleAdd(e.detail.value)}
 *     @remove=${(e) => handleRemove(e.detail.value)}>
 *   </cockpit-multi-typeahead-select>
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

const _ = cockpit.gettext;

export interface MultiTypeaheadSelectOption {
    content: string | number;
    value: string | number;
    color?: string;
    isDisabled?: boolean;
    isAriaDisabled?: boolean;
}

export class MultiTypeaheadAddEvent extends Event {
    value: string | number;
    constructor(value: string | number) {
        super('add', { bubbles: true, composed: true });
        this.value = value;
    }
}

export class MultiTypeaheadRemoveEvent extends Event {
    value: string | number;
    constructor(value: string | number) {
        super('remove', { bubbles: true, composed: true });
        this.value = value;
    }
}

@customElement('cockpit-multi-typeahead-select')
export class MultiTypeaheadSelect extends LitElement {
    @property({ attribute: false }) accessor options: MultiTypeaheadSelectOption[] = [];
    @property({ attribute: false }) accessor selected: (string | number)[] = [];
    @property({ attribute: false }) accessor onToggle: ((isOpen: boolean) => void) | undefined;
    @property({ attribute: false }) accessor onInputChange: ((value: string) => void) | undefined;
    @property() accessor placeholder = '';
    @property({ attribute: false }) accessor noOptionsFoundMessage: string | ((filter: string) => string) = _filter => _("No results found");
    @property({ type: Boolean }) accessor disabled = false;
    @property() accessor toggleWidth = '';

    @state() accessor #isOpen = false;
    @state() accessor #inputValue = '';
    @state() accessor #focusedItemIndex: number | null = null;

    #NO_RESULTS = 'no results';

    override createRenderRoot() {
        return this;
    }

    get #filteredOptions(): MultiTypeaheadSelectOption[] {
        let newOptions: MultiTypeaheadSelectOption[] = this.options;

        if (this.#inputValue) {
            newOptions = this.options.filter((option) =>
                String(option.content).toLowerCase().includes(this.#inputValue.toLowerCase())
            );

            if (!newOptions.length) {
                const msg = this.noOptionsFoundMessage;
                newOptions = [{
                    isAriaDisabled: true,
                    isDisabled: true,
                    content: typeof msg === 'string' ? msg : msg(this.#inputValue),
                    value: this.#NO_RESULTS
                }];
            }
        }

        return newOptions;
    }

    #openMenu() {
        this.onToggle?.(true);
        this.#isOpen = true;
    }

    #closeMenu() {
        this.onToggle?.(false);
        this.#isOpen = false;
        this.#focusedItemIndex = null;
        this.#inputValue = '';
    }

    #onInputClick() {
        if (!this.#isOpen) {
            this.#openMenu();
        } else if (!this.#inputValue) {
            this.#closeMenu();
        }
    }

    #selectOption(value: string | number) {
        if (this.selected.includes(value))
            this.dispatchEvent(new MultiTypeaheadRemoveEvent(value));
        else
            this.dispatchEvent(new MultiTypeaheadAddEvent(value));
    }

    #onSelect(value: string | number) {
        if (value && value !== this.#NO_RESULTS) {
            this.#selectOption(value);
            this.#closeMenu();
        }
    }

    #onTextInputChange(e: Event) {
        const value = (e.target as HTMLInputElement).value;
        this.#inputValue = value;
        this.onInputChange?.(value);
        this.#focusedItemIndex = null;

        if (value && !this.#isOpen)
            this.#openMenu();
    }

    #handleMenuArrowKeys(key: string) {
        const options = this.#filteredOptions;

        if (!this.#isOpen)
            this.#openMenu();

        if (options.every((option) => option.isDisabled))
            return;

        let indexToFocus = 0;

        if (key === 'ArrowUp') {
            if (this.#focusedItemIndex === null || this.#focusedItemIndex === 0) {
                indexToFocus = options.length - 1;
            } else {
                indexToFocus = this.#focusedItemIndex - 1;
            }
            while (options[indexToFocus].isDisabled) {
                indexToFocus--;
                if (indexToFocus === -1) indexToFocus = options.length - 1;
            }
        }

        if (key === 'ArrowDown') {
            if (this.#focusedItemIndex === null || this.#focusedItemIndex === options.length - 1) {
                indexToFocus = 0;
            } else {
                indexToFocus = this.#focusedItemIndex + 1;
            }
            while (options[indexToFocus].isDisabled) {
                indexToFocus++;
                if (indexToFocus === options.length) indexToFocus = 0;
            }
        }

        this.#focusedItemIndex = indexToFocus;
    }

    #onInputKeyDown(event: KeyboardEvent) {
        const options = this.#filteredOptions;
        const focusedItem = this.#focusedItemIndex !== null ? options[this.#focusedItemIndex] : null;

        switch (event.key) {
            case 'Enter':
                if (this.#isOpen && focusedItem && focusedItem.value !== this.#NO_RESULTS && !focusedItem.isAriaDisabled) {
                    this.#selectOption(focusedItem.value);
                }
                if (!this.#isOpen) {
                    this.onToggle?.(true);
                    this.#isOpen = true;
                }
                break;
            case 'ArrowUp':
            case 'ArrowDown':
                event.preventDefault();
                this.#handleMenuArrowKeys(event.key);
                break;
        }
    }

    #onToggleClick() {
        this.onToggle?.(!this.#isOpen);
        this.#isOpen = !this.#isOpen;
        const input = this.querySelector<HTMLInputElement>('.ct-multi-typeahead-input');
        input?.focus();
    }

    #onClearButtonClick(e: Event) {
        e.stopPropagation();
        this.#inputValue = '';
        this.onInputChange?.('');
        this.#focusedItemIndex = null;
        const input = this.querySelector<HTMLInputElement>('.ct-multi-typeahead-input');
        input?.focus();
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
        const options = this.#filteredOptions;

        const labels = this.selected.map((selection) => {
            const option = this.options.find((o) => o.value === selection);
            if (!option) return nothing;
            const { content, color, isDisabled } = option;
            return html`
                <span class="pf-v6-c-label ${color ? `pf-m-${color}` : ''}">
                    <span class="pf-v6-c-label__content">${content}</span>
                    ${!isDisabled
                        ? html`<button class="pf-v6-c-button pf-m-plain pf-v6-c-label__close" type="button"
                                       aria-label=${_("Remove")}
                                       @click=${(e: Event) => {
                                           e.stopPropagation();
                                           this.dispatchEvent(new MultiTypeaheadRemoveEvent(selection));
                                       }}>&times;</button>`
                        : nothing}
                </span>`;
        });

        return html`
            <div class="pf-v6-c-select ct-multi-typeahead-select ${this.#isOpen ? 'pf-m-expanded' : ''}"
                 style=${this.toggleWidth ? `width: ${this.toggleWidth}` : nothing}>
                <div class="pf-v6-c-select__toggle pf-m-typeahead"
                     @click=${() => this.#onToggleClick()}>
                    <div class="pf-v6-c-input-group">
                        <div class="pf-v6-c-select__toggle-wrapper pf-v6-l-flex pf-m-wrap pf-m-align-items-center pf-m-gap-xs">
                            ${labels.length > 0
                                ? html`<span class="pf-v6-c-label-group">${labels}</span>`
                                : nothing}
                            <input class="pf-v6-c-form-control ct-multi-typeahead-input"
                                   type="text"
                                   autocomplete="off"
                                   .value=${this.#inputValue}
                                   placeholder=${this.placeholder}
                                   ?disabled=${this.disabled}
                                   role="combobox"
                                   aria-expanded=${this.#isOpen}
                                   aria-controls="select-typeahead-listbox"
                                   @input=${(e: Event) => this.#onTextInputChange(e)}
                                   @click=${(e: Event) => { e.stopPropagation(); this.#onInputClick() }}
                                   @keydown=${(e: KeyboardEvent) => this.#onInputKeyDown(e)} />
                        </div>
                        ${this.#inputValue
                            ? html`<button class="pf-v6-c-button pf-m-plain" type="button"
                                           aria-label=${_("Clear input value")}
                                           @click=${(e: Event) => this.#onClearButtonClick(e)}>
                                       <span class="pf-v6-c-button__icon">&times;</span>
                                   </button>`
                            : nothing}
                        <button class="pf-v6-c-button pf-m-plain pf-v6-c-select__toggle-button" type="button"
                                ?disabled=${this.disabled}
                                aria-label="Toggle"
                                @click=${(e: Event) => { e.stopPropagation(); this.#onToggleClick() }}>
                            <span class="pf-v6-c-select__toggle-arrow">&#x25BE;</span>
                        </button>
                    </div>
                </div>
                ${this.#isOpen
                    ? html`
                        <div class="pf-v6-c-select__menu" id="select-typeahead-listbox">
                            <ul class="pf-v6-c-select__menu-list" role="listbox">
                                ${options.map((option, index) => {
                                    const { content, value, isDisabled, isAriaDisabled } = option;
                                    const isFocused = this.#focusedItemIndex === index;
                                    const isSelected = this.selected.includes(value);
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
                        </div>`
                    : nothing}
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-multi-typeahead-select': MultiTypeaheadSelect;
    }
}
