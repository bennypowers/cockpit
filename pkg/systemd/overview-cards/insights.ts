/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import * as service from "service.js";
import { superuser } from "superuser";
import insights_poll_hack_sh from "./insights-poll-hack.sh";
import "./insights.scss";

const _ = cockpit.gettext;

@customElement('insights-status')
export class InsightsStatus extends LitElement {
    @state() accessor #id: string | null = null;
    @state() accessor #hits: { n: number; n_by_risk: number[] } | null = null;
    @state() accessor #tick = 0;

    #insights_client_timer: any;
    #subman_supports_insights: boolean;
    #id_watch: any = null;
    #hits_watch: any = null;
    #upload_watch: any = null;
    #pollster: any = null;

    constructor() {
        super();
        this.#subman_supports_insights = !!(cockpit.manifests.subscriptions?.features?.insights);
        this.#insights_client_timer = service.proxy("insights-client.timer");
        this.#insights_client_timer.addEventListener("changed", () => { this.#tick++ });
        superuser.addEventListener("changed", () => this.#setupWatches());
    }

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#setupWatches();
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#closeWatches();
    }

    #setupWatches() {
        if (superuser.allowed == null) return;

        const watch = (name: string, setter: (data: any) => void, parser: (data: string) => any) => {
            return cockpit.file(name, { superuser: "try", syntax: { parse: parser } }).watch((data: any, _tag: any, error: any) => {
                if (error) console.warn("Parse error", name, error.toString());
                setter(data);
            });
        };

        if (this.#id_watch) this.#id_watch.remove();
        this.#id_watch = watch("/var/lib/insights/host-details.json",
            (data: any) => { this.#id = data },
            (data: string) => JSON.parse(data).results[0].id);

        if (this.#hits_watch) this.#hits_watch.remove();
        this.#hits_watch = watch("/var/lib/insights/insights-details.json",
            (data: any) => { this.#hits = data },
            (data: string) => {
                const json = JSON.parse(data);
                const n_hits_by_risk = [0, 0, 0, 0];
                json.forEach((r: any) => {
                    const risk_index = Math.max(1, Math.min(5, Math.floor(r.rule.total_risk || 0))) - 1;
                    n_hits_by_risk[risk_index] += 1;
                });
                return { n: json.length, n_by_risk: n_hits_by_risk };
            });

        if (this.#upload_watch) this.#upload_watch.remove();
        this.#upload_watch = cockpit.file("/etc/insights-client/.lastupload").watch((data: any) => {
            if (this.#pollster) { this.#pollster.close(); this.#pollster = null; }
            if (data) this.#pollster = cockpit.script(insights_poll_hack_sh, [], { superuser: "require" });
        });
    }

    #closeWatches() {
        if (this.#id_watch) this.#id_watch.remove();
        if (this.#hits_watch) this.#hits_watch.remove();
        if (this.#upload_watch) this.#upload_watch.remove();
    }

    override render() {
        void this.#tick;
        if (!this.#insights_client_timer) return nothing;
        if (!this.#insights_client_timer.exists) return nothing;

        if (!this.#insights_client_timer.enabled) {
            if (this.#subman_supports_insights) {
                return html`
                    <li class="system-health-insights">
                        <div class="pf-v6-l-flex pf-m-nowrap pf-m-space-items-sm pf-m-align-items-center">
                            <pf-v6-icon icon="exclamation-triangle" set="fas" status="warning" class="ct-exclamation-triangle"></pf-v6-icon>
                            <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                               @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/subscriptions") }}>
                                ${_("Not connected to Insights")}
                            </a>
                        </div>
                    </li>`;
            }
            return nothing;
        }

        const url = this.#id
            ? "https://console.redhat.com/insights/inventory/" + this.#id
            : "https://console.redhat.com/insights";

        if (!this.#hits) return nothing;

        const n = this.#hits.n;
        const by_risk = this.#hits.n_by_risk;
        let icon, text;

        if (n == 0) {
            icon = html`<pf-v6-icon icon="check" set="fas" status="success" class="ct-check-circle"></pf-v6-icon>`;
            text = _("No rule hits");
        } else {
            icon = html`<span class="insights-icon" style="--critical:${by_risk[3]};--important:${by_risk[2]};--moderate:${by_risk[1]};--low:${by_risk[0]}">
                <span class="insights-icon-critical"></span><span class="insights-icon-important"></span>
                <span class="insights-icon-moderate"></span><span class="insights-icon-low"></span>
            </span>`;
            if (by_risk[3]) text = cockpit.format(cockpit.ngettext("$0 critical hit", "$0 hits, including critical", n), n);
            else if (by_risk[2]) text = cockpit.format(cockpit.ngettext("$0 important hit", "$0 hits, including important", n), n);
            else if (by_risk[1]) text = cockpit.format(cockpit.ngettext("$0 moderate hit", "$0 hits, including moderate", n), n);
            else text = cockpit.format(cockpit.ngettext("$0 low severity hit", "$0 low severity hits", n), n);
        }

        return html`
            <li class="system-health-insights">
                <div class="pf-v6-l-flex pf-m-nowrap pf-m-space-items-sm pf-m-align-items-center">
                    ${icon}
                    <a href=${url} class="pf-v6-c-button pf-m-link pf-m-inline" target="_blank" rel="noopener noreferrer">
                        ${_("Insights: ")} ${text}
                        <pf-v6-icon icon="external-link-square-alt" set="fas"></pf-v6-icon>
                    </a>
                </div>
            </li>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'insights-status': InsightsStatus; } }
