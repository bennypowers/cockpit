/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, svg, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { ref, createRef, type Ref } from 'lit/directives/ref.js';

import * as timeformat from "timeformat";
import '@patternfly/patternfly/patternfly-charts.scss';
import "cockpit-components-plot.scss";

const _ = cockpit.gettext;

function time_ticks(data: any[]) {
    const first_plot = data[0].data;
    const start_ms = first_plot[0][0];
    const end_ms = first_plot[first_plot.length - 1][0];

    const sizes_in_seconds = [
        60, 5 * 60, 10 * 60, 30 * 60, 60 * 60,
        6 * 60 * 60, 12 * 60 * 60, 24 * 60 * 60,
        7 * 24 * 60 * 60, 30 * 24 * 60 * 60,
        183 * 24 * 60 * 60, 365 * 24 * 60 * 60,
        10 * 365 * 24 * 60 * 60
    ];

    let size: number = 0;
    for (let i = 0; i < sizes_in_seconds.length; i++) {
        if (((end_ms - start_ms) / 1000) / sizes_in_seconds[i] < 10 || i == sizes_in_seconds.length - 1) {
            size = sizes_in_seconds[i] * 1000;
            break;
        }
    }

    const now_date = new Date();
    const start_date = new Date(start_ms);

    let include_year = true;
    let include_month_and_day = true;

    if (start_date.getFullYear() == now_date.getFullYear()) {
        include_year = false;
        if (start_date.getMonth() == now_date.getMonth() && start_date.getDate() == now_date.getDate())
            include_month_and_day = false;
    }

    const ticks: number[] = [];
    let t = Math.ceil(start_ms / size) * size;
    while (t < end_ms) {
        ticks.push(t);
        t += size;
    }

    function pad(n: number) {
        let str = n.toFixed();
        if (str.length == 1)
            str = '0' + str;
        return str;
    }

    function format_tick(val: number) {
        const d = new Date(val);
        let label = ' ';

        if (include_month_and_day) {
            if (include_year)
                label += timeformat.date(d) + '\n';
            else
                label += timeformat.formatter({ month: "long" }).format(d) + ' ' + d.getDate().toFixed() + '\n';
        }
        label += pad(d.getHours()) + ':' + pad(d.getMinutes());

        return label;
    }

    return {
        ticks,
        formatter: format_tick,
        start: start_ms,
        end: end_ms
    };
}

function value_ticks(data: any[], config: any) {
    let max = config.min_max;
    const last_plot = data[data.length - 1].data;
    for (let i = 0; i < last_plot.length; i++) {
        const s = last_plot[i][1] || last_plot[i][2];
        if (s > max)
            max = s;
    }

    let unit = 1;
    while (config.base_unit && max > unit * config.base_unit)
        unit *= config.base_unit;

    let size = Math.pow(10, Math.floor(Math.log10(max / unit))) * unit;

    while (max / size > 7)
        size *= 2;
    while (max / size < 3 && size / unit >= 10)
        size /= 2;

    const ticks: number[] = [];
    for (let t = 0; t < max + size; t += size)
        ticks.push(t);

    if (config.pull_out_unit) {
        const unit_str = config.formatter(unit, config.base_unit, true)[1];
        return {
            ticks,
            formatter: (val: number) => config.formatter(val, unit_str, true)[0],
            unit: unit_str,
            max: ticks[ticks.length - 1]
        };
    } else {
        return {
            ticks,
            formatter: config.formatter,
            max: ticks[ticks.length - 1]
        };
    }
}

interface ZoomState {
    x_range: number;
    enable_zoom_out: boolean;
    enable_zoom_in: boolean;
    enable_scroll_left: boolean;
    enable_scroll_right: boolean;
    set_range: (seconds: number) => void;
    goto_now: () => void;
    zoom_out: () => void;
    zoom_in: (range: number, end: number) => void;
    scroll_left: () => void;
    scroll_right: () => void;
    addEventListener: (event: string, handler: () => void) => void;
    removeEventListener: (event: string, handler: () => void) => void;
}

interface PlotState {
    zoom_state: ZoomState | null;
    data: (plot_id: string) => any[] | null;
    addEventListener: (event: string, handler: () => void) => void;
    removeEventListener: (event: string, handler: () => void) => void;
}

@customElement('cockpit-zoom-controls')
export class ZoomControls extends LitElement {
    @property({ attribute: false }) accessor plot_state!: PlotState;

    @state() accessor #isOpen = false;
    @state() accessor #tick = 0; // Incremented to trigger re-render on events

    #plotHandler = () => { this.#tick++; this.requestUpdate() };
    #zoomHandler = () => { this.#tick++; this.requestUpdate() };

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.plot_state?.addEventListener("changed", this.#plotHandler);
        this.plot_state?.zoom_state?.addEventListener("changed", this.#zoomHandler);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.plot_state?.removeEventListener("changed", this.#plotHandler);
        this.plot_state?.zoom_state?.removeEventListener("changed", this.#zoomHandler);
    }

    #formatRange(seconds: number): string {
        let n: number;
        if (seconds >= 365 * 24 * 60 * 60) {
            n = Math.ceil(seconds / (365 * 24 * 60 * 60));
            return cockpit.format(cockpit.ngettext("$0 year", "$0 years", n), n);
        } else if (seconds >= 30 * 24 * 60 * 60) {
            n = Math.ceil(seconds / (30 * 24 * 60 * 60));
            return cockpit.format(cockpit.ngettext("$0 month", "$0 months", n), n);
        } else if (seconds >= 7 * 24 * 60 * 60) {
            n = Math.ceil(seconds / (7 * 24 * 60 * 60));
            return cockpit.format(cockpit.ngettext("$0 week", "$0 weeks", n), n);
        } else if (seconds >= 24 * 60 * 60) {
            n = Math.ceil(seconds / (24 * 60 * 60));
            return cockpit.format(cockpit.ngettext("$0 day", "$0 days", n), n);
        } else if (seconds >= 60 * 60) {
            n = Math.ceil(seconds / (60 * 60));
            return cockpit.format(cockpit.ngettext("$0 hour", "$0 hours", n), n);
        } else {
            n = Math.ceil(seconds / 60);
            return cockpit.format(cockpit.ngettext("$0 minute", "$0 minutes", n), n);
        }
    }

    #rangeItem(seconds: number, title: string) {
        return html`
            <li class="pf-v6-c-menu__list-item" role="menuitem">
                <button class="pf-v6-c-menu__item" type="button"
                        @click=${() => { this.#isOpen = false; this.plot_state.zoom_state?.set_range(seconds) }}>
                    <span class="pf-v6-c-menu__item-main">
                        <span class="pf-v6-c-menu__item-text">${title}</span>
                    </span>
                </button>
            </li>`;
    }

    override render() {
        const zoom_state = this.plot_state?.zoom_state;
        if (!zoom_state)
            return nothing;

        return html`
            <div id="zoom-control" class="pf-v6-l-flex pf-m-align-items-center pf-m-gap-sm">
                <div class="pf-v6-c-dropdown ${this.#isOpen ? 'pf-m-expanded' : ''}">
                    <button class="pf-v6-c-dropdown__toggle pf-v6-c-button pf-m-secondary" type="button"
                            @click=${() => { this.#isOpen = !this.#isOpen }}>
                        <span class="pf-v6-c-dropdown__toggle-text">${this.#formatRange(zoom_state.x_range)}</span>
                        <span class="pf-v6-c-dropdown__toggle-icon">&#x25BE;</span>
                    </button>
                    ${this.#isOpen
                        ? html`
                            <div class="pf-v6-c-dropdown__menu">
                                <ul class="pf-v6-c-menu__list" role="menu">
                                    <li class="pf-v6-c-menu__list-item" role="menuitem">
                                        <button class="pf-v6-c-menu__item" type="button"
                                                @click=${() => { zoom_state.goto_now(); this.#isOpen = false }}>
                                            <span class="pf-v6-c-menu__item-main">
                                                <span class="pf-v6-c-menu__item-text">${_("Go to now")}</span>
                                            </span>
                                        </button>
                                    </li>
                                    <li class="pf-v6-c-divider" role="separator"></li>
                                    ${this.#rangeItem(5 * 60, _("5 minutes"))}
                                    ${this.#rangeItem(60 * 60, _("1 hour"))}
                                    ${this.#rangeItem(6 * 60 * 60, _("6 hours"))}
                                    ${this.#rangeItem(24 * 60 * 60, _("1 day"))}
                                    ${this.#rangeItem(7 * 24 * 60 * 60, _("1 week"))}
                                </ul>
                            </div>`
                        : nothing}
                </div>
                <button class="pf-v6-c-button pf-m-secondary" type="button"
                        ?disabled=${!zoom_state.enable_zoom_out}
                        aria-label=${_("Zoom out")}
                        @click=${() => zoom_state.zoom_out()}>
                    <span class="pf-v6-c-button__icon"><i class="fas fa-search-minus" aria-hidden="true"></i></span>
                </button>
                <button class="pf-v6-c-button pf-m-secondary" type="button"
                        ?disabled=${!zoom_state.enable_scroll_left}
                        aria-label=${_("Scroll left")}
                        @click=${() => zoom_state.scroll_left()}>
                    <span class="pf-v6-c-button__icon"><i class="fas fa-angle-left" aria-hidden="true"></i></span>
                </button>
                <button class="pf-v6-c-button pf-m-secondary" type="button"
                        ?disabled=${!zoom_state.enable_scroll_right}
                        aria-label=${_("Scroll right")}
                        @click=${() => zoom_state.scroll_right()}>
                    <span class="pf-v6-c-button__icon"><i class="fas fa-angle-right" aria-hidden="true"></i></span>
                </button>
            </div>`;
    }
}

@customElement('cockpit-plot')
export class SvgPlot extends LitElement {
    @property() accessor title = '';
    @property({ attribute: false }) accessor config: any;
    @property({ attribute: false }) accessor plot_state!: PlotState;
    @property() accessor plot_id = '';
    @property() accessor className = '';

    @state() accessor #containerWidth = 0;
    @state() accessor #containerHeight = 0;
    @state() accessor #measureWidth = 36;
    @state() accessor #measureHeight = 20;
    @state() accessor #selection: { start: number; stop: number; left: number; right: number } | null = null;
    @state() accessor #tick = 0;

    #containerRef: Ref<HTMLDivElement> = createRef();
    #measureRef: Ref<SVGTextElement> = createRef();
    #resizeObserver: ResizeObserver | null = null;
    #plotHandler = () => { this.#tick++; this.requestUpdate() };
    #changedHandler = () => { this.#tick++; this.requestUpdate() };

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.plot_state?.addEventListener("plot:" + this.plot_id, this.#plotHandler);
        this.plot_state?.addEventListener("changed", this.#changedHandler);
        window.addEventListener('resize', this.#onResize);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.plot_state?.removeEventListener("plot:" + this.plot_id, this.#plotHandler);
        this.plot_state?.removeEventListener("changed", this.#changedHandler);
        window.removeEventListener('resize', this.#onResize);
        this.#resizeObserver?.disconnect();
    }

    #onResize = () => {
        this.#updateSizes();
    };

    override updated() {
        this.#updateSizes();

        // Set up ResizeObserver if not already
        if (!this.#resizeObserver && this.#containerRef.value) {
            this.#resizeObserver = new ResizeObserver(() => this.#updateSizes());
            this.#resizeObserver.observe(this.#containerRef.value);
        }
    }

    #updateSizes() {
        if (this.#containerRef.value) {
            const rect = this.#containerRef.value.getBoundingClientRect();
            if (Math.abs(rect.width - this.#containerWidth) > 2 || Math.abs(rect.height - this.#containerHeight) > 2) {
                this.#containerWidth = rect.width;
                this.#containerHeight = rect.height;
            }
        }
        if (this.#measureRef.value) {
            const rect = this.#measureRef.value.getBoundingClientRect();
            if (Math.abs(rect.width - this.#measureWidth) > 2 || Math.abs(rect.height - this.#measureHeight) > 2) {
                this.#measureWidth = rect.width;
                this.#measureHeight = rect.height;
            }
        }
    }

    #makeChart(chart_data: any[]): TemplateResult | null {
        const w = this.#containerWidth;
        const h = this.#containerHeight;
        if (w == 0 || h == 0) return null;

        const t_ticks = time_ticks(chart_data);
        const y_ticks = value_ticks(chart_data, this.config);

        const x_off = t_ticks.start;
        const x_range = t_ticks.end - t_ticks.start;
        const y_range = y_ticks.max;
        const tick_length = 5;
        const tick_gap = 3;

        const m_left = Math.ceil(this.#measureWidth) + tick_gap + tick_length;
        const m_right = 30;
        const m_top = (y_ticks.unit || this.title ? 1.5 : 0.5) * Math.ceil(this.#measureHeight);
        const m_bottom = tick_length + tick_gap + 2 * Math.ceil(this.#measureHeight);

        const x_coord = (x: number) => (x - x_off) / x_range * (w - m_left - m_right) + m_left;
        const x_value = (c: number) => (c - m_left) / (w - m_left - m_right) * x_range + x_off;
        const y_coord = (y: number) => h - Math.max(y, 0) / y_range * (h - m_top - m_bottom) - m_bottom;

        const cmd = (op: string, x: number, y: number) => op + x.toFixed() + "," + y.toFixed() + " ";

        const makePath = (data: number[][], hover_arg: string) => {
            let d = cmd("M", m_left, h - m_bottom);
            for (let i = 0; i < data.length; i++)
                d += cmd("L", x_coord(data[i][0]), y_coord(data[i][1]));
            d += cmd("L", w - m_right, h - m_bottom);
            d += "z";
            return svg`<path d=${d} role="presentation"><title>${hover_arg}</title></path>`;
        };

        const paths = [];
        for (let i = chart_data.length - 1; i >= 0; i--)
            paths.push(makePath(chart_data[i].data, chart_data[i].name || 'true'));

        const startDragging = (event: MouseEvent) => {
            if (event.button !== 0) return;
            const bounds = this.#containerRef.value?.getBoundingClientRect();
            if (!bounds) return;
            const x = event.clientX - bounds.x;
            if (x >= m_left && x < w - m_right)
                this.#selection = { start: x, stop: x, left: x, right: x };
        };

        const drag = (event: MouseEvent) => {
            if (!this.#selection) return;
            const bounds = this.#containerRef.value?.getBoundingClientRect();
            if (!bounds) return;
            let x = event.clientX - bounds.x;
            if (x < m_left) x = m_left;
            if (x > w - m_right) x = w - m_right;
            this.#selection = {
                start: this.#selection.start, stop: x,
                left: Math.min(this.#selection.start, x),
                right: Math.max(this.#selection.start, x)
            };
        };

        const stopDragging = () => {
            if (!this.#selection) return;
            const left = x_value(this.#selection.left) / 1000;
            const right = x_value(this.#selection.right) / 1000;
            this.plot_state.zoom_state?.zoom_in(right - left, right);
            this.#selection = null;
        };

        const cancelDragging = () => { this.#selection = null };

        return html`
            <svg width=${w} height=${h}
                 class="ct-plot"
                 aria-label=${this.title}
                 aria-hidden="true"
                 role="img"
                 @mousedown=${this.plot_state.zoom_state?.enable_zoom_in ? startDragging : null}
                 @mouseup=${this.#selection ? stopDragging : null}
                 @mousemove=${this.#selection ? drag : null}
                 @mouseleave=${cancelDragging}>
                ${svg`<title>${this.title}</title>
                <text x=${0} y=${-20} class="ct-plot-widest" ${ref(this.#measureRef)} aria-hidden="true">${this.config.widest_string}</text>
                <rect x=${m_left} y=${m_top} width=${w - m_left - m_right} height=${h - m_top - m_bottom}
                      class="ct-plot-border"></rect>
                ${y_ticks.unit
                    ? svg`<text x=${m_left - tick_length - tick_gap} y=${0.5 * m_top}
                                class="ct-plot-unit" text-anchor="end">${y_ticks.unit}</text>`
                    : nothing}
                ${this.title
                    ? svg`<text x=${m_left} y=${0.5 * m_top} class="ct-plot-title">${this.title}</text>`
                    : nothing}
                <g class="ct-plot-lines" role="presentation">
                    ${y_ticks.ticks.map((t: number) =>
                        svg`<line x1=${m_left - tick_length} x2=${w - m_right}
                                  y1=${y_coord(t)} y2=${y_coord(t)}></line>`)}
                </g>
                <g class="ct-plot-ticks" role="presentation">
                    ${t_ticks.ticks.map((t: number) =>
                        svg`<line x1=${x_coord(t)} x2=${x_coord(t)}
                                  y1=${h - m_bottom} y2=${h - m_bottom + tick_length}></line>`)}
                </g>
                <g class="ct-plot-paths">
                    ${paths}
                </g>
                <rect x=${0} y=${h - m_bottom - 1} width=${w} height=${5} fill="transparent"></rect>
                <g class="ct-plot-axis ct-plot-axis-y" text-anchor="end">
                    ${y_ticks.ticks.map((t: number) =>
                        svg`<text x=${m_left - tick_length - tick_gap} y=${y_coord(t) + 5}>${y_ticks.formatter(t)}</text>`)}
                </g>
                <g class="ct-plot-axis ct-plot-axis-x" text-anchor="middle">
                    ${t_ticks.ticks.map((t: number) => {
                        const lines = t_ticks.formatter(t).split("\n");
                        return svg`<text y=${h - m_bottom + tick_length + tick_gap}>
                            ${lines.map((s: string) =>
                                svg`<tspan x=${x_coord(t)} dy="1.2em">${s}</tspan>`)}
                        </text>`;
                    })}
                </g>
                ${this.#selection
                    ? svg`<rect x=${this.#selection.left} y=${m_top}
                                width=${this.#selection.right - this.#selection.left}
                                height=${h - m_top - m_bottom}
                                class="ct-plot-selection"></rect>`
                    : nothing}`}
            </svg>`;
    }

    override render() {
        const chart_data = this.plot_state?.data(this.plot_id);
        if (!chart_data || chart_data.length == 0)
            return nothing;

        const chart = this.#makeChart(chart_data);

        return html`<div class=${this.className} ${ref(this.#containerRef)}>${chart}</div>`;
    }
}

export const bytes_config = {
    base_unit: 1024,
    min_max: 10240,
    pull_out_unit: true,
    widest_string: "MiB",
    formatter: cockpit.format_bytes
};

export const bytes_per_sec_config = {
    base_unit: 1024,
    min_max: 10240,
    pull_out_unit: true,
    widest_string: "MiB/s",
    formatter: cockpit.format_bytes_per_sec
};

export const bits_per_sec_config = {
    base_unit: 1000,
    min_max: 10000,
    pull_out_unit: true,
    widest_string: "Mbps",
    formatter: cockpit.format_bits_per_sec
};

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-zoom-controls': ZoomControls;
        'cockpit-plot': SvgPlot;
    }
}
