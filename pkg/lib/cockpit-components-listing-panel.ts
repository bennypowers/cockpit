/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import './cockpit-components-listing-panel.scss';

export interface TabRenderer {
    name: string;
    render: () => TemplateResult;
}

@customElement('cockpit-listing-panel')
export class ListingPanel extends LitElement {
    @property({ attribute: false }) accessor tabRenderers: TabRenderer[] = [];
    @property() accessor listingDetail = '';
    @property({ type: Number }) accessor initiallyActiveTab = 0;

    @state() accessor #activeTab = 0;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#activeTab = this.initiallyActiveTab;
    }

    override render() {
        return html`
            <div class="ct-listing-panel">
                ${this.listingDetail ? html`
                    <div class="ct-listing-panel-actions pf-v6-c-tabs">
                        <span class="ct-listing-panel-caption">${this.listingDetail}</span>
                    </div>` : nothing}
                ${this.tabRenderers.length ? html`
                    <pf-v6-tabs>
                        ${this.tabRenderers.map((itm, idx) => html`
                            <pf-v6-tab slot="tab" ?active=${idx === this.#activeTab}
                                @click=${() => { this.#activeTab = idx }}>
                                ${itm.name}
                            </pf-v6-tab>
                        `)}
                    </pf-v6-tabs>
                    <div class="ct-listing-panel-body">
                        ${this.tabRenderers[this.#activeTab]?.render()}
                    </div>
                ` : nothing}
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-listing-panel': ListingPanel;
    }
}
