/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { bits_per_sec_config } from 'cockpit-components-plot.ts';

const _ = cockpit.gettext;

@customElement('network-plots')
export class NetworkPlots extends LitElement {
    @property({ attribute: false }) accessor plot_state: any = null;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="pf-v6-l-split">
                <div class="pf-v6-l-split__item pf-m-fill"></div>
                <div class="pf-v6-l-split__item">
                    <cockpit-zoom-controls .plot_state=${this.plot_state}></cockpit-zoom-controls>
                </div>
            </div>
            <div class="pf-v6-l-grid pf-m-gutter" style="--pf-v6-l-grid--m-gutter--GridGap: var(--pf-v6-global--spacer--md);">
                <div class="pf-v6-l-grid__item pf-m-12-col pf-m-6-col-on-md">
                    <cockpit-plot class="network-graph"
                        title=${_("Transmitting")}
                        .config=${bits_per_sec_config}
                        .plot_state=${this.plot_state}
                        plot_id="tx"></cockpit-plot>
                </div>
                <div class="pf-v6-l-grid__item pf-m-12-col pf-m-6-col-on-md">
                    <cockpit-plot class="network-graph"
                        title=${_("Receiving")}
                        .config=${bits_per_sec_config}
                        .plot_state=${this.plot_state}
                        plot_id="rx"></cockpit-plot>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'network-plots': NetworkPlots;
    }
}
