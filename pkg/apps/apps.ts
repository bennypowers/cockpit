/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import "polyfills";
import 'cockpit-dark-theme'; // once per page

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { get_metainfo_db } from "./appstream.js";
import { get_manifest_config_matchlist } from "utils.js";
import { read_os_release } from "os-release.js";
import { getPackageManager } from "packagemanager.js";
import {
    icon_url, launch, show_error, renderProgressBar, renderCancelButton,
    ProgressReporter, type Component, type JobProgress,
} from "./utils.js";

import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-dialog.js';

import "./application.scss";

const _ = cockpit.gettext;

cockpit.translate();

// --- Helpers ---

async function install_package(pkgname: string, progress_cb: (d: JobProgress) => void) {
    const packagemanager = await getPackageManager();
    await packagemanager.install_packages([pkgname], progress_cb);
    const { reload_bridge_packages } = await import("./utils.js");
    await reload_bridge_packages();
}

async function remove_package(filename: string, progress_cb: (d: JobProgress) => void) {
    const progress = new ProgressReporter(0, 1, progress_cb);
    const packagemanager = await getPackageManager();
    const pkgnames = await packagemanager.find_file_packages([filename], progress.progress_reporter);
    progress.base = 1;
    progress.range = 99;
    await packagemanager.remove_packages(pkgnames, progress.progress_reporter);
    const { reload_bridge_packages } = await import("./utils.js");
    await reload_bridge_packages();
}

async function refresh_appstream_metadata(origin_files: string[], config_packages: string[], data_packages: string[], progress_cb: (d: JobProgress) => void) {
    const packagemanager = await getPackageManager();
    const progress = new ProgressReporter(0, 1, progress_cb);

    if (config_packages.length > 0) {
        progress.base = 0;
        progress.range = 5;
        await packagemanager.install_packages(config_packages, progress.progress_reporter);
    }

    const origin_pkgs = new Set(await packagemanager.find_file_packages(origin_files, progress.progress_reporter));

    progress.base = 6;
    progress.range = 69;
    await packagemanager.refresh(true, progress.progress_reporter);

    progress.base = 75;
    progress.range = 5;
    const updates = await packagemanager.get_updates(false, progress.progress_reporter);
    const filtered_updates = updates.filter((u: any) => origin_pkgs.has(u.name));

    progress.base = 80;
    progress.range = 15;

    if (filtered_updates.length > 0)
        return packagemanager.update_packages(filtered_updates, progress.progress_reporter, null);

    if (data_packages.length > 0) {
        progress.range = 95;
        await packagemanager.install_packages(data_packages, progress.progress_reporter);
    }
}

// --- Main page element ---

@customElement('apps-page')
export class AppsPage extends LitElement {
    @state() accessor #progress: Record<string, JobProgress | null> = {};
    @state() accessor #progressTitle: Record<string, string> = {};
    @state() accessor #metainfoDb: any = null;
    @state() accessor #path: string[] = [];
    @state() accessor #refreshProgress: JobProgress | false = false;
    @state() accessor #dataPackagesInstalled: boolean | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();

        // Watch cockpit location
        this.#path = cockpit.location.path;
        cockpit.addEventListener("locationchanged", () => {
            this.#path = cockpit.location.path;
        });

        // Load metainfo DB
        const db = get_metainfo_db();
        db.addEventListener("changed", () => {
            this.#metainfoDb = db;
            this.requestUpdate();
        });
        this.#metainfoDb = db;

        // Check data packages
        this.#checkDataPackages();
    }

    async #checkDataPackages() {
        try {
            const os_release = await read_os_release();
            const os_list = [os_release?.ID, ...(os_release?.ID_LIKE || "").split(/\s+/)];
            const configPackages = get_manifest_config_matchlist('apps', 'appstream_config_packages', [], os_list);
            const dataPackages = get_manifest_config_matchlist('apps', 'appstream_data_packages', [], os_list);
            const packagemanager = await getPackageManager();
            this.#dataPackagesInstalled = await packagemanager.is_installed([...configPackages, ...dataPackages]);
        } catch (e) {
            console.warn("Failed to check missing AppStream metadata packages:", e);
        }
    }

    #action(func: (arg: string, cb: (d: JobProgress) => void) => Promise<void>, arg: string, progressTitle: string, id: string) {
        this.#progressTitle = { ...this.#progressTitle, [id]: progressTitle };
        func(arg, p => { this.#progress = { ...this.#progress, [id]: p } })
            .finally(() => { this.#progress = { ...this.#progress, [id]: null } })
            .catch(show_error);
    }

    async #refresh() {
        const os_release = await read_os_release();
        const os_list = [os_release?.ID, ...(os_release?.ID_LIKE || "").split(/\s+/)];
        const configPackages = get_manifest_config_matchlist('apps', 'appstream_config_packages', [], os_list);
        const dataPackages = get_manifest_config_matchlist('apps', 'appstream_data_packages', [], os_list);

        try {
            await refresh_appstream_metadata(
                this.#metainfoDb.origin_files, configPackages, dataPackages,
                (p: JobProgress) => { this.#refreshProgress = p });
        } catch (e) {
            show_error(e);
        } finally {
            this.#refreshProgress = false;
            await this.#checkDataPackages();
        }
    }

    override render() {
        if (!this.#metainfoDb?.ready)
            return html`<cockpit-empty-state loading></cockpit-empty-state>`;

        if (this.#path.length === 0)
            return this.#renderList();
        else if (this.#path.length === 1)
            return this.#renderDetail(this.#path[0]);
        else {
            console.warn("not an apps location:", this.#path);
            cockpit.location.go('');
            return nothing;
        }
    }

    #renderList() {
        const comps: Component[] = [];
        for (const id in this.#metainfoDb.components)
            comps.push(this.#metainfoDb.components[id]);
        comps.sort((a, b) => a.name.localeCompare(b.name));

        const dataMissing = this.#dataPackagesInstalled === false && !this.#refreshProgress;

        return html`
            <pf-v6-page id="list-page" class="pf-m-no-sidebar">
                <pf-v6-page-main>
                    <div class="pf-v6-l-flex pf-m-align-items-center">
                        <h2 class="pf-v6-u-font-size-3xl">${_("Applications")}</h2>
                        <div class="pf-v6-l-flex pf-m-align-items-center" style="margin-left: auto; gap: var(--pf-v6-global--spacer--xs)">
                            ${this.#refreshProgress ? renderProgressBar(this.#refreshProgress, { id: "refresh-progress", size: "sm" }) : nothing}
                            ${this.#refreshProgress
                                ? renderCancelButton(this.#refreshProgress)
                                : html`<pf-v6-button variant="secondary" id="refresh"
                                            aria-label=${_("Update package information")}
                                            @click=${() => this.#refresh()}>
                                            <pf-v6-icon icon="redo" set="fas"></pf-v6-icon>
                                       </pf-v6-button>`}
                        </div>
                    </div>
                </pf-v6-page-main>

                ${comps.length === 0
                    ? html`<cockpit-empty-state title=${_("No applications installed or available.")}>
                        ${dataMissing ? _("Application information is missing") : nothing}
                        ${dataMissing ? html`
                            <pf-v6-button slot="actions" @click=${() => this.#refresh()}>
                                ${_("Install application information")}
                            </pf-v6-button>` : nothing}
                    </cockpit-empty-state>`
                    : html`
                        <pf-v6-page-main>
                            <div class="pf-v6-l-stack pf-m-gutter">
                                ${!this.#refreshProgress && dataMissing ? html`
                                    <pf-v6-alert variant="warning" inline>
                                        <span slot="header">${_("Application information is missing")}</span>
                                        <pf-v6-button variant="link" @click=${() => this.#refresh()}>
                                            ${_("Install")}
                                        </pf-v6-button>
                                    </pf-v6-alert>
                                ` : nothing}
                                <div class="pf-v6-c-data-list" aria-label=${_("Applications list")}>
                                    ${comps.map(c => this.#renderAppRow(c))}
                                </div>
                            </div>
                        </pf-v6-page-main>`
                }
            </pf-v6-page>`;
    }

    #renderAppRow(comp: Component) {
        const progress = this.#progress[comp.id];
        const progressTitle = this.#progressTitle[comp.id];

        return html`
            <div class="pf-v6-c-data-list__item app-list" aria-labelledby=${comp.name}>
                <div class="pf-v6-c-data-list__item-row">
                    <div class="pf-v6-c-data-list__item-content">
                        <div class="pf-v6-c-data-list__cell pf-m-icon">
                            <img src=${icon_url(comp.icon)} alt=${cockpit.format(_("icon of $0"), comp.name)} />
                        </div>
                        <div class="pf-v6-c-data-list__cell" style="flex: 1">
                            <pf-v6-button variant="link" inline id=${comp.name}
                                @click=${() => comp.installed ? launch(comp) : cockpit.location.go(comp.id)}>
                                ${comp.name}
                            </pf-v6-button>
                        </div>
                        <div class="pf-v6-c-data-list__cell" style="flex: 4">
                            ${progress
                                ? html`
                                    <div class="pf-v6-l-flex pf-m-align-items-center" style="gap: var(--pf-v6-global--spacer--sm)">
                                        <span id="${comp.name}-progress" class="progress-title-span">${progressTitle}</span>
                                        ${renderProgressBar(progress, { ariaLabelledBy: comp.name + "-progress" })}
                                    </div>`
                                : comp.summary}
                        </div>
                    </div>
                    <div class="pf-v6-c-data-list__item-action">
                        ${this.#renderActionButton(comp, progress)}
                    </div>
                </div>
            </div>`;
    }

    #renderActionButton(comp: Component, progress: JobProgress | null | undefined) {
        if (progress)
            return renderCancelButton(progress);
        if (comp.installed)
            return html`<pf-v6-button variant="danger"
                @click=${() => this.#action(remove_package, comp.file!, _("Removing"), comp.id)}>
                ${_("Remove")}
            </pf-v6-button>`;
        return html`<pf-v6-button variant="secondary"
            @click=${() => this.#action(install_package, comp.pkgname, _("Installing"), comp.id)}>
            ${_("Install")}
        </pf-v6-button>`;
    }

    #renderDetail(id: string) {
        const comp = this.#metainfoDb.components[id];
        const progress = this.#progress[id];

        return html`
            <pf-v6-page id="app-page" class="application-details pf-m-no-sidebar">
                <pf-v6-page-main>
                    <nav class="pf-v6-c-breadcrumb" aria-label="breadcrumb">
                        <ol class="pf-v6-c-breadcrumb__list">
                            <li class="pf-v6-c-breadcrumb__item">
                                <a class="pf-v6-c-breadcrumb__link" href="#/">${_("Applications")}</a>
                            </li>
                            <li class="pf-v6-c-breadcrumb__item">
                                <span class="pf-v6-c-breadcrumb__item-divider">/</span>
                                ${comp ? comp.name : id}
                            </li>
                        </ol>
                    </nav>
                </pf-v6-page-main>
                <pf-v6-page-main>
                    ${comp ? this.#renderComp(comp, progress) : html`<div>${_("Unknown application")}</div>`}
                </pf-v6-page-main>
            </pf-v6-page>`;
    }

    #renderComp(comp: Component, progress: JobProgress | null | undefined) {
        let progressOrLaunch = nothing;
        if (progress)
            progressOrLaunch = renderProgressBar(progress);
        else if (comp.installed)
            progressOrLaunch = html`<pf-v6-button variant="link" @click=${() => launch(comp)}>${_("Go to application")}</pf-v6-button>`;

        return html`
            <pf-v6-card variant="plain">
                <div slot="header" class="pf-v6-l-flex pf-m-justify-content-space-between pf-m-align-items-center">
                    <div slot="title" class="pf-v6-l-flex pf-m-align-items-center" style="gap: var(--pf-v6-global--spacer--sm)">
                        <img src=${icon_url(comp.icon)} alt="" />
                        <span>${comp.summary}</span>
                    </div>
                    <div>
                        ${progressOrLaunch}
                        ${this.#renderActionButton(comp, progress)}
                    </div>
                </div>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${comp.urls.map(url => url.type === 'homepage'
                        ? html`<a href=${url.link} target="_blank" rel="noopener noreferrer">
                            <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon>
                            ${_("View project website")}
                        </a>`
                        : nothing)}
                    <div class="app-description">
                        ${this.#renderDescription(comp.description)}
                    </div>
                    ${comp.screenshots.length ? html`
                        <div class="text-center">
                            ${comp.screenshots.map(s => html`<img class="app-screenshot" alt="" src=${s.full} />`)}
                        </div>
                    ` : nothing}
                </div>
            </pf-v6-card>`;
    }

    #renderDescription(description: any) {
        if (!description)
            return html`<p>${_("No description provided.")}</p>`;

        return description.map((paragraph: any) => {
            if (paragraph.tag === 'ul')
                return html`<ul>${paragraph.items.map((item: string) => html`<li>${item}</li>`)}</ul>`;
            if (paragraph.tag === 'ol')
                return html`<ol>${paragraph.items.map((item: string) => html`<li>${item}</li>`)}</ol>`;
            return html`<p>${paragraph}</p>`;
        });
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'apps-page': AppsPage;
    }
}
