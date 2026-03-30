/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import cockpit from 'cockpit';
import * as machine_info from "../lib/machine-info.js";
import * as service from "service";
import * as timeformat from "timeformat";
import { superuser } from "superuser";
import { journal } from "journal";
import { read_os_release } from "os-release";
import { get_manifest_config_matchlist } from "utils";
import { dialogsContext, type Dialogs } from "dialogs.ts";

import "cockpit-components-simple-select.ts";
import "cockpit-components-checkbox-select.ts";
import "cockpit-components-empty-state.ts";
import "cockpit-components-logs-panel.ts";
import "cockpit-components-install-dialog.ts";
import "cockpit-components-inline-notification.ts";
import "cockpit-components-firewalld-request.ts";
import { install_dialog } from "cockpit-components-install-dialog.ts";
import { JournalOutput } from "cockpit-components-logs-panel.ts";

import "./metrics.scss";
import "journal.css";
import { getPackageManager } from 'packagemanager.js';

const MSEC_PER_H = 3600000;
const INTERVAL = 5000;
const SAMPLES_PER_H = MSEC_PER_H / INTERVAL;
const SAMPLES_PER_MIN = SAMPLES_PER_H / 60;
const SVG_YMAX = (SAMPLES_PER_MIN - 1);
const LOAD_HOURS = 12;
const _ = cockpit.gettext;

// format Date as YYYY-MM-DD HH:mm:ss UTC which is human friendly and systemd compatible
const formatUTC_ISO = (t: Date) => `${t.getUTCFullYear()}-${t.getUTCMonth() + 1}-${t.getUTCDate()} ${t.getUTCHours()}:${t.getUTCMinutes()}:${t.getUTCSeconds()} UTC`;

// podman's containers cgroup
const podmanCgroupRe = /libpod-(?<containerid>[a-z|0-9]{64})\.scope$/;
// cgroup userid
const useridCgroupRe = /user-(?<userid>\d+).slice/;

// keep track of maximum values for unbounded data, so that we can normalize it properly
// pre-init them to avoid inflating noise
let scaleSatCPU = 4;
let scaleUseDisks = 10000; // KB/s
let scaleUseNetwork = 100000; // B/s

let numCpu = 1;
let memTotal: number; // bytes
let swapTotal: number | undefined; // bytes, can be undefined

const machine_info_promise = machine_info.cpu_ram_info();
machine_info_promise.then((info: any) => {
    numCpu = info.cpus;
    memTotal = info.memory;
    swapTotal = info.swap;
});

// round up to the nearest number that has all zeroes except for the first digit
const scaleForValue = (x: number) => {
    const scale = Math.pow(10, Math.floor(Math.log10(x)));
    return Math.ceil(x / scale) * scale;
};

interface ResourceDef {
    name: string;
    event_description: string;
    normalize: (v: any) => number;
    format: (v: any) => string;
}

const RESOURCES: Record<string, ResourceDef> = {
    use_cpu: {
        name: _("CPU usage"),
        event_description: _("CPU"),
        normalize: ([nice, user, sys]: number[]) => (nice + user + sys) / 1000 / numCpu,
        format: ([nice, user, sys]: number[]) => `${_("nice")}: ${Math.round(nice / 10)}%, ${_("user")}: ${Math.round(user / 10)}%, ${_("sys")}: ${Math.round(sys / 10)}%`,
    },
    sat_cpu: {
        name: _("Load"),
        event_description: _("Load"),
        normalize: (load: number) => Math.min(load, scaleSatCPU) / scaleSatCPU,
        format: (load: number) => cockpit.format_number(load),
    },
    use_memory: {
        name: _("Memory usage"),
        event_description: _("Memory"),
        normalize: ([totalKiB, availKiB]: number[]) => 1 - (availKiB / totalKiB),
        format: ([totalKiB, availKiB]: number[]) => `${cockpit.format_bytes((totalKiB - availKiB) * 1024)} / ${cockpit.format_bytes(totalKiB * 1024)}`,
    },
    sat_memory: {
        name: _("Swap out"),
        event_description: _("Swap"),
        normalize: (swapout: number) => swapout > 1000 ? 1 : (swapout > 1 ? 0.3 : 0),
        format: (swapout: number) => cockpit.format(cockpit.ngettext("$0 page", "$0 pages", Math.floor(swapout)), Math.floor(swapout)),
    },
    use_disks: {
        name: _("Disk I/O"),
        event_description: _("Disk I/O"),
        normalize: (KiBps: number) => KiBps / scaleUseDisks,
        format: (KiBps: number) => cockpit.format_bytes_per_sec(KiBps * 1024),
    },
    use_network: {
        name: _("Network I/O"),
        event_description: _("Network I/O"),
        normalize: (bps: number) => bps / scaleUseNetwork,
        format: (bps: number) => cockpit.format_bytes_per_sec(bps),
    },
};

const CURRENT_METRICS = [
    { name: "cpu.basic.user", derive: "rate" },
    { name: "cpu.basic.system", derive: "rate" },
    { name: "cpu.basic.nice", derive: "rate" },
    { name: "memory.used" },
    { name: "memory.swap-used" },
    { name: "disk.all.read", units: "bytes", derive: "rate" },
    { name: "disk.all.written", units: "bytes", derive: "rate" },
    { name: "network.interface.rx", units: "bytes", derive: "rate" },
    { name: "network.interface.tx", units: "bytes", derive: "rate" },
    { name: "cgroup.cpu.usage", derive: "rate" },
    { name: "cgroup.memory.usage" },
    { name: "cpu.core.user", derive: "rate" },
    { name: "cpu.core.system", derive: "rate" },
    { name: "cpu.core.nice", derive: "rate" },
    { name: "disk.dev.read", units: "bytes", derive: "rate" },
    { name: "disk.dev.written", units: "bytes", derive: "rate" },
    { name: "mount.total", units: "bytes" },
    { name: "mount.used", units: "bytes" },
];

const CPU_TEMPERATURE_METRICS = [
    { name: "cpu.temperature" },
];

const PRIVILEGED_METRICS = [
    { name: "disk.cgroup.read", units: "bytes", derive: "rate" },
    { name: "disk.cgroup.written", units: "bytes", derive: "rate" },
];

const HISTORY_METRICS = [
    { name: "kernel.all.cpu.nice", derive: "rate" },
    { name: "kernel.all.cpu.user", derive: "rate" },
    { name: "kernel.all.cpu.sys", derive: "rate" },
    { name: "kernel.all.load" },
    { name: "mem.physmem" },
    { name: "mem.util.available" },
    { name: "swap.pagesout", derive: "rate" },
    { name: "disk.all.total_bytes", derive: "rate" },
    { name: "network.interface.total.bytes", derive: "rate" },
];

function debug(...args: any[]) {
    if (window.debugging == "all" || window.debugging?.includes("metrics"))
        console.debug.apply(console, args);
}

function decompress_samples(samples: any[], state: any[]) {
    samples.forEach((sample, i) => {
        if (sample instanceof Array) {
            if (!state[i])
                state[i] = [];
            sample.forEach((inst, k) => {
                if (typeof inst === 'number')
                    state[i][k] = inst;
            });
        } else if (typeof sample === 'number') {
            state[i] = sample;
        }
    });
}

function make_table_rows(rows: any[][], columnLabels?: string[], rowProps?: (row: any[]) => Record<string, string>) {
    return rows.map((columns, rowIndex) => {
        const props = rowProps ? rowProps(columns) : {};
        const propStr = Object.entries(props).map(([k, v]) => `${k}="${v}"`).join(' ');
        return html`
            <pf-v6-tr ${propStr}>
                ${columns.map((column, columnIndex) =>
                    html`<pf-v6-td data-label=${columnLabels?.[columnIndex] ?? nothing}>${column}</pf-v6-td>`
                )}
            </pf-v6-tr>`;
    });
}

async function get_pcp_packages() {
    const os_release = await read_os_release();
    const pcp_packages = ["pcp"];
    if (os_release.ID !== "arch") {
        pcp_packages.push("python3-pcp");
    }
    return pcp_packages;
}

// null means "not initialized yet"
const invalidService = (proxy: any) => proxy.state === null;
const runningService = (proxy: any) => ['running', 'starting'].indexOf(proxy.state) >= 0;

const wait_cond = (cond: () => boolean, objects: any[]) => {
    return new Promise<void>((resolve) => {
        const check = () => {
            if (cond()) {
                objects.forEach(o => o.removeEventListener("changed", check));
                resolve();
            }
        };
        objects.forEach(o => o.addEventListener("changed", check));
        check();
    });
};

/* ===== CurrentMetrics ===== */

@customElement('metrics-current')
export class CurrentMetrics extends LitElement {
    @state() accessor #userid: string | null = null;
    @state() accessor #memUsed = 0;
    @state() accessor #swapUsed: number | null = null;
    @state() accessor #cpuUsed = 0;
    @state() accessor #cpuCoresUsed: number[] = [];
    @state() accessor #loadAvg: string[] | null = null;
    @state() accessor #disksRead = 0;
    @state() accessor #disksWritten = 0;
    @state() accessor #mounts: { target: string, size: number, avail: number, use: number }[] = [];
    @state() accessor #netInterfacesRx: number[] = [];
    @state() accessor #netInterfacesTx: number[] = [];
    @state() accessor #topServicesCPU: any[][] = [];
    @state() accessor #topServicesMemory: any[][] = [];
    @state() accessor #topServicesDiskIO: any[][] = [];
    @state() accessor #podNameMapping: Record<string, Record<string, string | null>> = {};

    #metrics_channel: any = null;
    #temperature_channel: any = null;
    #privileged_channel: any = null;
    #samples: any[] = [];
    #temperatureSamples: any[] = [];
    #privilegedSamples: any[] = [];
    #netInterfacesNames: string[] = [];
    #cgroupCPUNames: string[] = [];
    #cgroupMemoryNames: string[] = [];
    #cgroupDiskNames: string[] = [];
    #disksNames: string[] = [];
    #mountPoints: string[] = [];
    #cpuTemperature: number | null = null;
    #cpuTemperatureColors = { textColor: "", iconColor: "", icon: null as TemplateResult | null };

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.addEventListener("visibilitychange", this.#onVisibilityChange);
        this.#onVisibilityChange();
        this.#updateLoad();
        superuser.addEventListener("changed", () => { this.#podNameMapping = {}; });
        cockpit.user().then((user: any) => { this.#userid = user.id; });
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        cockpit.removeEventListener("visibilitychange", this.#onVisibilityChange);
        if (this.#metrics_channel) { this.#metrics_channel.close(); this.#metrics_channel = null; }
        if (this.#temperature_channel) { this.#temperature_channel.close(); this.#temperature_channel = null; }
        if (this.#privileged_channel) { this.#privileged_channel.close(); this.#privileged_channel = null; }
    }

    #onVisibilityChange = () => {
        if (cockpit.hidden) {
            if (this.#temperature_channel) {
                this.#temperature_channel.removeEventListener("message", this.#onTemperatureUpdate);
                this.#temperature_channel.close();
                this.#temperature_channel = null;
            }
            if (this.#privileged_channel) {
                this.#privileged_channel.removeEventListener("message", this.#onPrivilegedMetricsUpdate);
                this.#privileged_channel.close();
                this.#privileged_channel = null;
            }
            if (this.#metrics_channel) {
                this.#metrics_channel.removeEventListener("message", this.#onMetricsUpdate);
                this.#metrics_channel.close();
                this.#metrics_channel = null;
            }
            return;
        }

        if (!cockpit.hidden && !this.#temperature_channel) {
            this.#temperature_channel = cockpit.channel({ payload: "metrics1", source: "internal", interval: INTERVAL, metrics: CPU_TEMPERATURE_METRICS });
            this.#temperature_channel.addEventListener("close", (_ev: any, error: any) => console.warn("CPU temperature metric closed:", error));
            this.#temperature_channel.addEventListener("message", this.#onTemperatureUpdate);
        }
        if (!cockpit.hidden && !this.#privileged_channel) {
            this.#privileged_channel = cockpit.channel({ superuser: "try", payload: "metrics1", source: "internal", interval: INTERVAL, metrics: PRIVILEGED_METRICS });
            this.#privileged_channel.addEventListener("message", this.#onPrivilegedMetricsUpdate);
        }
        if (!cockpit.hidden && !this.#metrics_channel) {
            this.#metrics_channel = cockpit.channel({ payload: "metrics1", source: "internal", interval: INTERVAL, metrics: CURRENT_METRICS });
            this.#metrics_channel.addEventListener("message", this.#onMetricsUpdate);
        }
    };

    #updateLoad() {
        cockpit.file("/proc/loadavg").read()
            .then((content: string) => {
                this.#loadAvg = content.split(' ').slice(0, 3);
                window.setTimeout(() => this.#updateLoad(), 5000);
            })
            .catch((ex: any) => {
                console.warn("Failed to read /proc/loadavg:", ex.toString());
                this.#loadAvg = null;
            });
    }

    #onTemperatureUpdate = (_event: any, message: string) => {
        const data = JSON.parse(message);
        if (!Array.isArray(data)) return;
        data.forEach((s: any) => decompress_samples(s, this.#temperatureSamples));
        if (this.#temperatureSamples[0]?.length > 0) {
            this.#cpuTemperature = Math.round(Math.max(...this.#temperatureSamples[0]));
        } else {
            this.#temperature_channel?.close("No samples received");
            return;
        }
        if (this.#cpuTemperature! <= 80) {
            this.#cpuTemperatureColors = { textColor: "", iconColor: "", icon: null };
        } else if (this.#cpuTemperature! < 95) {
            this.#cpuTemperatureColors = { textColor: "text-color-warning", iconColor: "icon-color-warning", icon: html`<svg class="pf-v6-svg" fill="currentColor" height="1em" width="1em" viewBox="0 0 576 512"><path d="M248.747 204.705l6.588 112c.373 6.343 5.626 11.295 11.979 11.295h41.37a12 12 0 0 0 11.979-11.295l6.588-112c.405-6.893-5.075-12.705-11.979-12.705h-54.547c-6.903 0-12.383 5.812-11.978 12.705zM330 384c0 23.196-18.804 42-42 42s-42-18.804-42-42 18.804-42 42-42 42 18.804 42 42zm-.423-360.015c-7.401-12.802-25.753-12.802-33.154 0L2.598 428.568C-4.9 441.499 4.322 457.5 19.175 457.5h537.65c14.853 0 24.075-16.001 16.577-28.932L279.577 23.985z"/></svg>` };
        } else {
            this.#cpuTemperatureColors = { textColor: "text-color-critical", iconColor: "icon-color-critical", icon: html`<svg class="pf-v6-svg" fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M504 256c0 136.997-111.043 248-248 248S8 392.997 8 256C8 119.083 119.043 8 256 8s248 111.083 248 248zm-248 50c-25.405 0-46 20.595-46 46s20.595 46 46 46 46-20.595 46-46-20.595-46-46-46zm-43.673-165.346l7.418 136c.347 6.364 5.609 11.346 11.982 11.346h48.546c6.373 0 11.635-4.982 11.982-11.346l7.418-136c.375-6.874-5.098-12.654-11.982-12.654h-63.383c-6.884 0-12.356 5.78-11.981 12.654z"/></svg>` };
        }
        this.requestUpdate();
    };

    #onMetricsUpdate = (_event: any, message: string) => {
        const data = JSON.parse(message);
        if (!Array.isArray(data)) {
            this.#samples = [];
            this.#netInterfacesNames = data.metrics[7].instances.slice();
            this.#cgroupCPUNames = data.metrics[9].instances.slice();
            this.#cgroupMemoryNames = data.metrics[10].instances.slice();
            this.#disksNames = data.metrics[14].instances.slice();
            this.#mountPoints = data.metrics[16].instances.slice();
            return;
        }

        data.forEach((samples: any) => decompress_samples(samples, this.#samples));

        const cpu = typeof this.#samples[0] === 'number'
            ? Math.round((this.#samples[0] + this.#samples[1] + this.#samples[2]) / 10 / numCpu)
            : this.#cpuUsed;
        this.#cpuUsed = cpu;
        this.#memUsed = this.#samples[3];
        this.#swapUsed = this.#samples[4];

        if (typeof this.#samples[5] === 'number') this.#disksRead = this.#samples[5];
        if (typeof this.#samples[6] === 'number') this.#disksWritten = this.#samples[6];

        this.#netInterfacesRx = this.#samples[7];
        this.#netInterfacesTx = this.#samples[8];

        // Collect CPU cores
        const cpuCoresUsed: number[] = [];
        if (this.#samples[11]?.length == this.#samples[12]?.length && this.#samples[12]?.length == this.#samples[13]?.length) {
            for (let i = 0; i < this.#samples[11].length; i++) {
                cpuCoresUsed[i] = Math.round((this.#samples[11][i] + this.#samples[12][i] + this.#samples[13][i]) / 10);
            }
        }
        this.#cpuCoresUsed = cpuCoresUsed;

        const n_biggest = (names: string[], values: any[], n: number) => {
            const merged: any[][] = [];
            names.forEach((k, i) => {
                const v = values[i];
                if (k.endsWith('.service') && typeof v === 'number' && v != 0) {
                    const is_user = k.match(/^user.*user@\d+\.service.+/);
                    const label = k.replace(/.*\//, '').replace(/\.service$/, '');
                    merged.push([label, v, is_user, false, k]);
                }
                const matches = k.match(podmanCgroupRe);
                if (matches && v) {
                    let is_user = false;
                    let uid = 0;
                    const containerid = matches.groups!.containerid;
                    const umatches = k.match(useridCgroupRe);
                    if (umatches) { is_user = true; uid = parseInt(umatches.groups!.userid); }
                    if (uid === 0 || this.#userid == String(uid)) {
                        merged.push([containerid, v, is_user, true, uid]);
                    }
                }
            });
            merged.sort((a, b) => b[1] - a[1]);
            return merged.slice(0, n);
        };

        const topServicesCPU = n_biggest(this.#cgroupCPUNames, this.#samples[9], 5);
        this.#topServicesCPU = topServicesCPU.map(
            ([key, value, is_user, is_container, userid]) => this.#cgroupRow(key, is_user, is_container, userid, Number(value / 10 / numCpu).toFixed(1))
        );

        const topServicesMemory = n_biggest(this.#cgroupMemoryNames, this.#samples[10], 5);
        this.#topServicesMemory = topServicesMemory.map(
            ([key, value, is_user, is_container, userid]) => this.#cgroupRow(key, is_user, is_container, userid, cockpit.format_bytes(value))
        );

        const notMappedContainers = topServicesMemory.concat(topServicesCPU).filter(([key, _v, _u, is_container, userid]) => is_container && this.#getCachedPodName(userid, key) === undefined);
        if (notMappedContainers.length !== 0)
            this.#update_podman_name_mapping(notMappedContainers);

        const mountsTotal = this.#samples[16];
        const mountsUsed = this.#samples[17];
        if (mountsTotal) {
            this.#mounts = mountsTotal.map((mountTotal: number, i: number) => ({
                target: this.#mountPoints[i],
                size: mountTotal,
                avail: mountTotal - mountsUsed[i],
                use: Math.round(mountsUsed[i] / mountTotal * 100),
            }));
        }
    };

    #onPrivilegedMetricsUpdate = (_event: any, message: string) => {
        const data = JSON.parse(message);
        if (!Array.isArray(data)) {
            this.#cgroupDiskNames = data.metrics[0].instances.slice();
            return;
        }
        data.forEach((s: any) => decompress_samples(s, this.#privilegedSamples));

        const n_biggest = (n: number, names: string[], valuesA: number[], valuesB: number[]) => {
            const merged: any[][] = [];
            const userSlices: Record<string, number[]> = {};
            names.forEach((name, i) => {
                if (name.endsWith('.service')) {
                    const label = name.replace(/.*\//, '').replace(/\.service$/, '');
                    const isUser = name.match(useridCgroupRe);
                    merged.push([label, valuesA[i], valuesB[i], isUser, false, name]);
                    return;
                }
                const matches = name.match(/libpod-(?<containerid>[a-z|0-9]{64})\.scope/);
                if (matches && valuesA[i] !== undefined && valuesB[i] !== undefined) {
                    const containerid = matches.groups!.containerid;
                    const umatches = name.match(useridCgroupRe);
                    const isUser = !!umatches;
                    const uid = parseInt(umatches?.groups?.userid ?? "0") || 0;
                    if (uid === 0 || this.#userid == String(uid)) {
                        merged.push([containerid, valuesA[i], valuesB[i], isUser, true, uid]);
                        return;
                    }
                }
                const umatches = name.match(useridCgroupRe);
                if (umatches) {
                    if (!userSlices[umatches.groups!.userid])
                        userSlices[umatches.groups!.userid] = [valuesA[i], valuesB[i]];
                    else {
                        userSlices[umatches.groups!.userid][0] += valuesA[i];
                        userSlices[umatches.groups!.userid][1] += valuesB[i];
                    }
                }
            });
            Object.keys(userSlices).forEach(key => {
                merged.push(["user@" + key, userSlices[key][0], userSlices[key][1], false, false]);
            });
            merged.sort((a, b) => (b[1] + b[2]) - (a[1] + a[2]));
            return merged.slice(0, n);
        };

        const topServicesDiskIO = n_biggest(5, this.#cgroupDiskNames, this.#privilegedSamples[0], this.#privilegedSamples[1]);
        this.#topServicesDiskIO = topServicesDiskIO.filter(([_, read, write]) => read !== 0 || write !== 0).map(([name, read, write, isUser, isContainer, uid]) => {
            return this.#cgroupRow(name, isUser, isContainer, uid, read > 1 ? cockpit.format_bytes_per_sec(read) : "0", write > 1 ? cockpit.format_bytes_per_sec(write) : "0");
        });
    };

    #getCachedPodName = (uid: any, containerid: string) => this.#podNameMapping[uid]?.[containerid];

    #cgroupRow(name: string, is_user: any, is_container: boolean, uid: any, ...values: any[]) {
        const podman_installed = (cockpit as any).manifests?.podman;
        const cgroupClickHandler = (name: string, isUser: any, isContainer: boolean, uid: any) => {
            if (isContainer) {
                const containerName = this.#getCachedPodName(uid, name);
                if (containerName) cockpit.jump("/podman#/?name=" + containerName);
                else cockpit.jump("/podman");
            } else {
                cockpit.jump("/system/services#/" + name + ".service" + (isUser ? "?owner=user" : ""));
            }
        };

        const disabled = is_container && !podman_installed;
        const label = is_container ? _("pod") + " " + (this.#getCachedPodName(uid, name) || name.substring(0, 12)) : name;
        let name_text = html`
            <pf-v6-button variant="link" class="pf-m-inline pf-m-block"
                          ?disabled=${disabled}
                          @click=${() => cgroupClickHandler(name, is_user, is_container, uid)}>
                <span class="pf-v6-c-table__text pf-m-truncate">${label}</span>
            </pf-v6-button>`;

        if (disabled) {
            name_text = html`
                <pf-v6-popover body=${_("cockpit-podman is not installed")}>
                    <div>${name_text}</div>
                </pf-v6-popover>`;
        }

        return [name_text, ...values.map(v => html`<span class="pf-v6-c-table__text pf-m-nowrap">${v}</span>`)];
    }

    #update_podman_name_mapping(cgroups: any[][]) {
        const podNameMapping: Record<string, Record<string, string | null>> = {};
        const promises = cgroups.map(([containerid, _v, _u, _c, userid]) => {
            if (!(userid in podNameMapping)) podNameMapping[userid] = {};
            podNameMapping[userid][containerid] = null;
            if ((userid === 0 && !superuser.allowed) && userid !== this.#userid) return null;
            return cockpit.spawn(["podman", "ps", "--format", "json"], { superuser: userid === 0 ? "required" : null })
                .then((result: string) => [result, userid]);
        }).filter((p: any) => p !== null);

        Promise.all(promises).then((results: any[]) => {
            for (const [output, uid] of results) {
                try {
                    const containers = JSON.parse(output);
                    for (const container of containers) {
                        podNameMapping[uid][container.Id] = container.Names[0];
                    }
                } catch (err: any) {
                    console.error("podman ps outputs invalid JSON", err.toString());
                }
            }
        })
            .catch(err => console.error("could not obtain podman names:", err))
            .finally(() => { this.#podNameMapping = { ...this.#podNameMapping, ...podNameMapping }; });
    }

    #renderProgressBar(value: number, max: number, opts?: { id?: string, title?: string, label?: string, variant?: string, className?: string }) {
        const pct = max ? Math.round(value / max * 100) : 0;
        const variantClass = opts?.variant === 'danger' ? ' pf-m-danger' : opts?.variant === 'warning' ? ' pf-m-warning' : '';
        return html`
            <div class="pf-v6-c-progress pf-m-sm${variantClass} ${opts?.className ?? ''}"
                 id=${opts?.id ?? nothing}>
                <div class="pf-v6-c-progress__description">${opts?.title ?? ''}</div>
                <div class="pf-v6-c-progress__status">
                    <span class="pf-v6-c-progress__measure">${opts?.label ?? `${pct}%`}</span>
                </div>
                <div class="pf-v6-c-progress__bar" role="progressbar"
                     aria-valuemin="0" aria-valuemax=${max} aria-valuenow=${value}
                     aria-label=${opts?.title ?? nothing}>
                    <div class="pf-v6-c-progress__indicator" style="width: ${pct}%"></div>
                </div>
            </div>`;
    }

    override render() {
        const memUsedFraction = memTotal ? this.#memUsed / memTotal : 0;
        const memAvail = memTotal ? (memTotal - this.#memUsed) : 0;
        const num_cpu_str = cockpit.format(cockpit.ngettext("$0 CPU", "$0 CPUs", numCpu), numCpu);

        const netIO = this.#netInterfacesNames.map((iface, i) => [
            html`<pf-v6-button variant="link" class="pf-m-inline" @click=${() => cockpit.jump(`/network#/${iface}`)}>${iface}</pf-v6-button>`,
            this.#netInterfacesRx[i] >= 1 ? cockpit.format_bytes_per_sec(this.#netInterfacesRx[i]) : "0",
            this.#netInterfacesTx[i] >= 1 ? cockpit.format_bytes_per_sec(this.#netInterfacesTx[i]) : "0",
        ]);

        let swapProgress = nothing as TemplateResult | typeof nothing;
        if (swapTotal) {
            const swapUsedFraction = (this.#swapUsed ?? 0) / swapTotal;
            const swapAvail = swapTotal - (this.#swapUsed ?? 0);
            const variant = swapUsedFraction > 0.9 ? 'danger' : swapUsedFraction >= 0.8 ? 'warning' : undefined;
            swapProgress = html`
                <pf-v6-popover body=${cockpit.format(_("$0 total"), cockpit.format_bytes(swapTotal))}>
                    ${this.#renderProgressBar(this.#swapUsed ?? 0, swapTotal, {
                        id: "current-swap-usage", title: _("Swap"),
                        label: cockpit.format(_("$0 available"), cockpit.format_bytes(swapAvail)),
                        variant,
                    })}
                </pf-v6-popover>`;
        }

        let cpu_label: TemplateResult | string = this.#cpuUsed + '%';
        let topCore = nothing as TemplateResult | typeof nothing;
        let allCpus = nothing as TemplateResult | typeof nothing;
        if (this.#cpuCoresUsed.length > 1) {
            const top_cores = this.#cpuCoresUsed.map((v, i) => [i, v] as [number, number]).sort((a, b) => b[1] - a[1]).slice(0, 16);
            const coresContent = html`
                <dl class="pf-v6-l-grid cpu-all">
                    ${top_cores.map(c => html`
                        <dt>${cockpit.format(_("Core $0"), c[0])}</dt>
                        <dd>${c[1]}%</dd>
                    `)}
                </dl>`;

            cpu_label = html`
                <div class="pf-v6-l-flex" style="justify-content: flex-end; --pf-v6-l-flex--spacer: 0">
                    <span>&nbsp;${cockpit.format(_("average: $0%"), this.#cpuUsed)}</span>
                    <span>&nbsp;${cockpit.format(_("max: $0%"), top_cores[0][1])}</span>
                </div>`;

            const topVariant = top_cores[0][1] > 90 ? 'danger' : top_cores[0][1] >= 80 ? 'warning' : undefined;
            topCore = this.#renderProgressBar(top_cores[0][1], 100, {
                id: "current-top-cpu-usage", className: "current-top-cpu-usage", variant: topVariant,
            });

            allCpus = html`
                <pf-v6-popover .bodyContent=${coresContent} aria-label=${_("View all CPUs")}>
                    <pf-v6-button variant="link" class="pf-v6-u-font-size-sm">${_("View all CPUs")}</pf-v6-button>
                </pf-v6-popover>`;
        }

        const cpuVariant = this.#cpuUsed > 90 ? 'danger' : this.#cpuUsed >= 80 ? 'warning' : undefined;
        const memVariant = memUsedFraction > 0.9 ? 'danger' : memUsedFraction >= 0.8 ? 'warning' : undefined;

        const disksUsage = (this.#disksNames.length > 0 && this.#samples[14] && this.#samples[15])
            ? this.#disksNames.map((name, i) => [
                name,
                this.#samples[14][i] >= 1 ? cockpit.format_bytes_per_sec(this.#samples[14][i]) : "0",
                this.#samples[15][i] >= 1 ? cockpit.format_bytes_per_sec(this.#samples[15][i]) : "0",
            ])
            : [];

        let allDisks = nothing as TemplateResult | typeof nothing;
        if (disksUsage.length > 1) {
            const diskColumns = [_("Device"), _("Read"), _("Write")];
            const disksTableContent = html`
                <pf-v6-table compact aria-label=${_("Disks usage")}>
                    <pf-v6-thead><pf-v6-tr>${diskColumns.map(col => html`<pf-v6-th>${col}</pf-v6-th>`)}</pf-v6-tr></pf-v6-thead>
                    <tbody class="pf-v6-m-tabular-nums disks-nowrap">
                        ${make_table_rows(disksUsage, diskColumns, row => ({ 'device-name': row[0] }))}
                    </pf-v6-tbody>
                </pf-v6-table>`;
            allDisks = html`
                <pf-v6-popover .bodyContent=${disksTableContent} aria-label=${_("View all disks")}>
                    <pf-v6-button variant="link" class="pf-v6-u-font-size-sm">${_("View per-disk throughput")}</pf-v6-button>
                </pf-v6-popover>`;
        }

        const renderTable = (ariaLabel: string, columns: string[], rows: any[][], widths?: number[]) => {
            if (rows.length === 0) return nothing;
            return html`
                <pf-v6-table compact aria-label=${ariaLabel}>
                    <pf-v6-thead><pf-v6-tr>${columns.map((col, i) => html`<pf-v6-th ${widths?.[i] ? `style="width: ${widths[i]}%"` : ''}>${col}</pf-v6-th>`)}</pf-v6-tr></pf-v6-thead>
                    <pf-v6-tbody>${make_table_rows(rows, columns)}</pf-v6-tbody>
                </pf-v6-table>`;
        };

        return html`
            <div class="pf-v6-l-gallery pf-m-gutter current-metrics">
                <div class="pf-v6-c-card" id="current-metrics-card-cpu">
                    <div class="pf-v6-c-card__header align-baseline">
                        <div class="pf-v6-c-card__title">${_("CPU")}</div>
                        ${this.#cpuTemperature !== null ? html`
                            <span class="temperature">
                                <span class=${this.#cpuTemperatureColors.iconColor}>${this.#cpuTemperatureColors.icon}</span>
                                &nbsp;
                                <span class=${this.#cpuTemperatureColors.textColor}>${cockpit.format("$0 \u00B0C", this.#cpuTemperature)}</span>
                            </span>` : nothing}
                    </div>
                    <div class="pf-v6-c-card__body">
                        <div class="progress-stack-no-space">
                            ${this.#renderProgressBar(this.#cpuUsed, 100, {
                                id: "current-cpu-usage", title: num_cpu_str,
                                label: typeof cpu_label === 'string' ? cpu_label : undefined,
                                variant: cpuVariant, className: "current-cpu-usage",
                            })}
                            ${typeof cpu_label !== 'string' ? html`<div class="pf-v6-c-progress__status">${cpu_label}</div>` : nothing}
                            ${topCore}
                            ${allCpus}
                        </div>
                        ${this.#loadAvg ? html`
                            <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                                <div class="pf-v6-c-description-list__group">
                                    <dt class="pf-v6-c-description-list__term">${_("Load")}</dt>
                                    <dd class="pf-v6-c-description-list__description" id="load-avg">
                                        <div class="pf-v6-l-flex" style="--pf-v6-l-flex--spacer: var(--pf-v6-global--spacer--xs)">
                                            <span>${_("1 min")}:&nbsp;${this.#loadAvg[0]},</span>
                                            <span>${_("5 min")}:&nbsp;${this.#loadAvg[1]},</span>
                                            <span>${_("15 min")}:&nbsp;${this.#loadAvg[2]}</span>
                                        </div>
                                    </dd>
                                </div>
                            </dl>` : nothing}
                        ${renderTable(_("Top 5 CPU services"), [_("Service"), "%"], this.#topServicesCPU, [80])}
                    </div>
                </div>

                <div class="pf-v6-c-card">
                    <div class="pf-v6-c-card__title">${_("Memory")}</div>
                    <div class="pf-v6-c-card__body">
                        <div class="progress-stack">
                            <pf-v6-popover body=${cockpit.format(_("$0 total"), cockpit.format_bytes(memTotal))}>
                                ${this.#renderProgressBar(memTotal ? this.#memUsed : 0, memTotal, {
                                    id: "current-memory-usage", title: _("RAM"),
                                    label: memAvail ? cockpit.format(_("$0 available"), cockpit.format_bytes(memAvail)) : "",
                                    variant: memVariant,
                                })}
                            </pf-v6-popover>
                            ${swapProgress}
                        </div>
                        ${renderTable(_("Top 5 memory services"), [_("Service"), _("Used")], this.#topServicesMemory, [80])}
                    </div>
                </div>

                <div class="pf-v6-c-card" id="current-metrics-card-disks">
                    <div class="pf-v6-c-card__title">${_("Disks")}</div>
                    <div class="pf-v6-c-card__body">
                        <dl class="pf-v6-c-description-list pf-m-horizontal pf-m-2-col">
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${_("Read")}</dt>
                                <dd class="pf-v6-c-description-list__description" id="current-disks-read">${this.#disksRead >= 1 ? cockpit.format_bytes_per_sec(this.#disksRead) : "0"}</dd>
                            </div>
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${_("Write")}</dt>
                                <dd class="pf-v6-c-description-list__description" id="current-disks-write">${this.#disksWritten >= 1 ? cockpit.format_bytes_per_sec(this.#disksWritten) : "0"}</dd>
                            </div>
                        </dl>
                        <div class="all-disks-no-gap">${allDisks}</div>
                        <div id="current-disks-usage" class="progress-stack">
                            ${this.#mounts.map(info => {
                                const variant = info.use > 90 ? 'danger' : info.use >= 80 ? 'warning' : undefined;
                                const progressBar = this.#renderProgressBar(info.use, 100, {
                                    title: info.target,
                                    label: cockpit.format(_("$0 free"), cockpit.format_bytes(info.avail)),
                                    variant,
                                });
                                const wrapped = (cockpit as any).manifests?.storage
                                    ? html`<pf-v6-button variant="link" class="pf-m-inline" @click=${() => cockpit.jump("/storage")}>${progressBar}</pf-v6-button>`
                                    : progressBar;
                                return html`
                                    <pf-v6-popover body=${cockpit.format(_("$0 total"), cockpit.format_bytes(info.size))}>
                                        ${wrapped}
                                    </pf-v6-popover>`;
                            })}
                        </div>
                        ${this.#topServicesDiskIO.length > 0 ? html`
                            <pf-v6-table compact aria-label=${_("Top 5 disk usage services")}>
                                <pf-v6-thead><pf-v6-tr><pf-v6-th style="width: 50%">${_("Service")}</pf-v6-th><pf-v6-th>${_("Read")}</pf-v6-th><pf-v6-th>${_("Write")}</pf-v6-th></pf-v6-tr></pf-v6-thead>
                                <tbody class="pf-v6-m-tabular-nums">
                                    ${make_table_rows(this.#topServicesDiskIO, [_("Service"), _("Read"), _("Write")])}
                                </pf-v6-tbody>
                            </pf-v6-table>` : nothing}
                    </div>
                </div>

                <div class="pf-v6-c-card current-metrics-network">
                    <div class="pf-v6-c-card__title">${_("Network")}</div>
                    <div class="pf-v6-c-card__body">
                        <pf-v6-table compact aria-label=${_("Network usage")}>
                            <pf-v6-thead><pf-v6-tr>${[_("Interface"), _("In"), _("Out")].map(col => html`<pf-v6-th>${col}</pf-v6-th>`)}</pf-v6-tr></pf-v6-thead>
                            <tbody class="network-nowrap-shrink">
                                ${make_table_rows(netIO, [_("Interface"), _("In"), _("Out")], row => ({ 'data-interface': row[0]?.key ?? '' }))}
                            </pf-v6-tbody>
                        </pf-v6-table>
                    </div>
                </div>
            </div>`;
    }
}

/* ===== MetricsHistory (simplified) ===== */
/* The history, minute, hour, SVG graph, PCP config, and application shell are all
   in this single file to preserve the tight coupling of the original. */

function renderSvgGraph(data: any[], resource: string, have_sat: boolean) {
    const dataPoints = (key: string) =>
        "0 0, " +
        data.map((samples, index) => (samples && typeof samples[key] === 'number') ? parseInt(String(samples[key] * 100)).toString() + "% " + (((index / SVG_YMAX) * 100).toString() + "%") : "").join(", ") +
        ", 0 " + ((data.length - 1) / SVG_YMAX) * 100 + "%";

    return html`
        <div class="polygon polygon-use"
             style="--points: ${dataPoints("use_" + resource)}"></div>
        ${have_sat ? html`<div class="polygon polygon-sat"
             style="--points: ${dataPoints("sat_" + resource)}"></div>` : nothing}`;
}

@customElement('metrics-page')
export class MetricsPage extends LitElement {
    @state() accessor #firewalldRequest: any = null;

    override createRenderRoot() {
        return this;
    }

    override render() {
        return html`
            <div class="pf-v6-c-page pf-m-no-sidebar">
                <section class="pf-v6-c-page__main-breadcrumb" id="metrics-header-section"
                         style="position: sticky; top: 0; z-index: 1">
                    <div class="pf-v6-l-flex">
                        <div class="pf-v6-l-flex__item">
                            <nav class="pf-v6-c-breadcrumb" aria-label="breadcrumb">
                                <ol class="pf-v6-c-breadcrumb__list">
                                    <li class="pf-v6-c-breadcrumb__item">
                                        <a class="pf-v6-c-breadcrumb__link" @click=${() => cockpit.jump("/system")}>${_("Overview")}</a>
                                    </li>
                                    <li class="pf-v6-c-breadcrumb__item">
                                        <span class="pf-v6-c-breadcrumb__item-divider">/</span>
                                        <span class="pf-v6-c-breadcrumb__link pf-m-current">${_("Metrics and history")}</span>
                                    </li>
                                </ol>
                            </nav>
                        </div>
                        <div class="pf-v6-l-flex__item" style="margin-left: auto">
                            <metrics-pcp-config buttonVariant="secondary"
                                .firewalldRequest=${(req: any) => { this.#firewalldRequest = req; }}>
                            </metrics-pcp-config>
                        </div>
                    </div>
                </section>
                ${this.#firewalldRequest ? html`
                    <cockpit-firewalld-request .service=${this.#firewalldRequest.service}
                                               .title=${this.#firewalldRequest.title}
                                               pageSection>
                    </cockpit-firewalld-request>` : nothing}
                <section class="pf-v6-c-page__main-section">
                    <metrics-current></metrics-current>
                </section>
                <metrics-history .firewalldRequest=${(req: any) => { this.#firewalldRequest = req; }}>
                </metrics-history>
            </div>`;
    }
}

/* ===== PCPConfig button ===== */
@customElement('metrics-pcp-config')
export class PCPConfig extends LitElement {
    @property() accessor buttonVariant = 'secondary';
    @property({ attribute: false }) accessor firewalldRequest: ((req: any) => void) | undefined;

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    @state() accessor #packageInstallStatus: string | null = null;
    @state() accessor #pmlogger: any = null;
    @state() accessor #pmproxy: any = null;
    @state() accessor #redis: any = null;
    @state() accessor #redis_server: any = null;
    @state() accessor #valkey: any = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#pmlogger = service.proxy("pmlogger.service");
        this.#pmproxy = service.proxy("pmproxy.service");
        this.#redis = service.proxy("redis.service");
        this.#redis_server = service.proxy("redis-server.service");
        this.#valkey = service.proxy("valkey.service");

        const update = () => this.requestUpdate();
        superuser.addEventListener("changed", update);
        this.#pmlogger.addEventListener("changed", update);
        this.#pmproxy.addEventListener("changed", update);
        this.#redis.addEventListener("changed", update);
        this.#redis_server.addEventListener("changed", update);
        this.#valkey.addEventListener("changed", update);
    }

    #showDialog() {
        this.#packageInstallStatus = null;
        const dialogEl = document.createElement('metrics-pcp-config-dialog') as PCPConfigDialog;
        dialogEl.firewalldRequest = this.firewalldRequest;
        dialogEl.s_pmlogger = this.#pmlogger;
        dialogEl.s_pmproxy = this.#pmproxy;
        dialogEl.s_redis = this.#redis;
        dialogEl.s_redis_server = this.#redis_server;
        dialogEl.s_valkey = this.#valkey;
        dialogEl.packageInstallCallback = () => { this.#packageInstallStatus = "done"; };
        this.#dialogs.show(html`${dialogEl}`);
    }

    override render() {
        if (!superuser.allowed) return nothing;
        const disabled = !this.#pmlogger || invalidService(this.#pmlogger) || invalidService(this.#pmproxy) ||
                          invalidService(this.#redis) || invalidService(this.#redis_server) || invalidService(this.#valkey);

        return html`
            <pf-v6-button variant=${this.buttonVariant}
                          ?disabled=${disabled}
                          @click=${() => this.#showDialog()}
                          data-test-install-finished=${this.#packageInstallStatus ?? nothing}>
                <svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M487.4 315.7l-42.6-24.6c4.3-23.2 4.3-47 0-70.2l42.6-24.6c4.9-2.8 7.1-8.6 5.5-14-11.1-35.6-30-67.8-54.7-94.6-3.8-4.1-10-5.1-14.8-2.3L380.8 110c-17.9-15.4-38.5-27.3-60.8-35.1V25.8c0-5.6-3.9-10.5-9.4-11.7-36.7-8.2-74.3-7.8-109.2 0-5.5 1.2-9.4 6.1-9.4 11.7V75c-22.2 7.9-42.8 19.8-60.8 35.1L88.7 85.5c-4.9-2.8-11-1.9-14.8 2.3-24.7 26.7-43.6 58.9-54.7 94.6-1.7 5.4.6 11.2 5.5 14L67.3 221c-4.3 23.2-4.3 47 0 70.2l-42.6 24.6c-4.9 2.8-7.1 8.6-5.5 14 11.1 35.6 30 67.8 54.7 94.6 3.8 4.1 10 5.1 14.8 2.3l42.6-24.6c17.9 15.4 38.5 27.3 60.8 35.1v49.2c0 5.6 3.9 10.5 9.4 11.7 36.7 8.2 74.3 7.8 109.2 0 5.5-1.2 9.4-6.1 9.4-11.7v-49.2c22.2-7.9 42.8-19.8 60.8-35.1l42.6 24.6c4.9 2.8 11 1.9 14.8-2.3 24.7-26.7 43.6-58.9 54.7-94.6 1.5-5.5-.7-11.3-5.6-14.1zM256 336c-44.1 0-80-35.9-80-80s35.9-80 80-80 80 35.9 80 80-35.9 80-80 80z"/></svg>
                ${_("Metrics settings")}
            </pf-v6-button>`;
    }
}

/* ===== PCPConfigDialog ===== */
@customElement('metrics-pcp-config-dialog')
export class PCPConfigDialog extends LitElement {
    @property({ attribute: false }) accessor firewalldRequest: ((req: any) => void) | undefined;
    @property({ attribute: false }) accessor s_pmlogger: any;
    @property({ attribute: false }) accessor s_pmproxy: any;
    @property({ attribute: false }) accessor s_redis: any;
    @property({ attribute: false }) accessor s_redis_server: any;
    @property({ attribute: false }) accessor s_valkey: any;
    @property({ attribute: false }) accessor packageInstallCallback: (() => void) | undefined;

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    @state() accessor #dialogError: string | null = null;
    @state() accessor #dialogLoggerValue = false;
    @state() accessor #dialogProxyValue = false;
    @state() accessor #pending = false;
    @state() accessor #packageManager: any = null;

    #dialogInitialProxyValue = false;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#dialogLoggerValue = runningService(this.s_pmlogger);
        this.#dialogInitialProxyValue = runningService(this.s_pmproxy) && (
            runningService(this.s_redis) || runningService(this.s_redis_server) || runningService(this.s_valkey));
        this.#dialogProxyValue = this.#dialogInitialProxyValue;
        getPackageManager().then((pm: any) => { this.#packageManager = pm; });
    }

    async #handleInstall() {
        const missing: string[] = [];
        if (this.#dialogLoggerValue && !this.s_pmlogger.exists) {
            missing.push(...await get_pcp_packages());
        }
        const redisExists = () => this.s_redis.exists || this.s_redis_server.exists || this.s_valkey.exists;
        if (this.#dialogProxyValue && !redisExists()) {
            const os_release = await read_os_release();
            missing.push(get_manifest_config_matchlist("metrics", "redis_package", "redis",
                [os_release.PLATFORM_ID, os_release.ID]));
        }
        if (missing.length > 0) {
            this.#dialogs.close();
            await install_dialog(missing);
            await wait_cond(() => (this.s_pmlogger.exists &&
                (!this.#dialogProxyValue || (this.s_pmproxy.exists && redisExists()))),
                [this.s_pmlogger, this.s_pmproxy, this.s_redis, this.s_redis_server, this.s_valkey]);
        }
    }

    #handleSave() {
        this.#handleInstall()
            .then(() => {
                this.#pending = true;

                let real_redis: any;
                let redis_name: string;
                if (this.s_valkey.exists && this.s_valkey.unit?.UnitFileState !== 'masked') {
                    real_redis = this.s_valkey; redis_name = "valkey.service";
                } else if (this.s_redis_server.exists && this.s_redis_server.unit?.UnitFileState !== 'masked') {
                    real_redis = this.s_redis_server; redis_name = "redis-server.service";
                } else {
                    real_redis = this.s_redis; redis_name = "redis.service";
                }

                const redis_enable_cmd = `mkdir -p /etc/systemd/system/pmproxy.service.wants; ln -sf ../${redis_name} /etc/systemd/system/pmproxy.service.wants/${redis_name}`;
                const redis_disable_cmd = `rm -f /etc/systemd/system/pmproxy.service.wants/${redis_name}; rmdir -p /etc/systemd/system/pmproxy.service.wants 2>/dev/null || true`;
                let action: Promise<any>;

                if (this.#dialogLoggerValue)
                    action = this.s_pmlogger.start().then(() => this.s_pmlogger.enable());
                else
                    action = this.s_pmlogger.stop().finally(() => this.s_pmlogger.disable());

                if (this.#dialogProxyValue !== null && this.#dialogInitialProxyValue !== this.#dialogProxyValue) {
                    if (this.#dialogProxyValue === true) {
                        action = action
                            .then(() => real_redis.start())
                            .then(() => this.s_pmproxy.restart())
                            .then(() => cockpit.script(redis_enable_cmd, { superuser: "require", err: "message" }))
                            .then(() => this.s_pmproxy.enable());
                    } else {
                        action = action
                            .then(() => this.s_pmproxy.stop())
                            .then(() => cockpit.script(redis_disable_cmd, { superuser: "require", err: "message" }))
                            .then(() => this.s_pmproxy.disable());
                    }
                }

                action
                    .then(() => {
                        this.#dialogs.close();
                        if (this.#dialogProxyValue && !this.#dialogInitialProxyValue && this.firewalldRequest)
                            this.firewalldRequest({ service: "pmproxy", title: _("Open the pmproxy service in the firewall to share metrics.") });
                        else
                            this.firewalldRequest?.(null);
                        this.packageInstallCallback?.();
                    })
                    .catch((err: any) => { this.packageInstallCallback?.(); this.#pending = false; this.#dialogError = err.toString(); });
            })
            .catch(() => null); // ignore cancel in install dialog
    }

    override render() {
        return html`
            <pf-v6-modal position="top" variant="small" id="pcp-settings-modal" open
                @close=${() => this.#dialogs.close()}>
                <span slot="header">${_("Metrics settings")}</span>
                <div slot="description" class="pcp-settings-modal-text">
                    ${_("Performance Co-Pilot collects and analyzes performance metrics from your system.")}
                    <a href="https://cockpit-project.org/guide/latest/feature-pcp.html"
                       target="_blank" rel="noopener noreferrer" class="pf-v6-c-button pf-m-link pf-m-inline">
                        ${_("Read more...")}
                        <svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M432,320H400a16,16,0,0,0-16,16V448H64V128H208a16,16,0,0,0,16-16V80a16,16,0,0,0-16-16H48A48,48,0,0,0,0,112V464a48,48,0,0,0,48,48H400a48,48,0,0,0,48-48V336A16,16,0,0,0,432,320ZM488,0H360c-21.37,0-32.05,25.91-17,41l35.73,35.73L135.31,320.05a24,24,0,0,0,0,34L157.94,376a24,24,0,0,0,34,0L435.28,132.72,471,168.45c15.06,15.06,41,4.4,41-16.95V24A24,24,0,0,0,488,0Z"/></svg>
                    </a>
                </div>
                <div class="pf-v6-l-stack" style="--pf-v6-l-stack--m-gutter--Gap: var(--pf-v6-global--spacer--md)">
                    ${this.#dialogError ? html`<cockpit-modal-error .dialogError=${_("Failed to configure PCP")} .dialogErrorDetail=${this.#dialogError}></cockpit-modal-error>` : nothing}
                    <div class="pf-v6-l-stack__item">
                        <div class="pf-v6-c-switch">
                            <input class="pf-v6-c-switch__input" type="checkbox" id="switch-pmlogger"
                                   .checked=${this.#dialogLoggerValue}
                                   ?disabled=${!this.s_pmlogger?.exists && !this.#packageManager}
                                   @change=${(e: any) => {
                                       this.#dialogLoggerValue = e.target.checked;
                                       if (!e.target.checked) this.#dialogProxyValue = false;
                                   }}>
                            <label class="pf-v6-c-switch__label" for="switch-pmlogger">
                                <div class="pf-v6-l-flex">
                                    <span>${_("Collect metrics")}</span>
                                    <small>(pmlogger.service)</small>
                                </div>
                            </label>
                        </div>
                        <div class="pf-v6-c-switch">
                            <input class="pf-v6-c-switch__input" type="checkbox" id="switch-pmproxy"
                                   .checked=${this.#dialogProxyValue}
                                   ?disabled=${!this.#dialogLoggerValue}
                                   @change=${(e: any) => { this.#dialogProxyValue = e.target.checked; }}>
                            <label class="pf-v6-c-switch__label" for="switch-pmproxy">
                                <div class="pf-v6-l-flex">
                                    <span>${_("Export to network")}</span>
                                    <small>(pmproxy.service)</small>
                                </div>
                            </label>
                        </div>
                    </div>
                </div>
                <pf-v6-button slot="footer" variant="primary" @click=${() => this.#handleSave()} ?disabled=${this.#pending}>
                    ${this.#pending ? html`<pf-v6-spinner size="md" class="pf-m-inline"></pf-v6-spinner>` : nothing}
                    ${_("Save")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" @click=${() => this.#dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* ===== MetricsHistory ===== */
@customElement('metrics-history')
export class MetricsHistory extends LitElement {
    @property({ attribute: false }) accessor firewalldRequest: ((req: any) => void) | undefined;

    @state() accessor #hours: number[] = [];
    @state() accessor #loading = true;
    @state() accessor #metricsAvailable = true;
    @state() accessor #pmLoggerState: string | null = null;
    @state() accessor #error: string | null = null;
    @state() accessor #selectedDate: number | null = null;
    @state() accessor #packageManager: any = null;
    @state() accessor #isBeibootBridge = false;
    @state() accessor #isPythonPCPInstalled: boolean | null = null;
    @state() accessor #selectedVisibility: Record<string, boolean> = { cpu: true, memory: true, disks: true, network: true };
    @state() accessor #boots: { started: Date, ended: Date, current_boot?: boolean }[] = [];

    #data: Record<number, any[]> = {};
    #most_recent = 0;
    #oldest_timestamp = 0;
    #today_midnight: number | null = null;
    #history_refresh_timer: number | null = null;
    #pmlogger_service: any;
    #columns = [["cpu", _("CPU")], ["memory", _("Memory")], ["disks", _("Disk I/O")], ["network", _("Network")]];

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();

        this.#pmlogger_service = service.proxy("pmlogger.service");
        this.#pmlogger_service.addEventListener("changed", () => {
            if (!invalidService(this.#pmlogger_service) && this.#pmlogger_service.state !== this.#pmLoggerState) {
                if (!this.#metricsAvailable && runningService(this.#pmlogger_service))
                    this.#initialLoadData();
                this.#pmLoggerState = this.#pmlogger_service.state;
            }
        });

        machine_info_promise.then(() => this.#initialLoadData());

        cockpit.addEventListener("visibilitychange", () => {
            if (!cockpit.hidden && this.#history_refresh_timer)
                this.#load_data(this.#most_recent);
        });

        this.#initAsync();
    }

    async #initAsync() {
        let packageManager: any = false;
        try { await getPackageManager(); packageManager = true; } catch { packageManager = false; }

        let cmdline = "";
        try { cmdline = await cockpit.file("/proc/self/cmdline").read(); } catch {}
        this.#isBeibootBridge = cmdline?.includes("ic# cockpit-bridge") ?? false;
        this.#packageManager = packageManager;

        try {
            const output = await cockpit.spawn(["journalctl", "--list-boots", "--since", "-15d", "--output", "json"], { superuser: "try" });
            const list_boots = JSON.parse(output);
            this.#boots = list_boots.map((boot: any) => ({
                started: new Date(boot?.first_entry / 1000),
                ended: new Date(boot?.last_entry / 1000),
                current_boot: boot?.index === 0,
            }));
        } catch (exc) {
            console.warn("journalctl --list-boots failed", exc);
        }
    }

    #initialLoadData() {
        cockpit.spawn(["date", "+%s"])
            .then((out: string) => {
                const now = parseInt(out.trim()) * 1000;
                const current_hour = Math.floor(now / MSEC_PER_H) * MSEC_PER_H;
                this.#most_recent = current_hour;
                this.#today_midnight = new Date(current_hour).setHours(0, 0, 0, 0);

                const selectedDate = parseInt(cockpit.location.options.date) || this.#today_midnight;

                if (selectedDate !== this.#today_midnight)
                    this.#load_data(selectedDate, 24 * SAMPLES_PER_H, true);
                else
                    this.#load_data(current_hour - LOAD_HOURS * MSEC_PER_H, undefined, true);

                this.#metricsAvailable = true;
                this.#selectedDate = selectedDate;
            })
            .catch((ex: any) => { this.#error = ex.toString(); });
    }

    #handleMoreData() {
        this.#load_data(this.#oldest_timestamp - (LOAD_HOURS * MSEC_PER_H), LOAD_HOURS * SAMPLES_PER_H, true);
    }

    #handleSelect(sel: number) {
        if (this.#history_refresh_timer !== null) {
            window.clearTimeout(this.#history_refresh_timer);
            this.#history_refresh_timer = null;
        }
        this.#oldest_timestamp = 0;
        cockpit.location.go([], Object.assign(cockpit.location.options, { date: sel }));
        this.#selectedDate = sel;
        this.#hours = [];
        this.#load_data(sel, sel === this.#today_midnight ? undefined : 24 * SAMPLES_PER_H, true);
    }

    async #handleInstall() {
        try {
            await install_dialog(await get_pcp_packages());
            this.#initialLoadData();
        } catch { /* ignore cancel */ }
    }

    #load_data(load_timestamp: number, limit?: number, show_spinner?: boolean) {
        if (show_spinner) this.#loading = true;

        this.#oldest_timestamp = this.#oldest_timestamp > load_timestamp || this.#oldest_timestamp === 0 ? load_timestamp : this.#oldest_timestamp;
        let current_hour: number;
        let hour_index: number;
        const current_sample: any[] = [];
        const new_hours = new Set<number>();
        this.#history_refresh_timer = null;

        const metrics = cockpit.channel({
            payload: "metrics1", interval: INTERVAL, source: "pcp-archive",
            timestamp: load_timestamp, limit,
            metrics: HISTORY_METRICS, "omit-instances": ["lo"],
        });

        metrics.addEventListener("message", (_event: any, message: string) => {
            const msg = JSON.parse(message);
            const init_current_hour = () => {
                if (!this.#data[current_hour]) this.#data[current_hour] = [];
                if (!limit || load_timestamp + (limit * INTERVAL) >= current_hour)
                    new_hours.add(current_hour);
            };

            if (!Array.isArray(msg)) {
                current_hour = Math.floor(msg.timestamp / MSEC_PER_H) * MSEC_PER_H;
                init_current_hour();
                hour_index = Math.floor((msg.timestamp - current_hour) / INTERVAL);
                return;
            }

            msg.forEach((samples: any) => {
                decompress_samples(samples, current_sample);
                if (typeof current_sample[0] !== 'number' && this.#data[current_hour][hour_index]) return;

                const use_network = current_sample[8].reduce((acc: number, cur: number) => acc + cur, 0);
                const sat_cpu = typeof current_sample[3][1] === 'number' ? current_sample[3][1] : null;

                this.#data[current_hour][hour_index] = {
                    use_cpu: typeof current_sample[2] === 'number' ? [current_sample[0], current_sample[1], current_sample[2]] : null,
                    sat_cpu,
                    use_memory: typeof current_sample[5] === 'number' ? [current_sample[4], current_sample[5]] : null,
                    sat_memory: current_sample[6],
                    use_disks: current_sample[7],
                    use_network,
                };

                if (sat_cpu && sat_cpu > scaleSatCPU) scaleSatCPU = scaleForValue(sat_cpu);
                if (current_sample[7] > scaleUseDisks) scaleUseDisks = scaleForValue(current_sample[7]);
                if (use_network > scaleUseNetwork) scaleUseNetwork = scaleForValue(use_network);

                if (++hour_index === SAMPLES_PER_H) {
                    current_hour += MSEC_PER_H;
                    hour_index = 0;
                    init_current_hour();
                }
            });

            this.#most_recent = Math.max(this.#most_recent, current_hour + (hour_index - 5) * INTERVAL);
        });

        metrics.addEventListener("close", (_event: any, message: any) => {
            if (message.problem) {
                this.#loading = false;
                this.#metricsAvailable = false;
                this.#isPythonPCPInstalled = message?.message !== "python3-pcp not installed";
            } else {
                this.#isPythonPCPInstalled = true;
                const hours = Array.from(new Set([...this.#hours, ...new_hours]));
                hours.sort((a, b) => b - a);
                this.#hours = hours;
                this.#loading = false;

                if (!limit) {
                    this.#history_refresh_timer = window.setTimeout(() => {
                        if (!cockpit.hidden) this.#load_data(this.#most_recent);
                    }, 60000);
                }
            }
            metrics.close();
        });
    }

    #renderHour(time: number, clipLeading: boolean) {
        const data = this.#data[time] || [];
        const date_time = new Date(time);
        const boot_minutes = this.#boots.filter(reboot =>
            reboot.started.getDay() === date_time.getDay() &&
            reboot.started.getFullYear() === date_time.getFullYear() &&
            reboot.started.getHours() === date_time.getHours())
            .map(reboot => reboot.started.getMinutes());

        // Normalize data
        const selectedVis = this.#selectedVisibility;
        const normData = data.map((sample: any) => {
            if (sample === null || sample === undefined) return null;
            const n: Record<string, number | null> = {};
            for (const type in sample) {
                if (!selectedVis[type.split("_")[1]]) continue;
                n[type] = (sample[type] !== null && sample[type] !== undefined) ? RESOURCES[type].normalize(sample[type]) : null;
            }
            return n;
        });

        // Count minutes
        let minutes = 60;
        if (clipLeading) {
            let m = 55;
            for (; m >= 0; m -= 5) {
                const offset = m * SAMPLES_PER_MIN;
                const slice = normData.slice(offset, offset + SAMPLES_PER_MIN * 5);
                if (slice.some((i: any) => i !== null && i !== undefined)) break;
            }
            minutes = m + 5;
        }

        // Compute spike events
        const minute_events: Record<number, { events: string[], start: number, end: number }> = {};
        for (const type in RESOURCES) {
            let prev_val: number | null = data[0] ? normData[0]?.[type] ?? null : null;
            normData.forEach((samples: any, i: number) => {
                if (samples === null) return;
                const value = samples[type];
                if (prev_val !== null && value !== null && (value - prev_val > 0.25 || (prev_val < 0.75 && value >= 0.8))) {
                    const minute = Math.floor(i / SAMPLES_PER_MIN);
                    if (!minute_events[minute]) minute_events[minute] = { events: [], start: i - 1, end: i };
                    minute_events[minute].end = i;
                    if (!minute_events[minute].events.includes(type))
                        minute_events[minute].events.push(type);
                }
                prev_val = value;
            });
        }

        const event_types: Record<string, number> = {};
        Object.keys(RESOURCES).forEach(t => { event_types[t] = 0; });
        Object.values(minute_events).forEach(event => { event.events.forEach(t => { event_types[t] += 1; }); });
        const spikes = Object.values(event_types).reduce((acc, c) => acc + c, 0);

        // Render minute graphs
        const minuteGraphs: TemplateResult[] = [];
        for (let minute = minutes - 1; minute >= 0; --minute) {
            const dataOffset = minute * SAMPLES_PER_MIN;
            const dataSlice = normData.slice(dataOffset, dataOffset + SAMPLES_PER_MIN);
            const first = dataSlice.find((i: any) => i !== null);
            const is_boot = boot_minutes.includes(minute);

            const graphs = Object.keys(selectedVis).filter(k => selectedVis[k]).map(resource => {
                let have_sat = !!RESOURCES["sat_" + resource];
                if (resource === "memory" && !swapTotal) have_sat = false;

                let graph = nothing as TemplateResult | typeof nothing;
                if (minute_events[minute]) {
                    graph = renderSvgGraph(dataSlice, resource, have_sat);
                } else if (first) {
                    graph = html`
                        <div class="polygon-use compressed" style="--utilization: ${first["use_" + resource] || 0}"></div>
                        ${have_sat ? html`<div class="polygon-sat compressed" style="--saturation: ${first["sat_" + resource] || 0}"></div>` : nothing}`;
                }

                return html`
                    <div class=${"metrics-data metrics-data-" + resource + (first ? " valid-data" : " empty-data") + (have_sat ? " have-saturation" : "")}
                         aria-hidden="true">
                        ${graph}
                    </div>`;
            });

            let desc = nothing as TemplateResult | typeof nothing;
            if (is_boot) {
                const timestamp = time + (minute * 60000);
                desc = html`<div class="metrics-events"><time>${timeformat.time(timestamp)}</time><span class="spikes_count"></span><span class="spikes_info"><span class="type">${_("Boot")}</span></span></div>`;
            }

            minuteGraphs.push(html`
                <div class="metrics-minute" data-minute=${minute}>
                    ${desc}
                    <div class="metrics-graphs">${graphs}</div>
                </div>`);
        }

        return html`
            <div id=${"metrics-hour-" + time.toString()} class="metrics-hour metrics-hour-compressed">
                <span class="metrics-events">
                    ${spikes > 0 ? html`
                        <pf-v6-button variant="plain" class="metrics-events-expander">
                            <svg fill="currentColor" height="1em" width="1em" viewBox="0 0 256 512"><path d="M224.3 273l-136 136c-9.4 9.4-24.6 9.4-33.9 0l-22.6-22.6c-9.4-9.4-9.4-24.6 0-33.9l96.4-96.4-96.4-96.4c-9.4-9.4-9.4-24.6 0-33.9L54.3 103c9.4-9.4 24.6-9.4 33.9 0l136 136c9.5 9.4 9.5 24.6.1 34z"/></svg>
                        </pf-v6-button>` : nothing}
                    <time>${timeformat.time(time)}</time>
                    <span class="spikes_count">
                        ${spikes ? cockpit.format(cockpit.ngettext("$0 spike", "$0 spikes", spikes), spikes) : _("No events")}
                    </span>
                    <span class="spikes_info">
                        ${spikes > 0 ? Object.entries(event_types).filter(([_, count]) => count > 0)
                            .map(([event_type, count]) => cockpit.format("$0 $1", count, RESOURCES[event_type].event_description))
                            .join(", ") : nothing}
                    </span>
                </span>
                <div class="metrics-minutes">${minuteGraphs}</div>
            </div>`;
    }

    override render() {
        if (this.#isPythonPCPInstalled === false || this.#pmlogger_service?.exists === false)
            return html`<cockpit-empty-state icon="exclamation-circle" title=${_("PCP is missing for metrics history")}>
                ${this.#packageManager ? html`<pf-v6-button slot="actions" @click=${() => this.#handleInstall()}>${_("Install PCP support")}</pf-v6-button>` : nothing}
            </cockpit-empty-state>`;

        if (!this.#metricsAvailable) {
            let paragraph: string;
            let action;
            if (this.#pmlogger_service?.state === 'stopped') {
                paragraph = _("pmlogger.service is not running");
                action = html`<metrics-pcp-config buttonVariant="primary" .firewalldRequest=${this.firewalldRequest}></metrics-pcp-config>`;
            } else if (this.#pmlogger_service?.state === 'failed') {
                paragraph = _("pmlogger.service has failed");
                action = html`<pf-v6-button variant="link" @click=${() => cockpit.jump("/system/services#/pmlogger.service")}>${_("Troubleshoot")}</pf-v6-button>`;
            } else {
                paragraph = _("pmlogger.service is failing to collect data");
                action = html`<pf-v6-button variant="link" @click=${() => cockpit.jump("/system/services#/pmlogger.service")}>${_("Troubleshoot")}</pf-v6-button>`;
            }
            return html`<cockpit-empty-state icon="exclamation-circle" title=${_("Metrics history could not be loaded")}><p>${paragraph}</p><div slot="actions">${action}</div></cockpit-empty-state>`;
        }

        if (this.#error)
            return html`<cockpit-empty-state icon="exclamation-circle" title=${_("Error has occurred")}><p>${this.#error}</p></cockpit-empty-state>`;

        let nodata_alert = nothing as TemplateResult | typeof nothing;
        const lastHourIndex = this.#hours.length - 1;
        if (!this.#loading && this.#hours.length > 0 && this.#oldest_timestamp < this.#hours[lastHourIndex]) {
            let t1: string, t2: string;
            if (this.#hours[lastHourIndex] - this.#oldest_timestamp < 24 * MSEC_PER_H) {
                t1 = timeformat.time(this.#oldest_timestamp);
                t2 = timeformat.time(this.#hours[lastHourIndex]);
            } else {
                t1 = timeformat.dateTime(this.#oldest_timestamp);
                t2 = timeformat.dateTime(this.#hours[lastHourIndex]);
            }
            nodata_alert = html`<pf-v6-alert variant="info" inline class="nodata"><span slot="header">${cockpit.format(_("No data available between $0 and $1"), t1, t2)}</span></pf-v6-alert>`;
        }

        if (!this.#loading && this.#hours.length === 0)
            nodata_alert = html`<cockpit-empty-state icon="exclamation-circle" title=${_("No data available")}></cockpit-empty-state>`;

        // Generate date options
        const options = Array(15).fill(undefined).map((_, i) => {
            const date = this.#today_midnight! - i * 86400000;
            const text = i == 0 ? _("Today") : timeformat.weekdayDate(date);
            return { value: date, content: text };
        });

        const selections = this.#columns.filter(itm => this.#selectedVisibility[itm[0]]).map(itm => itm[0]);

        return html`
            <div class="metrics" style="--graph-cnt: ${selections.length}">
                <div class="pf-v6-c-page__group" style="position: sticky; top: 0; z-index: 1">
                    <section class="metrics-heading">
                        <div class="pf-v6-l-flex metrics-selectors" style="--pf-v6-l-flex--spacer: var(--pf-v6-global--spacer--sm)">
                            <cockpit-simple-select
                                .selected=${this.#selectedDate}
                                .options=${options}
                                @select=${(e: CustomEvent) => this.#handleSelect(e.detail.value)}>
                            </cockpit-simple-select>
                            <cockpit-checkbox-select
                                .selected=${selections}
                                .options=${this.#columns.map(itm => ({ value: itm[0], content: itm[1] }))}
                                @select=${(e: CustomEvent) => {
                                    this.#selectedVisibility = { ...this.#selectedVisibility, [e.detail.value]: e.detail.checked };
                                }}>
                            </cockpit-checkbox-select>
                        </div>
                        <div class="pf-v6-l-stack metrics-label-graph-mobile">
                            ${[["cpu", _("CPU usage/load")], ["memory", _("Memory usage/swap")], ["disks", _("Disk I/O")], ["network", _("Network")]]
                                .filter(itm => this.#selectedVisibility[itm[0]])
                                .map(itm => html`
                                    <div class="pf-v6-l-flex" style="flex-wrap: nowrap; --pf-v6-l-flex--spacer: var(--pf-v6-global--spacer--sm); align-items: baseline">
                                        <div class=${"square label-" + itm[0]}></div>
                                        <span>${itm[1]}</span>
                                    </div>`)}
                        </div>
                        <div class="metrics-graphs metrics-heading-graphs">
                            ${this.#selectedVisibility.cpu ? html`<div class="metrics-label metrics-label-graph have-saturation"><span>${_("CPU")}</span><div class="metrics-sublabels"><small>${_("Usage")}</small><small>${_("Load")}</small></div></div>` : nothing}
                            ${this.#selectedVisibility.memory ? html`<div class="metrics-label metrics-label-graph${swapTotal ? ' have-saturation' : ''}"><span>${_("Memory")}</span><div class="metrics-sublabels"><small>${_("Usage")}</small>${swapTotal ? html`<small>${_("Swap")}</small>` : nothing}</div></div>` : nothing}
                            ${this.#selectedVisibility.disks ? html`<div class="metrics-label metrics-label-graph"><span>${_("Disk I/O")}</span><div class="metrics-sublabels"><small>${_("Usage")}</small></div></div>` : nothing}
                            ${this.#selectedVisibility.network ? html`<div class="metrics-label metrics-label-graph"><span>${_("Network")}</span><div class="metrics-sublabels"><small>${_("Usage")}</small></div></div>` : nothing}
                        </div>
                    </section>
                </div>
                <section class="pf-v6-c-page__main-section metrics-history-section">
                    ${this.#hours.length > 0 ? html`
                        <div class="pf-v6-c-card pf-m-plain">
                            <div class="pf-v6-c-card__body metrics-history">
                                ${this.#hours.map((time, i) => {
                                    const showHeader = i == 0 || timeformat.date(time) != timeformat.date(this.#hours[i - 1]);
                                    return html`
                                        ${showHeader ? html`<h3 class="metrics-time"><time>${timeformat.date(time)}</time></h3>` : nothing}
                                        ${this.#renderHour(time, i == 0)}`;
                                })}
                            </div>
                        </div>` : nothing}
                    ${nodata_alert}
                    <div class="bottom-panel">
                        ${this.#loading
                            ? html`<cockpit-empty-state loading title=${_("Loading...")}></cockpit-empty-state>`
                            : html`<pf-v6-button @click=${() => this.#handleMoreData()}>${_("Load earlier data")}</pf-v6-button>`}
                    </div>
                </section>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'metrics-current': CurrentMetrics;
        'metrics-page': MetricsPage;
        'metrics-pcp-config': PCPConfig;
        'metrics-pcp-config-dialog': PCPConfigDialog;
        'metrics-history': MetricsHistory;
    }
}
