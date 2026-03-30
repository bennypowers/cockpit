/*
 * Copyright (C) 2023 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

@customElement('cockpit-form-helper')
export class FormHelper extends LitElement {
    @property() accessor helperText = '';
    @property() accessor helperTextInvalid = '';
    @property() accessor variant = '';
    @property() accessor fieldId = '';

    override createRenderRoot() {
        return this;
    }

    override render() {
        if (!this.helperText && !this.helperTextInvalid)
            return nothing;

        const formHelperVariant = this.variant || (this.helperTextInvalid ? "error" : "default");
        const text = formHelperVariant === "error" ? this.helperTextInvalid : this.helperText;
        const variantClass = formHelperVariant === "error" ? "pf-m-error"
            : formHelperVariant === "success" ? "pf-m-success"
            : "";

        return html`
            <div class="pf-v6-c-form__helper-text">
                <div class="pf-v6-c-helper-text">
                    <div class="pf-v6-c-helper-text__item ${variantClass}"
                         ${this.fieldId ? `id="${this.fieldId}-helper"` : ''}>
                        <span class="pf-v6-c-helper-text__item-text">${text}</span>
                    </div>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-form-helper': FormHelper;
    }
}
