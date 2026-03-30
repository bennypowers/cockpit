/*
 * Copyright (C) 2021 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import "polyfills";
import 'cockpit-dark-theme'; // once per page

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import cockpit from "cockpit";
import { superuser } from "superuser";
import * as python from "python";
import { FsInfoClient } from "cockpit/fsinfo";
import { basename as path_basename } from "cockpit-path";
import * as timeformat from "timeformat";
import { fmt_to_html } from "utils.js";

import { dialogsContext, type Dialogs } from "dialogs.js";
import '../lib/dialogs.js';
import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-form-helper.js';
import '../lib/cockpit-components-dropdown.js';

import get_report_dir_py from "./get_report_dir.py";

import './sosreport.scss';

const _ = cockpit.gettext;

// --- Pure functions (unchanged) ---

interface Report {
    name: string;
    encrypted: boolean;
    obfuscated: boolean;
    date: number;
}

function sosLister() {
    const self: any = {
        ready: false,
        problem: null,
        reports: {},
    };

    cockpit.event_target(self);

    function emit_changed() {
        self.dispatchEvent("changed");
    }

    function parse_report_name(name: string, date: number): Report | undefined {
        const archive_rx = /^(secured-)?sosreport-(.*)\.tar\.[^.]+(\.gpg)?$/;
        const m = name.match(archive_rx);
        if (m) {
            let rname = m[2];
            let obfuscated = false;
            if (rname.endsWith("-obfuscated")) {
                obfuscated = true;
                rname = rname.replace(/-obfuscated$/, "");
            }
            return { name: rname, encrypted: !!m[1], obfuscated, date };
        }
    }

    let fsinfo: FsInfoClient | null = null;

    async function restart() {
        if (superuser.allowed === null) return;

        if (fsinfo) fsinfo.close();
        self.ready = false;
        self.problem = null;

        const report_dir = (await python.spawn(get_report_dir_py)).trim();

        fsinfo = new FsInfoClient(report_dir, ["entries", "mtime", "type"], { superuser: "require" });
        fsinfo.on("change", (state: any) => {
            if (state.loading) return;
            if (state.error) {
                console.warn("Failed to watch for sosreports:", state.error);
                self.problem = state.error.message ?? state.error.problem;
                emit_changed();
                return;
            }
            const entries = state.info?.entries;
            const reports: Record<string, Report> = {};
            for (const name in entries) {
                if (entries[name].type == "reg") {
                    const report = parse_report_name(name, entries[name].mtime);
                    if (report) reports[report_dir + '/' + name] = report;
                }
            }
            self.reports = reports;
            self.ready = true;
            emit_changed();
        });

        fsinfo.on("close", (ex: any) => {
            self.problem = ex.problem;
            self.ready = true;
            emit_changed();
        });
    }

    self.close = () => { if (fsinfo) fsinfo.close() };
    restart();
    superuser.addEventListener("changed", restart);
    return self;
}

function sosCreate(
    args: string[],
    setProgress: (p: number) => void,
    setError: (e: string) => void,
    setErrorDetail: (d: string) => void,
) {
    let output = "";
    let plugins_count = 0;
    const progress_regex = /Running ([0-9]+)\/([0-9]+):/;
    const finishing_regex = /Finishing plugins.*\[Running: (.*)\]/;
    const starting_regex = /Starting ([0-9]+)\/([0-9]+).*\[Running: (.*)\]/;

    const task = cockpit.spawn(["sos", "report", "--batch", ...args],
                               { superuser: "require", err: "out", pty: true });

    task.stream((text: string) => {
        let p = 0;
        let m;
        output += text;
        const lines = output.split("\n");
        for (let i = lines.length - 1; i >= 0; i--) {
            if ((m = starting_regex.exec(lines[i]))) {
                plugins_count = parseInt(m[2], 10);
                p = ((parseInt(m[1], 10) - m[3].split(" ").length) / plugins_count) * 100;
                break;
            } else if ((m = finishing_regex.exec(lines[i]))) {
                p = plugins_count
                    ? ((plugins_count - m[1].split(" ").length) / plugins_count) * 100
                    : 100;
                break;
            } else if ((m = progress_regex.exec(lines[i]))) {
                p = (parseInt(m[1], 10) / parseInt(m[2], 10)) * 100;
                break;
            }
        }
        setProgress(p);
    });

    task.catch((error: any) => {
        if (error.problem !== 'cancelled')
            console.error("Failed to call sos report:", JSON.stringify(error));
        setError(error.toString() || _("sos report failed"));
        setErrorDetail(output);
    });

    return task;
}

function sosDownload(path: string) {
    const basename = path_basename(path);
    const query = window.btoa(JSON.stringify({
        host: cockpit.transport.host,
        payload: "fsread1",
        binary: "raw",
        path,
        superuser: "require",
        max_read_size: -1,
        external: {
            "content-disposition": 'attachment; filename="' + basename + '"',
            "content-type": "application/x-xz, application/octet-stream"
        }
    }));
    const prefix = (new URL(cockpit.transport.uri("channel/" + cockpit.transport.csrf_token))).pathname;
    const url = prefix + '?' + query;
    return new Promise<void>((resolve, reject) => {
        const iframe = document.createElement("iframe");
        iframe.setAttribute("src", url);
        iframe.setAttribute("hidden", "hidden");
        iframe.addEventListener("load", () => {
            const title = iframe.contentDocument?.title;
            if (title) reject(title);
            else resolve();
        });
        document.body.appendChild(iframe);
    });
}

function sosRemove(path: string) {
    const paths = [path, path + ".asc", path + ".gpg", path + ".md5", path + ".sha256"];
    return Promise.all(paths.map(p => cockpit.file(p, { superuser: "require" }).replace(null)));
}

// --- Dialog components ---

@customElement('sos-dialog')
export class SOSDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #label = '';
    @state() accessor #passphrase = '';
    @state() accessor #showPassphrase = false;
    @state() accessor #obfuscate = false;
    @state() accessor #verbose = false;
    @state() accessor #task: any = null;
    @state() accessor #progress: number | null = null;
    @state() accessor #error: string | null = null;
    @state() accessor #errorDetail: string | null = null;

    override createRenderRoot() { return this; }

    #run() {
        this.#error = null;
        this.#progress = null;

        const args: string[] = [];
        if (this.#label) { args.push("--label", this.#label); }
        if (this.#passphrase) { args.push("--encrypt-pass", this.#passphrase); }
        if (this.#obfuscate) { args.push("--clean"); }
        if (this.#verbose) { args.push("-v"); }

        const task = sosCreate(
            args,
            p => { this.#progress = p },
            err => { if (err == "cancelled") this.dialogs.close(); else this.#error = err },
            detail => { this.#errorDetail = detail },
        );
        this.#task = task;
        task.then(() => this.dialogs.close());
        task.finally(() => { this.#task = null });
    }

    override render() {
        return html`
            <pf-v6-modal id="sos-dialog" open position="top" variant="medium"
                         @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Run new report")}</span>

                ${this.#error ? html`
                    <pf-v6-alert variant="warning" inline>
                        <span slot="header">${this.#error}</span>
                        <pre>${this.#errorDetail}</pre>
                    </pf-v6-alert>
                    <br />
                ` : nothing}

                <p>${_("SOS reporting collects system information to help with diagnosing problems.")}</p>
                <p>${_("This information is stored only on the system.")}</p>
                <br />

                <pf-v6-form horizontal>
                    <pf-v6-form-group label=${_("Report label")}>
                        <pf-v6-text-input id="sos-dialog-ti-1"
                            .value=${this.#label}
                            @input=${(e: InputEvent) => { this.#label = (e.target as HTMLInputElement).value }}>
                        </pf-v6-text-input>
                    </pf-v6-form-group>
                    <pf-v6-form-group label=${_("Encryption passphrase")}>
                        <div class="pf-v6-c-input-group">
                            <pf-v6-text-input
                                type=${this.#showPassphrase ? "text" : "password"}
                                .value=${this.#passphrase}
                                id="sos-dialog-ti-2"
                                autocomplete="new-password"
                                @input=${(e: InputEvent) => { this.#passphrase = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                            <pf-v6-button variant="control"
                                @click=${() => { this.#showPassphrase = !this.#showPassphrase }}>
                                <pf-v6-icon icon=${this.#showPassphrase ? "eye-slash" : "eye"} set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </div>
                        <cockpit-form-helper helperText=${_("Leave empty to skip encryption")}></cockpit-form-helper>
                    </pf-v6-form-group>
                    <pf-v6-form-group label=${_("Options")}>
                        <label>
                            <input type="checkbox" id="sos-dialog-cb-1"
                                   .checked=${this.#obfuscate}
                                   @change=${(e: Event) => { this.#obfuscate = (e.target as HTMLInputElement).checked }} />
                            ${_("Obfuscate network addresses, hostnames, and usernames")}
                        </label>
                        <label>
                            <input type="checkbox" id="sos-dialog-cb-2"
                                   .checked=${this.#verbose}
                                   @change=${(e: Event) => { this.#verbose = (e.target as HTMLInputElement).checked }} />
                            ${_("Use verbose logging")}
                        </label>
                    </pf-v6-form-group>
                </pf-v6-form>

                <pf-v6-button slot="footer" ?loading=${!!this.#task} ?disabled=${!!this.#task}
                    @click=${() => this.#run()}>
                    ${_("Run report")}
                </pf-v6-button>
                ${this.#task
                    ? html`<pf-v6-button slot="footer" variant="secondary"
                                @click=${() => this.#task.close("cancelled")}>
                                ${_("Stop report")}
                           </pf-v6-button>`
                    : html`<pf-v6-button slot="footer" variant="link"
                                @click=${() => this.dialogs.close()}>
                                ${_("Cancel")}
                           </pf-v6-button>`
                }
                ${this.#progress !== null
                    ? html`<span slot="footer">${cockpit.format(_("Progress: $0"), this.#progress.toFixed() + "%")}</span>`
                    : nothing}
            </pf-v6-modal>`;
    }
}

@customElement('sos-remove-dialog')
export class SOSRemoveDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #task: Promise<any> | null = null;
    @state() accessor #error: string | null = null;

    path = '';

    override createRenderRoot() { return this; }

    #remove() {
        this.#error = null;
        this.#task = sosRemove(this.path)
            .then(() => this.dialogs.close())
            .catch(err => {
                this.#task = null;
                this.#error = err.toString();
            });
    }

    override render() {
        return html`
            <pf-v6-modal id="sos-remove-dialog" open position="top" variant="medium"
                         @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Delete report permanently?")}</span>
                ${this.#error ? html`<pf-v6-alert variant="warning" inline>${this.#error}</pf-v6-alert><br />` : nothing}
                <p>${fmt_to_html(_("The file $0 will be deleted."), html`<b>${this.path}</b>`)}</p>
                <pf-v6-button slot="footer" variant="danger"
                    ?loading=${!!this.#task} ?disabled=${!!this.#task}
                    @click=${() => this.#remove()}>
                    ${_("Delete")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link"
                    ?disabled=${!!this.#task}
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

@customElement('sos-error-dialog')
export class SOSErrorDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    error = '';

    override createRenderRoot() { return this; }

    override render() {
        return html`
            <pf-v6-modal id="sos-error-dialog" open position="top" variant="medium"
                         @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Error")}</span>
                <p>${this.error}</p>
            </pf-v6-modal>`;
    }
}

// --- Main page ---

@customElement('sos-body')
export class SOSBody extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #lister = sosLister();

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#lister.addEventListener("changed", () => this.requestUpdate());
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#lister.close?.();
    }

    #runReport() {
        this.dialogs.show(html`<sos-dialog></sos-dialog>`);
    }

    #download(path: string) {
        sosDownload(path).catch(err => {
            const el = document.createElement('sos-error-dialog') as SOSErrorDialog;
            el.error = err.toString();
            this.dialogs.show(html`${el}`);
        });
    }

    #remove(path: string) {
        const el = document.createElement('sos-remove-dialog') as SOSRemoveDialog;
        el.path = path;
        this.dialogs.show(html`${el}`);
    }

    override render() {
        if (!this.#lister.ready)
            return html`<cockpit-empty-state loading></cockpit-empty-state>`;

        if (this.#lister.problem) {
            if (this.#lister.problem == "access-denied")
                return html`
                    <cockpit-empty-state
                        title=${_("Administrative access required")}>
                        ${_("Administrative access is required to create and access reports.")}
                        <cockpit-superuser-indicator slot="actions"></cockpit-superuser-indicator>
                    </cockpit-empty-state>`;
            else
                return html`<cockpit-empty-state title=${this.#lister.problem}></cockpit-empty-state>`;
        }

        const sorted = Object.keys(this.#lister.reports)
            .sort((a, b) => this.#lister.reports[b].date - this.#lister.reports[a].date);

        return html`
            <pf-v6-page-main>
                <pf-v6-card variant="plain" class="ct-card">
                    <div slot="header" class="pf-v6-l-flex pf-m-justify-content-space-between pf-m-align-items-center">
                        <h2 slot="title">${_("Reports")}</h2>
                        <pf-v6-button id="create-button" variant="primary" @click=${() => this.#runReport()}>
                            ${_("Run report")}
                        </pf-v6-button>
                    </div>
                    ${sorted.length === 0
                        ? html`<p class="pf-v6-c-empty-state__body">${_("No system reports.")}</p>`
                        : html`
                            <pf-v6-table aria-label=${_("Reports")}>
                                <pf-v6-thead>
                                    <pf-v6-tr>
                                        <pf-v6-th>${_("Report")}</pf-v6-th>
                                        <pf-v6-th>${_("Created")}</pf-v6-th>
                                        <pf-v6-th>${_("Attributes")}</pf-v6-th>
                                        <pf-v6-th></pf-v6-th>
                                    </pf-v6-tr>
                                </pf-v6-thead>
                                <pf-v6-tbody>
                                    ${sorted.map(path => this.#renderRow(path))}
                                </pf-v6-tbody>
                            </pf-v6-table>`
                    }
                </pf-v6-card>
            </pf-v6-page-main>`;
    }

    #renderRow(path: string) {
        const report = this.#lister.reports[path];
        return html`
            <pf-v6-tr>
                <pf-v6-td>${report.name}</pf-v6-td>
                <pf-v6-td>${timeformat.distanceToNow(new Date(report.date * 1000))}</pf-v6-td>
                <pf-v6-td>
                    ${report.encrypted ? html`<pf-v6-label color="orange">${_("Encrypted")}</pf-v6-label>` : nothing}
                    ${report.obfuscated ? html`<pf-v6-label color="grey">${_("Obfuscated")}</pf-v6-label>` : nothing}
                </pf-v6-td>
                <pf-v6-td class="pf-v6-c-table__action">
                    <pf-v6-button variant="secondary" class="show-only-when-wide"
                        @click=${() => this.#download(path)}>
                        ${_("Download")}
                    </pf-v6-button>
                    <cockpit-kebab-dropdown>
                        <button class="show-only-when-narrow" @click=${() => this.#download(path)}>
                            ${_("Download")}
                        </button>
                        <button @click=${() => this.#remove(path)}>
                            ${_("Delete")}
                        </button>
                    </cockpit-kebab-dropdown>
                </pf-v6-td>
            </pf-v6-tr>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'sos-dialog': SOSDialog;
        'sos-remove-dialog': SOSRemoveDialog;
        'sos-error-dialog': SOSErrorDialog;
        'sos-body': SOSBody;
    }
}

// Page structure lives in index.html; this module just defines the elements.
cockpit.translate();
