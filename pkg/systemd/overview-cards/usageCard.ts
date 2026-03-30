/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import * as machine_info from "machine-info.js";

import "./usageCard.scss";

const _ = cockpit.gettext;

const METRICS_SPEC = {
    payload: "metrics1", source: "internal", interval: 3000,
    metrics: [
        { name: "cpu.basic.user", derive: "rate" },
        { name: "cpu.basic.system", derive: "rate" },
        { name: "cpu.basic.nice", derive: "rate" },
        { name: "memory.used" },
    ]
};

@customElement('usage-card')
export class UsageCard extends LitElement {
    @state() accessor #memTotal = 0;
    @state() accessor #memUsed = 0;
    @state() accessor #memUsedText = ' ';
    @state() accessor #numCpu = 1;
    @state() accessor #cpuUsed = 0;

    #metrics_channel: any = null;
    #samples: any[] = [];

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        machine_info.cpu_ram_info().then((info: any) => { this.#memTotal = info.memory; this.#numCpu = info.cpus });
        cockpit.addEventListener("visibilitychange", () => this.#onVisibilityChange());
        this.#onVisibilityChange();
    }

    #onVisibilityChange() {
        if (cockpit.hidden && this.#metrics_channel !== null) {
            this.#metrics_channel.removeEventListener("message", this.#onMetricsUpdate);
            this.#metrics_channel.close();
            this.#metrics_channel = null;
            return;
        }
        if (!cockpit.hidden && this.#metrics_channel === null) {
            this.#metrics_channel = cockpit.channel(METRICS_SPEC);
            this.#metrics_channel.addEventListener("closed", (_ev: any, error: any) => console.error("metrics closed:", error));
            this.#metrics_channel.addEventListener("message", this.#onMetricsUpdate);
        }
    }

    #onMetricsUpdate = (_event: any, message: string) => {
        const data = JSON.parse(message);
        if (!Array.isArray(data)) { this.#samples = []; return; }
        data.forEach((samples: any) => {
            samples.forEach((sample: any, i: number) => { if (sample !== null) this.#samples[i] = sample; });
        });

        if (this.#samples[0] !== false) {
            this.#cpuUsed = Math.round((this.#samples[0] + this.#samples[1] + this.#samples[2]) / 10 / this.#numCpu);
        }

        let used_text;
        if (this.#memTotal) {
            const [total_fmt, unit] = cockpit.format_bytes(this.#memTotal, { base2: true, separate: true, precision: 2 });
            const used_fmt = cockpit.format_bytes(this.#samples[3], unit, { separate: true, precision: 2 })[0];
            used_text = cockpit.format("$0 / $1 $2", used_fmt, total_fmt, unit);
        } else {
            used_text = " ";
        }
        this.#memUsed = this.#samples[3];
        this.#memUsedText = used_text;
    };

    override render() {
        const fraction = this.#memTotal ? this.#memUsed / this.#memTotal : 0;
        const cores_str = cockpit.format(cockpit.ngettext("of $0 CPU", "of $0 CPUs", this.#numCpu), this.#numCpu);

        return html`
            <div class="pf-v6-c-card system-usage">
                <div class="pf-v6-c-card__title">${_("Usage")}</div>
                <div class="pf-v6-c-card__body">
                    <pf-v6-table compact grid-breakpoint="grid-md">
                        <tbody class="pf-v6-c-table__tbody">
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" id="system-usage-cpu-progress" scope="row">${_("CPU")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td">
                                    <div class="pf-v6-c-progress pf-m-sm ${this.#cpuUsed > 90 ? 'pf-m-danger' : ''}"
                                         role="progressbar" aria-valuenow=${this.#cpuUsed} aria-valuemin="0" aria-valuemax="100"
                                         aria-labelledby="system-usage-cpu-progress">
                                        <div class="pf-v6-c-progress__bar" style="width:${this.#cpuUsed}%">
                                            <div class="pf-v6-c-progress__indicator"></div>
                                        </div>
                                        <div class="pf-v6-c-progress__status">${this.#cpuUsed}% ${cores_str}</div>
                                    </div>
                                </pf-v6-td>
                            </pf-v6-tr>
                            <pf-v6-tr class="pf-v6-c-table__tr">
                                <pf-v6-th class="pf-v6-c-table__th" id="system-usage-memory-progress" scope="row">${_("Memory")}</pf-v6-th>
                                <pf-v6-td class="pf-v6-c-table__td">
                                    <div class="pf-v6-c-progress pf-m-sm ${fraction > 0.9 ? 'pf-m-danger' : ''}"
                                         role="progressbar" aria-valuenow=${Math.round(fraction * 100)} aria-valuemin="0" aria-valuemax="100"
                                         aria-labelledby="system-usage-memory-progress">
                                        <div class="pf-v6-c-progress__bar" style="width:${fraction * 100}%">
                                            <div class="pf-v6-c-progress__indicator"></div>
                                        </div>
                                        <div class="pf-v6-c-progress__status">${this.#memUsedText}</div>
                                    </div>
                                </pf-v6-td>
                            </pf-v6-tr>
                        </pf-v6-tbody>
                    </pf-v6-table>
                </div>
                <div class="pf-v6-c-card__footer">
                    <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline"
                       @click=${(ev: Event) => { ev.preventDefault(); cockpit.jump("/metrics", cockpit.transport.host) }}>
                        ${_("View metrics and history")}
                    </a>
                </div>
            </div>`;
    }
}

declare global { interface HTMLElementTagNameMap { 'usage-card': UsageCard; } }
