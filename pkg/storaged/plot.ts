/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { html, type TemplateResult } from 'lit';

import { decode_filename, get_other_devices } from "./utils.js";

const _ = cockpit.gettext;

const single_read_metric = {
    direct: ["disk.all.read_bytes"],
    internal: ["disk.all.read"],
    units: "bytes",
    derive: "rate",
    threshold: 1000
};

const single_write_metric = {
    direct: ["disk.all.write_bytes"],
    internal: ["disk.all.written"],
    units: "bytes",
    derive: "rate",
    threshold: 1000
};

const instances_read_metric = {
    direct: "disk.dev.read_bytes",
    internal: "block.device.read",
    units: "bytes",
    derive: "rate",
    threshold: 1000
};

const instances_write_metric = {
    direct: "disk.dev.write_bytes",
    internal: "block.device.written",
    units: "bytes",
    derive: "rate",
    threshold: 1000
};

export function update_plot_state(ps: any, client: any) {
    const devs: string[] = [];

    const blocks = Object.keys(client.drives).map((p: string) => client.drives_block[p])
        .concat(get_other_devices(client).map((p: string) => client.blocks[p]));

    blocks.forEach((block: any) => {
        const dev = block && decode_filename(block.Device).replace(/^\/dev\//, "");
        if (dev) devs.push(dev);
    });

    if (devs.length > 10) {
        ps.plot_single('read', single_read_metric);
        ps.plot_single('write', single_write_metric);
    } else {
        ps.plot_instances('read', instances_read_metric, devs);
        ps.plot_instances('write', instances_write_metric, devs);
    }
}

export function StoragePlots({ plot_state }: { plot_state: any }): TemplateResult {
    // bytes_per_sec_config is imported at runtime from the already-ported cockpit-components-plot
    return html`
        <div class="pf-v6-l-split">
            <div class="pf-v6-l-split__item pf-m-fill"></div>
            <div class="pf-v6-l-split__item">
                <cockpit-zoom-controls .plot_state=${plot_state}></cockpit-zoom-controls>
            </div>
        </div>
        <div class="pf-v6-l-grid pf-m-gutter pf-m-6-col-on-md">
            <div class="pf-v6-l-grid__item">
                <cockpit-plot class="storage-graph"
                    title=${_("Reading")}
                    .plot_state=${plot_state}
                    plot_id="read">
                </cockpit-plot>
            </div>
            <div class="pf-v6-l-grid__item">
                <cockpit-plot class="storage-graph"
                    title=${_("Writing")}
                    .plot_state=${plot_state}
                    plot_id="write">
                </cockpit-plot>
            </div>
        </div>`;
}
