/*
 * Copyright (C) 2015 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills';
import 'cockpit-dark-theme'; // once per page

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { PlotState } from "plot.js";

import client from "./client";
import { update_plot_state } from "./plot.js";
import { StoragePage } from "./pages.js";

import "./storage.scss";

const _ = cockpit.gettext;

cockpit.translate();

@customElement('storaged-application')
export class StoragedApplication extends LitElement {
    @state() accessor #inited = false;
    @state() accessor #slowInit = false;
    @state() accessor #path: string[] = cockpit.location.path;

    #plotState = new PlotState();

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        client.addEventListener("changed", () => { if (!client.busy) this.requestUpdate() });
        cockpit.addEventListener("locationchanged", () => { this.#path = cockpit.location.path });
        client.init(() => { this.#inited = true });
        window.setTimeout(() => { if (!this.#inited) this.#slowInit = true }, 1000);

        document.body.removeAttribute("hidden");

        window.addEventListener('beforeunload', event => {
            if (client.busy) {
                event.preventDefault();
                event.returnValue = '';
                return '';
            }
        });
    }

    override render() {
        if (!this.#inited) {
            if (this.#slowInit)
                return html`<cockpit-empty-state loading title=${_("Loading...")}></cockpit-empty-state>`;
            return nothing;
        }

        if (client.features == false || client.younger_than("2.6"))
            return html`<cockpit-empty-state icon="exclamation-circle"
                title=${_("Storage can not be managed on this system.")}></cockpit-empty-state>`;

        update_plot_state(this.#plotState, client);

        return StoragePage({ location: this.#path, plot_state: this.#plotState });
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'storaged-application': StoragedApplication;
    }
}
