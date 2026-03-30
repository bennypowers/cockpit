// SPDX-License-Identifier: LGPL-2.1-or-later

/* Dynamic list with a variable number of rows. Each row is rendered by
 * a user-provided render function.
 *
 * Usage:
 *   <cockpit-dynamic-list
 *     id="my-list"
 *     label="Network interfaces"
 *     actionLabel="Add interface"
 *     emptyStateString="No interfaces"
 *     .default=${{ name: "", address: "" }}
 *     .renderItem=${(item, idx, onChange, removeItem, addItem, options, validationFailed, onValidationChange) => html`...`}
 *     @change=${(e) => handleListChange(e.detail.list)}>
 *   </cockpit-dynamic-list>
 *
 * The renderItem function receives: item, index, onChange(idx, field, value),
 * removeItem(idx), addItem(), options, validationFailed (for this row),
 * and onValidationChange(value) for this row.
 */

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import './cockpit-components-dynamic-list.scss';

export class DynamicListChangeEvent extends Event {
    list: unknown[];
    constructor(list: unknown[]) {
        super('change', { bubbles: true, composed: true });
        this.list = list;
    }
}

export class DynamicListValidationChangeEvent extends Event {
    validationFailed: unknown[];
    constructor(validationFailed: unknown[]) {
        super('validation-change', { bubbles: true, composed: true });
        this.validationFailed = validationFailed;
    }
}

type RenderItemFn = (
    item: any,
    idx: number,
    onChange: (idx: number, field: string, value: unknown) => void,
    removeItem: (idx: number) => void,
    addItem: () => void,
    options: Record<string, unknown> | undefined,
    validationFailed: Record<string, string> | undefined,
    onValidationChange: (value: Record<string, string>) => void,
) => TemplateResult;

@customElement('cockpit-dynamic-list')
export class DynamicListForm extends LitElement {
    @property() accessor emptyStateString = '';
    @property() accessor label = '';
    @property() accessor actionLabel = '';
    @property() accessor formclass = '';
    @property() accessor helperText = '';
    @property({ attribute: false }) accessor default: Record<string, unknown> = {};
    @property({ attribute: false }) accessor options: Record<string, unknown> | undefined;
    @property({ attribute: false }) accessor validationFailed: Record<string, string>[] | undefined;
    @property({ attribute: false }) accessor renderItem: RenderItemFn | undefined;

    @state() accessor #list: (Record<string, unknown> | undefined)[] = [];
    #keyCounter = 0;

    override createRenderRoot() {
        return this;
    }

    #removeItem(idx: number) {
        const validationFailedDelta = this.validationFailed ? [...this.validationFailed] : [];
        delete validationFailedDelta[idx];
        this.dispatchEvent(new DynamicListValidationChangeEvent(validationFailedDelta));

        const items = [...this.#list];
        delete items[idx];
        this.#list = items;
        this.dispatchEvent(new DynamicListChangeEvent(this.#list));
    }

    #addItem() {
        this.#list = [...this.#list, { key: this.#keyCounter++, ...this.default }];
        this.dispatchEvent(new DynamicListChangeEvent(this.#list));
    }

    #onItemChange(idx: number, field: string, value: unknown) {
        const items = [...this.#list];
        if (items[idx]) {
            items[idx] = { ...items[idx]!, [field]: value || null };
        }
        this.#list = items;
        this.dispatchEvent(new DynamicListChangeEvent(this.#list));
    }

    override render() {
        const hasItems = this.#list.some(item => item !== undefined);

        return html`
            <div class="pf-v6-c-form__field-group dynamic-form-group ${this.formclass}">
                <div class="pf-v6-c-form__field-group-header">
                    <div class="pf-v6-c-form__field-group-header-main">
                        <div class="pf-v6-c-form__field-group-header-title">
                            <div class="pf-v6-c-form__field-group-header-title-text">${this.label}</div>
                        </div>
                    </div>
                    <div class="pf-v6-c-form__field-group-header-actions">
                        <button class="pf-v6-c-button pf-m-secondary btn-add" type="button"
                                @click=${() => this.#addItem()}>
                            ${this.actionLabel}
                        </button>
                    </div>
                </div>
                <div class="pf-v6-c-form__field-group-body">
                    ${hasItems
                        ? html`
                            ${this.#list.map((item, idx) => {
                                if (item === undefined || !this.renderItem)
                                    return nothing;

                                const rowValidation = this.validationFailed?.[idx];
                                const onValidationChange = (value: Record<string, string>) => {
                                    const delta = this.validationFailed ? [...this.validationFailed] : [];
                                    delta[idx] = value;
                                    if (Object.keys(delta[idx]).length === 0)
                                        delete delta[idx];
                                    this.dispatchEvent(new DynamicListValidationChangeEvent(delta));
                                };

                                return this.renderItem(
                                    item, idx,
                                    (i, f, v) => this.#onItemChange(i, f, v),
                                    (i) => this.#removeItem(i),
                                    () => this.#addItem(),
                                    this.options,
                                    rowValidation,
                                    onValidationChange,
                                );
                            })}
                            ${this.helperText
                                ? html`<div class="pf-v6-c-helper-text">
                                           <div class="pf-v6-c-helper-text__item">
                                               <span class="pf-v6-c-helper-text__item-text">${this.helperText}</span>
                                           </div>
                                       </div>`
                                : nothing}`
                        : html`
                            <div class="pf-v6-c-empty-state">
                                <div class="pf-v6-c-empty-state__content">
                                    <div class="pf-v6-c-empty-state__body">
                                        ${this.emptyStateString}
                                    </div>
                                </div>
                            </div>`}
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-dynamic-list': DynamicListForm;
    }
}
