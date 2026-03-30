// SPDX-License-Identifier: LGPL-2.1-or-later
import './plot.css';

import { PlotState } from "plot.js";
import { type SvgPlot, bytes_config } from "cockpit-components-plot.ts";
import "cockpit-components-plot.ts";

const direct_metric = {
    direct: ["mem.util.available"],
    units: "bytes"
};

const pmcd_metric = {
    pmcd: ["mem.util.available"],
    units: "bytes"
};

const internal_metric = {
    internal: ["memory.used"],
    units: "bytes",
};

document.addEventListener("DOMContentLoaded", function() {
    const plot_state = new PlotState();
    plot_state.plot_single('direct', direct_metric);
    plot_state.plot_single('pmcd', pmcd_metric);
    plot_state.plot_single('internal', internal_metric);

    // For the tests
    (window as any).plot_state = plot_state;

    function createPlot(containerId: string, title: string, plotId: string) {
        const container = document.getElementById(containerId)!;
        container.innerHTML = '';
        const el = document.createElement('cockpit-plot') as SvgPlot;
        el.className = "mem-graph";
        el.title = title;
        el.config = bytes_config;
        el.plot_state = plot_state;
        el.plot_id = plotId;
        container.appendChild(el);
    }

    createPlot('plot-direct', 'Direct', 'direct');
    createPlot('plot-pmcd', 'PMCD', 'pmcd');
    createPlot('plot-internal', 'Internal', 'internal');
});
