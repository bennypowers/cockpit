/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, property } from 'lit/decorators.js';

@customElement('cockpit-empty-state')
export class EmptyStatePanel extends LitElement {
    @property() accessor title = '';
    @property() accessor icon = '';
    @property({ type: Boolean }) accessor loading = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="pf-v6-c-empty-state">
                <div class="pf-v6-c-empty-state__content">
                    ${this.loading
                        ? html`<div class="pf-v6-c-empty-state__icon">
                                   <span class="pf-v6-c-spinner" role="progressbar">
                                       <span class="pf-v6-c-spinner__clipper"></span>
                                       <span class="pf-v6-c-spinner__lead-ball"></span>
                                       <span class="pf-v6-c-spinner__tail-ball"></span>
                                   </span>
                               </div>`
                        : this.icon
                            ? html`<div class="pf-v6-c-empty-state__icon">
                                       <pf-v6-icon icon=${this.icon} set="fas" size="lg"></pf-v6-icon>
                                   </div>`
                            : nothing
                    }
                    ${this.title
                        ? html`<div class="pf-v6-c-empty-state__title">
                                   <h2 class="pf-v6-c-empty-state__title-text">${this.title}</h2>
                               </div>`
                        : nothing
                    }
                    <div class="pf-v6-c-empty-state__body">
                        <slot></slot>
                    </div>
                    <div class="pf-v6-c-empty-state__actions">
                        <slot name="actions"></slot>
                    </div>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-empty-state': EmptyStatePanel;
    }
}
