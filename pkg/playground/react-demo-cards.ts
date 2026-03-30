/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html } from "lit";
import { customElement } from "lit/decorators.js";

@customElement('playground-cards-demo')
export class CardsDemo extends LitElement {
    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <h4>PF4 cards arranged using a PF4 Gallery</h4>
            <div class="pf-v6-l-gallery pf-m-gutter">
                <div class="pf-v6-c-card pf-m-plain pf-m-compact">
                    <div class="pf-v6-c-card__body">I'm a card in a gallery</div>
                </div>
                <div class="pf-v6-c-card pf-m-plain pf-m-compact">
                    <div class="pf-v6-c-card__body">I'm a card in a gallery</div>
                    <div class="pf-v6-c-card__footer">I have a footer</div>
                </div>
                <div class="pf-v6-c-card pf-m-plain pf-m-compact">
                    <div class="pf-v6-c-card__body">I'm a card in a gallery</div>
                </div>
                <div class="pf-v6-c-card pf-m-plain pf-m-compact">
                    <div class="pf-v6-c-card__title">I have a header too</div>
                    <div class="pf-v6-c-card__body">I'm a card in a gallery</div>
                </div>
                <div class="pf-v6-c-card pf-m-plain">
                    <div class="pf-v6-c-card__header">
                        <div class="pf-v6-c-card__header-main">
                            <div class="pf-v6-c-card__title">This is a card header</div>
                        </div>
                        <div class="pf-v6-c-card__actions">
                            <input type="checkbox" />
                            <button class="pf-v6-c-button pf-m-secondary btn">click</button>
                        </div>
                    </div>
                    <div class="pf-v6-c-card__body">I'm a card in a gallery</div>
                </div>
                <div>
                    I'm not a card, but I'm in the gallery too, as a generic GalleryItem.
                </div>
            </div>`;
    }
}

export function showCardsDemo(rootElement: HTMLElement) {
    rootElement.innerHTML = '';
    rootElement.appendChild(document.createElement('playground-cards-demo'));
}

declare global {
    interface HTMLElementTagNameMap {
        'playground-cards-demo': CardsDemo;
    }
}
