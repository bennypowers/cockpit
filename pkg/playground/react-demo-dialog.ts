/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html } from "lit";
import { customElement } from "lit/decorators.js";

/* Sample dialog body
 */
@customElement('pattern-dialog-body')
export class PatternDialogBody extends LitElement {
    override createRenderRoot() {
        return this;
    }

    selectChanged(value: string) {
        console.log("new value: " + value);
    }

    override render() {
        return html`
            <form class="pf-v6-c-form pf-m-horizontal">
                <div class="pf-v6-c-form__group">
                    <div class="pf-v6-c-form__group-label">
                        <label class="pf-v6-c-form__label" for="control-1">
                            <span class="pf-v6-c-form__label-text">Label</span>
                        </label>
                    </div>
                    <div class="pf-v6-c-form__group-control">
                        <input class="pf-v6-c-form-control" type="text" id="control-1" />
                    </div>
                </div>
            </form>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'pattern-dialog-body': PatternDialogBody;
    }
}
