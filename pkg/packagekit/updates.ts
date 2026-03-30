/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills'; // once per application
import 'cockpit-dark-theme'; // once per page

import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import "cockpit-components-empty-state.ts";
import "cockpit-components-table.ts";
import "cockpit-components-inline-notification.ts";
import "cockpit-components-shutdown.ts";
import "dialogs.ts";

import { AutoUpdates, getBackend } from "./autoupdates.ts";
import { KpatchSettings, KpatchStatus } from "./kpatch.ts";
import { History, PackageList } from "./history.ts";
import { page_status } from "notifications";
import { Remarkable } from "remarkable";

import { superuser } from 'superuser';
import * as PK from "packagekit.js";
import * as python from "python.js";
import * as timeformat from "timeformat";

import { debug, watchRedHatSubscription } from './utils';
import { read_os_release } from "os-release.js";
import callTracerScript from './callTracer.py';

import "./updates.scss";
import { Severity } from '_internal/packagemanager-abstract';
import { getPackageManager } from 'packagemanager';

const _ = cockpit.gettext;

const STATE_HEADINGS: Record<string, string> = {};
const PK_STATUS_STRINGS: Record<number, string> = {};
const PK_STATUS_LOG_STRINGS: Record<number, string> = {};

const UPDATES = { ALL: 0, SECURITY: 1, KPATCHES: 2 };

function initStrings() {
    STATE_HEADINGS.loading = _("Loading available updates, please wait...");
    STATE_HEADINGS.locked = _("Some other program is currently using the package manager, please wait...");
    STATE_HEADINGS.refreshing = _("Refreshing package information");
    STATE_HEADINGS.uptodate = _("System is up to date");
    STATE_HEADINGS.applying = _("Applying updates");
    STATE_HEADINGS.updateError = _("Applying updates failed");
    STATE_HEADINGS.loadError = _("Loading available updates failed");

    PK_STATUS_STRINGS[PK.Enum.STATUS_DOWNLOAD] = _("Downloading");
    PK_STATUS_STRINGS[PK.Enum.STATUS_INSTALL] = _("Installing");
    PK_STATUS_STRINGS[PK.Enum.STATUS_UPDATE] = _("Updating");
    PK_STATUS_STRINGS[PK.Enum.STATUS_CLEANUP] = _("Setting up");
    PK_STATUS_STRINGS[PK.Enum.STATUS_SIGCHECK] = _("Verifying");

    PK_STATUS_LOG_STRINGS[PK.Enum.STATUS_DOWNLOAD] = _("Downloaded");
    PK_STATUS_LOG_STRINGS[PK.Enum.STATUS_INSTALL] = _("Installed");
    PK_STATUS_LOG_STRINGS[PK.Enum.STATUS_UPDATE] = _("Updated");
    PK_STATUS_LOG_STRINGS[PK.Enum.STATUS_CLEANUP] = _("Set up");
    PK_STATUS_LOG_STRINGS[PK.Enum.STATUS_SIGCHECK] = _("Verified");
}

function deduplicate(list: string[]) { return [...new Set(list)].sort(); }

function cleanupChangelogLine(text: string) {
    if (!text) return text;
    text = text.replace(/^[-* ]*/, "");
    text = text.replace(/^=+\s+/, "").replace(/=+\s*$/, "");
    return text.trim();
}

function shortenCockpitWsInstance(list: string[]) {
    return list.map(item => item.startsWith('cockpit-wsinstance-https') ? 'cockpit-wsinstance-https@.' : item);
}

function count_security_updates(updates: any[]) {
    let n = 0;
    for (const u of updates) if (u.severity === Severity.CRITICAL) ++n;
    return n;
}

function isKpatchPackage(name: string) { return name.startsWith("kpatch-patch"); }

function count_kpatch_updates(updates: any[]) {
    let n = 0;
    for (const u of updates) if (isKpatchPackage(u.name)) ++n;
    return n;
}

function find_highest_severity(updates: any[]) {
    let max = Severity.LOW;
    for (const u of updates) if (u.severity > max) max = u.severity;
    return max;
}

function getPageStatusSeverityIcon(severity: number) {
    if (severity == Severity.CRITICAL) return "security";
    else if (severity >= Severity.IMPORTANT) return "bug";
    else return "enhancement";
}

function getSeverityURL(urls: string[]) {
    if (!urls) return null;
    const knownLevels = ["low", "moderate", "important", "critical"];
    let highestIndex = -1;
    let highestURL: string | null = null;
    urls.forEach(value => {
        if (value.startsWith("https://access.redhat.com/security/updates/classification/#")) {
            const i = knownLevels.indexOf(value.slice(value.indexOf("#") + 1));
            if (i > highestIndex) { highestIndex = i; highestURL = value; }
        }
    });
    return highestURL;
}

function severityIconSvg(info: number, secSeverity: string | null): TemplateResult {
    let classes = "severity-icon";
    if (secSeverity)
        classes += " severity-" + secSeverity;
    if (info == Severity.CRITICAL) {
        // SecurityIcon
        return html`<svg class=${classes} aria-label=${secSeverity || _("security")} fill="currentColor" height="1em" width="1em" viewBox="0 0 448 512"><path d="M224 508c-4.6 0-9.2-1.2-13.3-3.5L24.1 399.2C9.2 390.7 0 374.8 0 357.6V157.4c0-17.3 9.3-33.2 24.3-41.7L210.7 7.5c8.2-4.7 18-4.7 26.2-.1l188.4 108.7c15 8.5 24.3 24.3 24.3 41.7v200c0 17.2-9.2 33.1-24.1 41.6l-188 105.2c-4 2.3-8.6 3.4-13.3 3.4zm-32-128h64V256h-64v124zm0-168h64V148h-64v64z"/></svg>`;
    } else if (info >= Severity.IMPORTANT) {
        // BugIcon
        return html`<svg class=${classes} aria-label=${_("bug fix")} fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M511.988 288.9c-.478 17.43-15.217 31.07-32.66 31.07H424.7c-2.27 12.04-6.01 23.5-11.09 34.18l48.33 48.33c6.25 6.25 6.25 16.38 0 22.63l-22.63 22.63c-6.25 6.25-16.38 6.25-22.63 0l-44.14-44.14c-14.75 12.68-31.95 22.61-50.87 28.76V480c0 17.67-14.33 32-32 32h-32c-17.67 0-32-14.33-32-32v-48.56c-18.92-6.15-36.12-16.08-50.87-28.76l-44.14 44.14c-6.25 6.25-16.38 6.25-22.63 0l-22.63-22.63c-6.25-6.25-6.25-16.38 0-22.63l48.33-48.33c-5.08-10.68-8.82-22.14-11.09-34.18H32.66C15.217 319.97.478 306.33 0 288.9c-.49-17.86 13.8-32.9 31.67-32.9H80c0-25.35 6.23-49.22 17.22-70.21L52.59 141.16c-6.25-6.25-6.25-16.38 0-22.63l22.63-22.63c6.25-6.25 16.38-6.25 22.63 0l40.49 40.49c8.03-4.67 16.55-8.63 25.45-11.82C171.32 101.72 192 72.08 192 40c0-22.09 17.91-40 40-40h48c22.09 0 40 17.91 40 40 0 32.08 20.68 61.72 48.21 84.57 8.9 3.19 17.42 7.15 25.45 11.82l40.49-40.49c6.25-6.25 16.38-6.25 22.63 0l22.63 22.63c6.25 6.25 6.25 16.38 0 22.63l-44.63 44.63C445.77 206.78 452 230.65 452 256h48.33c17.87 0 32.16 15.04 31.66 32.9zM256 336c44.18 0 80-35.82 80-80s-35.82-80-80-80-80 35.82-80 80 35.82 80 80 80z"/></svg>`;
    } else {
        // EnhancementIcon
        return html`<svg class=${classes} aria-label=${_("enhancement")} fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M256 8C119 8 8 119 8 256s111 248 248 248 248-111 248-248S393 8 256 8zm0 448c-110.5 0-200-89.5-200-200S145.5 56 256 56s200 89.5 200 200-89.5 200-200 200zm-32-316v116h-67c-10.7 0-16 12.9-8.5 20.5l99 99c4.7 4.7 12.3 4.7 17 0l99-99c7.5-7.5 2.2-20.5-8.5-20.5h-67V140c0-6.6-5.4-12-12-12h-40c-6.6 0-12 5.4-12 12z"/></svg>`;
    }
}

function customRemarkable() {
    const remarkable = new Remarkable();
    const orig_link_open = remarkable.renderer.rules.link_open;
    remarkable.renderer.rules.link_open = function() {
        let result = orig_link_open.apply(null, arguments);
        const parser = new DOMParser();
        const htmlDocument = parser.parseFromString(result, "text/html");
        const links = htmlDocument.getElementsByTagName("a");
        if (links.length === 1) {
            const href = links[0].getAttribute("href");
            result = `<a rel="noopener noreferrer" target="_blank" href="${href}">`;
        }
        return result;
    };
    return remarkable;
}

const formatPackageId = (packageId: string) => {
    const pfields = packageId.split(";");
    return pfields[0] + " " + pfields[1] + " (" + pfields[2] + ")";
};

interface UpdateInfo {
    id: string;
    name: string;
    arch: string;
    summary: string;
    version: string;
    description: string;
    markdown?: boolean;
    severity: number;
    bug_urls?: string[];
    cve_urls?: string[];
    vendor_urls?: string[];
}

interface PkgNameEntry {
    name: string;
    arch: string;
    summary: string;
}

function renderUpdateItem(remarkable: any, info: UpdateInfo, pkgNames: PkgNameEntry[], key: string) {
    // Bugs
    let bugs: TemplateResult | typeof nothing = nothing;
    if (info.bug_urls && info.bug_urls.length) {
        bugs = html`${info.bug_urls.map((url, i) => html`${i > 0 ? ', ' : ''}<a rel="noopener noreferrer" target="_blank" href=${url}>${url.match(/[0-9]+$/) || url}</a>`)}`;
    }

    // CVEs
    let cves: TemplateResult | typeof nothing = nothing;
    if (info.cve_urls && info.cve_urls.length) {
        cves = html`${info.cve_urls.map((url, i) => html`${i > 0 ? ', ' : ''}<a rel="noopener noreferrer" target="_blank" href=${url}>${url.match(/[^/=]+$/)}</a>`)}`;
    }

    // Errata
    let errata: TemplateResult | typeof nothing = nothing;
    if (info.vendor_urls) {
        const errataUrls = info.vendor_urls.filter(url => url.indexOf("/errata/") > 0);
        if (errataUrls.length) {
            errata = html`${errataUrls.map((url, i) => html`${i > 0 ? ', ' : ''}<a rel="noopener noreferrer" target="_blank" href=${url}>${url.match(/[^/=]+$/)}</a>`)}`;
        }
    }

    const secSeverityURL = getSeverityURL(info.vendor_urls ?? []);
    const secSeverity = secSeverityURL ? secSeverityURL.slice(secSeverityURL.indexOf("#") + 1) : null;
    const icon = severityIconSvg(info.severity, secSeverity);

    let type: TemplateResult;
    if (info.severity === Severity.CRITICAL) {
        type = html`
            <pf-v6-popover body=${secSeverity || _("security")}>
                <span>${icon}${(info.cve_urls && info.cve_urls.length > 0) ? info.cve_urls.length : ""}</span>
            </pf-v6-popover>`;
    } else {
        const tip = (info.severity >= Severity.IMPORTANT) ? _("bug fix") : _("enhancement");
        type = html`
            <pf-v6-popover body=${tip}>
                <span>${icon}${(bugs !== nothing && info.bug_urls) ? info.bug_urls.length : ""}</span>
            </pf-v6-popover>`;
    }

    // Package names with tooltips
    const pkgList = pkgNames.map((n, index) => html`
        <pf-v6-popover body=${n.summary + " (" + n.arch + ")"}>
            <span>${n.name}${index !== (pkgNames.length - 1) ? ", " : ""}</span>
        </pf-v6-popover>`);

    const pkgsTruncated = pkgList.slice(0, 4);
    if (pkgList.length > 4)
        pkgsTruncated.push(html`<span>...</span>`);

    if (pkgNames.some(pkg => isKpatchPackage(pkg.name)))
        pkgsTruncated.push(html` <pf-v6-badge color="blue">${_("patches")}</pf-v6-badge>`);

    let descriptionFirstLine = (info.description || "").trim();
    if (descriptionFirstLine.indexOf("\n") >= 0)
        descriptionFirstLine = descriptionFirstLine.slice(0, descriptionFirstLine.indexOf("\n"));
    descriptionFirstLine = cleanupChangelogLine(descriptionFirstLine);

    let descriptionFirstLineHtml: TemplateResult | string;
    let description: TemplateResult;
    if (info.markdown) {
        descriptionFirstLineHtml = html`<span .innerHTML=${remarkable.render(descriptionFirstLine)}></span>`;
        description = html`<div .innerHTML=${remarkable.render(info.description)}></div>`;
    } else {
        descriptionFirstLineHtml = descriptionFirstLine;
        description = html`<div class="changelog">${info.description}</div>`;
    }

    const expandedContent = html`
        <div class="pf-v6-l-flex" style="justify-content: space-between">
            <dl class="pf-v6-c-description-list">
                <div class="pf-v6-c-description-list__group">
                    <dt class="pf-v6-c-description-list__term">${_("Packages")}</dt>
                    <dd class="pf-v6-c-description-list__description">${pkgList}</dd>
                </div>
                ${cves !== nothing ? html`
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("CVE")}</dt>
                        <dd class="pf-v6-c-description-list__description">${cves}</dd>
                    </div>` : nothing}
                ${secSeverityURL ? html`
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Severity")}</dt>
                        <dd class="pf-v6-c-description-list__description severity">
                            <a rel="noopener noreferrer" target="_blank" href=${secSeverityURL}>${secSeverity}</a>
                        </dd>
                    </div>` : nothing}
                ${errata !== nothing ? html`
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Errata")}</dt>
                        <dd class="pf-v6-c-description-list__description">${errata}</dd>
                    </div>` : nothing}
                ${bugs !== nothing ? html`
                    <div class="pf-v6-c-description-list__group">
                        <dt class="pf-v6-c-description-list__term">${_("Bugs")}</dt>
                        <dd class="pf-v6-c-description-list__description">${bugs}</dd>
                    </div>` : nothing}
            </dl>
            <div>${description}</div>
        </div>`;

    return {
        columns: [
            { title: html`${pkgsTruncated}` },
            { title: html`<span class="pf-v6-c-table__text pf-m-truncate">${info.version}</span>`, props: { className: "version" } },
            { title: html`<span class="pf-v6-c-table__text pf-m-nowrap">${type}</span>`, props: { className: "type" } },
            { title: descriptionFirstLineHtml, props: { className: "changelog" } },
        ],
        props: {
            key,
            className: info.severity === Severity.CRITICAL ? "error" : "",
        },
        hasPadding: true,
        expandedContent,
    };
}

function renderUpdatesList(updates: any[]) {
    const remarkable = customRemarkable();
    const combined_updates: any[] = [];

    // Group packages with the same version and changelog
    const sameUpdate: Record<string, string> = {};
    const packageNames: Record<string, PkgNameEntry[]> = {};
    for (const u of updates) {
        const hash = u.version + u.description;
        const seenId = sameUpdate[hash];
        if (seenId) {
            packageNames[seenId].push({ name: u.name, arch: u.arch, summary: u.summary });
        } else {
            sameUpdate[hash] = u.id;
            packageNames[u.id] = [{ name: u.name, arch: u.arch, summary: u.summary }];
            combined_updates.push(u);
        }
    }

    // sort security first
    combined_updates.sort((a, b) => {
        if (a.severity === Severity.CRITICAL && b.severity !== Severity.CRITICAL) return -1;
        if (a.severity !== Severity.CRITICAL && b.severity === Severity.CRITICAL) return 1;
        return a.name.localeCompare(b.name);
    });

    const rows = combined_updates.map(update =>
        renderUpdateItem(remarkable, update, packageNames[update.id].sort((a, b) => a.name > b.name ? 1 : -1), update.id));

    return html`
        <cockpit-listing-table aria-label=${_("Available updates")}
            .gridBreakPoint=${true}
            .columns=${[
                { title: _("Name"), props: { width: 40 } },
                { title: _("Version"), props: { width: 15 } },
                { title: _("Severity"), props: { width: 15 } },
                { title: _("Details"), props: { width: 30 } },
            ]}
            .rows=${rows}>
        </cockpit-listing-table>`;
}

function renderTwoColumnContent(list: string[], flexClassName?: string) {
    const half = Math.round(list.length / 2);
    const col1 = list.slice(0, half);
    const col2 = list.slice(half);
    return html`
        <div class="pf-v6-l-flex ${flexClassName || ''}">
            <div style="flex: 1">
                <ul>${col1.map(item => html`<li>${item}</li>`)}</ul>
            </div>
            ${col2.length > 0 ? html`
                <div style="flex: 1">
                    <ul>${col2.map(item => html`<li>${item}</li>`)}</ul>
                </div>` : nothing}
        </div>`;
}

// Redo icon SVG (fa-redo)
const redoIconSvg = html`<svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M500.33 0h-47.41a12 12 0 00-12 12.57l4 82.76A247.42 247.42 0 00256 8C119.34 8 7.9 119.53 8 256.19 8.1 393.07 119.1 504 256 504a247.1 247.1 0 00166.18-63.91 12 12 0 00.48-17.43l-34-34a12 12 0 00-16.38-.55A176 176 0 1180 256c0-97 78.95-176 176-176a175.45 175.45 0 01126.93 54.25l-89.76-4.28A12 12 0 00281 142v47.41a12 12 0 0012 12h200a12 12 0 0012-12V12a12 12 0 00-4.67-9.5A12 12 0 00500.33 0z"/></svg>`;

// RebootingIcon SVG
const rebootingIconSvg = html`<svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M370.72 133.28C339.458 104.008 298.888 87.962 256.845 88c-77.458.068-144.328 53.178-162.791 126.85-1.344 5.363-6.122 9.15-11.651 9.15H24.103C11.193 224 .754 213.125 2.937 200.397 22.371 92.141 122.028 8 237.82 8 293.437 8 344.5 27.582 384.53 59.472L425.37 18.63c21.896-21.896 59.376-6.372 59.376 24.628V192c0 13.255-10.745 24-24 24h-148.75c-31 0-46.52-37.48-24.63-59.47l83.33-83.33zM32 256l148.75-.25c31 0 46.52 37.48 24.63 59.47l-83.33 83.33C152.542 427.992 193.112 444.038 235.155 444c77.458-.068 144.328-53.178 162.791-126.85 1.344-5.363 6.122-9.15 11.651-9.15H467.897c12.91 0 23.349 10.875 21.166 23.603C469.629 439.859 369.972 524 254.18 524 198.563 524 147.5 504.418 107.47 472.528L66.63 513.37C44.734 535.266 7.254 519.742 7.254 488.742V280c0-13.255 10.745-24 24-24z"/></svg>`;

// ProcessAutomationIcon SVG
const processAutomationIconSvg = html`<svg fill="currentColor" height="1em" width="1em" viewBox="0 0 512 512"><path d="M176 48a16 16 0 00-16-16H48a16 16 0 00-16 16v112a16 16 0 0016 16h112a16 16 0 0016-16V48zm0 256a16 16 0 00-16-16H48a16 16 0 00-16 16v112a16 16 0 0016 16h112a16 16 0 0016-16V304zm192-192a16 16 0 00-16-16H240a16 16 0 00-16 16v80a16 16 0 0016 16h112a16 16 0 0016-16v-80zm0 208a16 16 0 00-16-16H240a16 16 0 00-16 16v80a16 16 0 0016 16h112a16 16 0 0016-16v-80zm128-192a16 16 0 00-16-16H368a16 16 0 00-16 16v80a16 16 0 0016 16h112a16 16 0 0016-16v-80zm0 208a16 16 0 00-16-16H368a16 16 0 00-16 16v80a16 16 0 0016 16h112a16 16 0 0016-16v-80z"/></svg>`;

// CheckIcon SVG
const checkIconSvg = html`<svg fill="green" height="1em" width="1em" viewBox="0 0 512 512"><path d="M173.898 439.404l-166.4-166.4c-9.997-9.997-9.997-26.206 0-36.204l36.203-36.204c9.997-9.998 26.207-9.998 36.204 0L192 312.69 432.095 72.596c9.997-9.997 26.207-9.997 36.204 0l36.203 36.204c9.997 9.997 9.997 26.206 0 36.204l-294.4 294.401c-9.998 9.997-26.207 9.997-36.204-.001z"/></svg>`;

// ExclamationTriangleIcon SVG
const exclamationTriangleIconSvg = html`<svg class="ct-icon-exclamation-triangle cockpit-update-warning-icon" fill="currentColor" height="1em" width="1em" viewBox="0 0 576 512"><path d="M569.517 440.013C587.975 472.007 564.806 512 527.94 512H48.054c-36.937 0-59.999-40.055-41.577-71.987L246.423 23.985c18.467-32.009 64.72-31.951 83.154 0l239.94 416.028zM288 354c-25.405 0-46 20.595-46 46s20.595 46 46 46 46-20.595 46-46-20.595-46-46-46zm-43.673-165.346l7.418 136c.347 6.364 5.609 11.346 11.982 11.346h48.546c6.373 0 11.635-4.982 11.982-11.346l7.418-136c.375-6.874-5.098-12.654-11.982-12.654h-63.383c-6.884 0-12.356 5.78-11.981 12.654z"/></svg>`;

/* ===== OsUpdates main component ===== */

@customElement('pk-updates-page')
export class PkUpdatesPage extends LitElement {
    @state() accessor #state = "loading";
    @state() accessor #errorMessages: string[] = [];
    @state() accessor #updates: any[] = [];
    @state() accessor #timeSinceRefresh: number | null = null;
    @state() accessor #loadPercent: number | null = null;
    @state() accessor #cockpitUpdate = false;
    @state() accessor #haveOsRepo: boolean | null = null;
    @state() accessor #applyTransaction: string | null = null;
    @state() accessor #applyTransactionProps: any = {};
    @state() accessor #applyActions: { status: number, packageId: string }[] = [];
    @state() accessor #history: any[] = [];
    @state() accessor #unregistered = false;
    @state() accessor #privileged = false;
    @state() accessor #restartPackages: { daemons: string[], manual: string[], reboot: string[] } = { daemons: [], manual: [], reboot: [] };
    @state() accessor #checkRestartAvailable = false;
    @state() accessor #checkRestartRunning = false;
    @state() accessor #showRestartServicesDialog = false;
    @state() accessor #showRebootSystemDialog = false;
    @state() accessor #backend = "";
    @state() accessor #rebootAfterSuccess = false;
    @state() accessor #packageManager: any = null;
    @state() accessor #autoupdates_backend: any = null;
    @state() accessor #restartDialogError: string | undefined = undefined;
    @state() accessor #restartDialogErrorDetail: string | undefined = undefined;
    @state() accessor #restartInProgress = false;

    #mounted = false;

    override createRenderRoot() { return this; }

    override async connectedCallback() {
        super.connectedCallback();
        this.#mounted = true;
        this.#checkNeedsRestart();

        superuser.addEventListener("changed", this.#handleSuperUserChange);

        // HACK: force usage of PackageKit backend
        const packageManager = await getPackageManager(true);
        const backend = await packageManager.get_backend();
        this.#packageManager = packageManager;
        this.#backend = backend;

        getBackend(backend).then(b => { this.#autoupdates_backend = b; });

        PK.call("/org/freedesktop/PackageKit", "org.freedesktop.PackageKit", "GetTransactionList", [])
            .then(([transactions]: [string[]]) => {
                if (!this.#mounted) return;
                const promises = transactions.map((t: string) => PK.call(t, "org.freedesktop.DBus.Properties", "Get", [PK.transactionInterface, "Role"]));
                Promise.all(promises)
                    .then((roles: any[]) => {
                        for (let idx = 0; idx < roles.length; ++idx) {
                            if (roles[idx][0].v === PK.Enum.ROLE_UPDATE_PACKAGES) {
                                this.#watchUpdates(transactions[idx]);
                                return;
                            }
                        }
                        this.#initialLoadOrRefresh();
                    })
                    .catch((ex: any) => {
                        console.warn("GetTransactionList: failed to read PackageKit transaction roles:", ex.message);
                        this.#initialLoadOrRefresh();
                    });
            })
            .catch((ex: any) => this.#handleLoadError(ex));
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#mounted = false;
        superuser.removeEventListener("changed", this.#handleSuperUserChange);
    }

    #handleSuperUserChange = () => {
        this.#privileged = superuser.allowed;
        if (superuser.allowed && this.#state.indexOf("Error") >= 0)
            this.#loadUpdates();
    };

    #checkNeedsRestart() {
        this.#checkRestartRunning = true;
        return python.spawn(callTracerScript, undefined, { err: "message", superuser: "require" })
            .then((output: string) => {
                debug("tracer succeeded, output:", output);
                const restartPackages = JSON.parse(output);
                restartPackages.reboot = deduplicate(shortenCockpitWsInstance(restartPackages.reboot));
                restartPackages.daemons = deduplicate(shortenCockpitWsInstance(restartPackages.daemons));
                restartPackages.manual = deduplicate(shortenCockpitWsInstance(restartPackages.manual));
                debug("tracer parsed restartPackages:", JSON.stringify(restartPackages));
                this.#checkRestartAvailable = true;
                this.#checkRestartRunning = false;
                this.#restartPackages = restartPackages;
            })
            .catch((exception: any, data?: any) => {
                if (exception.message?.includes("ModuleNotFoundError") || exception.message?.includes("UnsupportedDistribution")) {
                    debug('tracer not installed:', JSON.stringify(exception), "trying dnf needs-restarting");
                    return this.#checkDnfNeedsRestarting();
                }
                if (exception.problem !== "access-denied" && exception.problem !== "authentication-failed" && exception.problem !== "terminated")
                    console.error(`Tracer failed: "${JSON.stringify(exception)}", data: "${JSON.stringify(data)}"`);
                else
                    debug('tracer failed for uninteresting reason:', JSON.stringify(exception));
                this.#checkRestartAvailable = false;
                this.#checkRestartRunning = false;
                this.#restartPackages = { reboot: [], daemons: [], manual: [] };
            });
    }

    #checkDnfNeedsRestarting() {
        const restartPackages = { reboot: [] as string[], daemons: [] as string[], manual: [] as string[] };
        return cockpit.spawn(["dnf", "needs-restarting", "--exclude-services"], { err: "message", superuser: "require" })
            .then((outManual: string) => {
                debug("dnf needs-restarting --exclude-services succeeded:", outManual);
                outManual.trim().split("\n")
                    .filter((line: string) => line.match(/^\d+ : /))
                    .forEach((line: string) => !line || restartPackages.manual.push(line));

                return Promise.allSettled([
                    cockpit.spawn(["dnf", "needs-restarting", "--services"], { err: "message", superuser: "require" }),
                    cockpit.script("! dnf needs-restarting --reboothint", undefined, { err: "message", superuser: "require" }),
                ]).then(([serviceResult, rebootResult]: any[]) => {
                    if (serviceResult.status == 'fulfilled') {
                        debug("dnf needs-restarting --services succeeded:", serviceResult.value);
                        serviceResult.value.trim().split("\n")
                            .filter((line: string) => line.endsWith(".service"))
                            .forEach((line: string) => restartPackages.daemons.push(line));
                    } else {
                        console.error("dnf needs-restarting --services failed:", JSON.stringify(serviceResult.reason));
                    }
                    if (rebootResult.status == 'fulfilled') {
                        debug("dnf needs-restarting --reboothint exited nonzero, wants reboot:", rebootResult.value);
                        rebootResult.value.split("\n").forEach((line: string) => {
                            if (line.startsWith("  * ")) restartPackages.reboot.push(line.substring(4));
                        });
                    } else {
                        debug("dnf needs-restarting --reboothint exited zero, no reboot");
                    }
                    debug("dnf needs-restarting parsed packages:", JSON.stringify(restartPackages));
                    this.#checkRestartAvailable = true;
                    this.#checkRestartRunning = false;
                    this.#restartPackages = restartPackages;
                });
            })
            .catch((ex: any) => {
                if (ex.problem !== "not-found" && !ex.message?.includes("usage:") && ex.problem !== "access-denied" && ex.problem !== "authentication-failed" && ex.problem !== "terminated")
                    console.error("dnf needs-restarting failed:", ex.toString());
                this.#checkRestartAvailable = false;
                this.#checkRestartRunning = false;
                this.#restartPackages = restartPackages;
            });
    }

    #handleLoadError(ex: any) {
        console.warn("loading available updates failed:", JSON.stringify(ex));
        if (!this.#mounted) return;
        if (ex.problem === "not-found" || ex.name?.includes("DBus.Error.ServiceUnknown"))
            ex = _("PackageKit is not installed");
        this.#errorMessages = [...this.#errorMessages, ex.detail || ex.message || ex];
        this.#state = "loadError";
    }

    #loadUpdates() {
        let cockpitUpdate = false;
        this.#state = "loading";

        this.#packageManager.is_available(["coreutils"])
            .then((have_coreutils: boolean) => { this.#haveOsRepo = have_coreutils; },
                (ex: any) => console.warn("Resolving coreutils failed:", JSON.stringify(ex)))
            .then(() => this.#packageManager.get_updates(true, null).then((updates: any[]) => {
                debug("GetUpdates result:", updates);
                if (updates.length) {
                    for (const update of updates) {
                        if (update.name === 'cockpit-ws') {
                            cockpitUpdate = true;
                        } else if (update.name === 'cockpit' && this.#backend === "alpm") {
                            cockpitUpdate = true;
                        }
                    }
                    this.#updates = updates;
                    this.#cockpitUpdate = cockpitUpdate;
                    this.#state = "available";
                } else {
                    this.#updates = [];
                    this.#state = "uptodate";
                }
                this.#loadHistory();
            }))
            .catch((ex: any) => this.#handleLoadError(ex));
    }

    async #loadHistory() {
        try {
            const history = await this.#packageManager.get_history();
            this.#history = history;
        } catch (exc) {
            console.warn("Failed to load old transactions (history):", exc);
        }
    }

    #initialLoadOrRefresh() {
        watchRedHatSubscription(registered => { this.#unregistered = !registered; });
        cockpit.addEventListener("visibilitychange", () => {
            if (!cockpit.hidden) this.#loadOrRefresh(false);
        });
        if (!cockpit.hidden) this.#loadOrRefresh(true);
        else this.#loadUpdates();
    }

    async #loadOrRefresh(always_load: boolean) {
        try {
            const seconds = await this.#packageManager.get_last_refresh_time();
            this.#timeSinceRefresh = seconds;
            if (seconds >= 24 * 3600 || seconds < 0) this.#handleRefresh();
            else if (always_load) this.#loadUpdates();
        } catch (exc: any) {
            this.#handleLoadError(exc);
        }
    }

    #watchUpdates(transactionPath: string) {
        this.#state = "applying";
        this.#applyTransaction = transactionPath;
        this.#applyTransactionProps = {};
        this.#applyActions = [];

        return PK.watchTransaction(transactionPath,
            {
                ErrorCode: (_code: number, details: string) => { this.#errorMessages = [...this.#errorMessages, details]; },
                Finished: (exit: number) => {
                    this.#applyTransaction = null;
                    this.#applyTransactionProps = {};
                    this.#applyActions = [];

                    if (exit === PK.Enum.EXIT_SUCCESS) {
                        this.#state = "loading";
                        this.#loadPercent = null;
                        this.#loadHistory().then(() => {
                            if (this.#checkRestartAvailable) {
                                this.#checkNeedsRestart().finally(() => { this.#state = "updateSuccess"; });
                            } else {
                                this.#state = "updateSuccess";
                                this.#loadPercent = null;
                            }
                        });
                    } else if (exit === PK.Enum.EXIT_CANCELLED) {
                        if (this.#checkRestartAvailable) {
                            this.#state = "loading";
                            this.#loadPercent = null;
                            this.#checkNeedsRestart();
                        }
                        this.#loadUpdates();
                    } else {
                        if (exit !== PK.Enum.EXIT_FAILED)
                            this.#errorMessages = [...this.#errorMessages, cockpit.format(_("PackageKit reported error code $0"), exit)];
                        this.#state = "updateError";
                    }
                },
                RequireRestart: (type: number, packageId: string) => console.log("update RequireRestart", type, packageId),
                Package: (status: number, packageId: string) => {
                    this.#applyActions = [...this.#applyActions, { status, packageId }];
                },
            },
            (notify: any) => {
                this.#applyTransactionProps = { ...this.#applyTransactionProps, ...notify };
            }
        ).catch((ex: any) => {
            this.#errorMessages = [...this.#errorMessages, ex];
            this.#state = "updateError";
        });
    }

    #applyUpdates(type: number) {
        let updates = [...this.#updates];
        if (type === UPDATES.SECURITY)
            updates = updates.filter(u => u.severity === Severity.CRITICAL);
        if (type === UPDATES.KPATCHES)
            updates = updates.filter(u => isKpatchPackage(u.name));

        PK.transaction()
            .then((transactionPath: string) => {
                this.#watchUpdates(transactionPath)
                    ?.then(() => {
                        PK.update_packages(updates, null, transactionPath)
                            .catch((ex: any) => {
                                if (this.#errorMessages.length === 0)
                                    this.#errorMessages = [...this.#errorMessages, ex.message];
                                this.#state = "updateError";
                            });
                    });
            })
            .catch((ex: any) => {
                this.#errorMessages = [...this.#errorMessages, ex.message];
                this.#state = "updateError";
            });
    }

    #handleRefresh() {
        this.#state = "refreshing";
        this.#loadPercent = null;
        this.#packageManager.refresh(true, (data: any) => { this.#loadPercent = data.percentage; })
            .then(() => {
                if (!this.#mounted) return;
                this.#timeSinceRefresh = 0;
                this.#loadUpdates();
            })
            .catch((ex: any) => this.#handleLoadError(ex));
    }

    #renderUpdatesStatus() {
        const updates = this.#updates;
        const numUpdates = updates.length;
        const numSecurity = count_security_updates(updates);
        const numRestartServices = this.#restartPackages.daemons.length;
        const numManualSoftware = this.#restartPackages.manual.length;
        const numRebootPackages = this.#restartPackages.reboot.length;
        const highestSeverity = numUpdates > 0 ? find_highest_severity(updates) : Severity.LOW;

        let lastChecked: string | null = null;
        if (this.#timeSinceRefresh !== null && this.#timeSinceRefresh !== 2 ** 32 - 1)
            lastChecked = cockpit.format(_("Last checked: $0"), timeformat.distanceToNow(new Date().valueOf() - this.#timeSinceRefresh * 1000));

        const notifications: { id: string, stateStr: string, icon: TemplateResult, secondary: TemplateResult | typeof nothing }[] = [];

        if (numUpdates > 0) {
            if (numUpdates == numSecurity) {
                const stateStr = cockpit.ngettext("$0 security fix available", "$0 security fixes available", numSecurity);
                notifications.push({
                    id: "security-updates-available",
                    stateStr: cockpit.format(stateStr, numSecurity),
                    icon: severityIconSvg(highestSeverity, null),
                    secondary: lastChecked ? html`<small id="last-checked">${lastChecked}</small>` : nothing,
                });
            } else {
                let stateStr = cockpit.ngettext("$0 update available", "$0 updates available", numUpdates);
                if (numSecurity > 0)
                    stateStr += cockpit.ngettext(", including $1 security fix", ", including $1 security fixes", numSecurity);
                notifications.push({
                    id: "updates-available",
                    stateStr: cockpit.format(stateStr, numUpdates, numSecurity),
                    icon: severityIconSvg(highestSeverity, null),
                    secondary: lastChecked ? html`<small id="last-checked">${lastChecked}</small>` : nothing,
                });
            }
        } else if (!numRestartServices && !numRebootPackages && !numManualSoftware) {
            notifications.push({
                id: "system-up-to-date",
                stateStr: STATE_HEADINGS.uptodate,
                icon: checkIconSvg,
                secondary: lastChecked ? html`<small id="last-checked">${lastChecked}</small>` : nothing,
            });
        }

        if (numRebootPackages > 0) {
            const stateStr = cockpit.ngettext("$0 package needs a system reboot", "$0 packages need a system reboot", numRebootPackages);
            notifications.push({
                id: "packages-need-reboot",
                stateStr: cockpit.format(stateStr, numRebootPackages),
                icon: rebootingIconSvg,
                secondary: html`<pf-v6-button variant="danger" @click=${() => { this.#showRebootSystemDialog = true; }}>${_("Reboot system...")}</pf-v6-button>`,
            });
        }

        if (numRestartServices > 0) {
            const stateStr = cockpit.ngettext("$0 service needs to be restarted", "$0 services need to be restarted", numRestartServices);
            notifications.push({
                id: "services-need-restart",
                stateStr: cockpit.format(stateStr, numRestartServices),
                icon: processAutomationIconSvg,
                secondary: html`<pf-v6-button variant="primary" @click=${() => { this.#showRestartServicesDialog = true; }}>${_("Restart services...")}</pf-v6-button>`,
            });
        }

        if (numManualSoftware > 0) {
            notifications.push({
                id: "processes-need-restart",
                stateStr: _("Some software needs to be restarted manually"),
                icon: processAutomationIconSvg,
                secondary: html`<small>${this.#restartPackages.manual.join(", ")}</small>`,
            });
        }

        return html`
            <div class="pf-v6-l-stack" style="--pf-v6-l-stack--m-gutter--Gap: var(--pf-v6-global--spacer--md)">
                ${notifications.map(n => html`
                    <div class="pf-v6-l-flex" style="flex-wrap: nowrap" id=${n.id}>
                        <div>${n.icon}</div>
                        <div>
                            <div class="pf-v6-l-stack">
                                <p>${n.stateStr}</p>
                                ${n.secondary}
                            </div>
                        </div>
                    </div>`)}
            </div>`;
    }

    #renderContent(): TemplateResult | typeof nothing {
        if (this.#unregistered && this.#haveOsRepo === false) {
            page_status.set_own({ type: "warning", title: _("Not registered"), details: { link: "subscriptions" } });
            return html`
                <cockpit-empty-state title=${_("This system is not registered")} icon="exclamation-circle">
                    <p>${_("To get software updates, this system needs to be registered with Red Hat, either using the Red Hat Customer Portal or a local subscription server.")}</p>
                    <pf-v6-button slot="actions" @click=${() => cockpit.jump("/subscriptions", cockpit.transport.host)}>${_("Register...")}</pf-v6-button>
                </cockpit-empty-state>`;
        }

        switch (this.#state) {
        case "loading":
        case "refreshing":
        case "locked":
            page_status.set_own({ type: null, title: _("Checking for package updates..."), details: { link: false, pficon: "spinner" } });
            if (this.#loadPercent) {
                return html`
                    <div class="pf-v6-c-progress">
                        <div class="pf-v6-c-progress__description">${STATE_HEADINGS[this.#state]}</div>
                        <div class="pf-v6-c-progress__bar" role="progressbar" aria-valuenow=${this.#loadPercent} aria-valuemin="0" aria-valuemax="100">
                            <div class="pf-v6-c-progress__indicator" style="width: ${this.#loadPercent}%"></div>
                        </div>
                    </div>`;
            } else {
                return html`
                    <cockpit-empty-state loading title=${_("Checking software status")}>
                        <p>${STATE_HEADINGS[this.#state]}</p>
                    </cockpit-empty-state>`;
            }

        case "available": {
            const num_updates = this.#updates.length;
            const num_security_updates = count_security_updates(this.#updates);
            const num_kpatches = count_kpatch_updates(this.#updates);
            const highest_severity = find_highest_severity(this.#updates);

            const applyAll = html`
                <pf-v6-button id=${num_updates == num_security_updates ? "install-security" : "install-all"} variant="primary"
                              @click=${() => this.#applyUpdates(UPDATES.ALL)}>
                    ${num_updates == num_security_updates ? _("Install security updates") : _("Install all updates")}
                </pf-v6-button>`;

            const applySecurity = (num_security_updates > 0 && num_updates > num_security_updates)
                ? html`<pf-v6-button id="install-security" variant="secondary" @click=${() => this.#applyUpdates(UPDATES.SECURITY)}>${_("Install security updates")}</pf-v6-button>`
                : nothing;

            const applyKpatches = num_kpatches > 0
                ? html`<pf-v6-button id="install-kpatches" variant="secondary" @click=${() => this.#applyUpdates(UPDATES.KPATCHES)}>${_("Install kpatch updates")}</pf-v6-button>`
                : nothing;

            let text: string;
            if (highest_severity == Severity.CRITICAL) text = _("Security updates available");
            else if (highest_severity >= Severity.IMPORTANT) text = _("Bug fix updates available");
            else if (highest_severity >= Severity.LOW) text = _("Enhancement updates available");
            else text = _("Updates available");

            page_status.set_own({ type: num_security_updates > 0 ? "warning" : "info", title: text, details: { pficon: getPageStatusSeverityIcon(highest_severity) } });

            return html`
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery ct-cards-grid pf-m-gutter">
                        ${this.#renderStatusCard()}
                        ${this.#renderSettingsCard()}
                        ${this.#renderAvailableUpdatesCard(applyAll, applySecurity, applyKpatches)}
                        ${this.#renderHistoryCard()}
                    </div>
                </section>
                ${this.#showRestartServicesDialog ? this.#renderRestartServicesDialog() : nothing}
                ${this.#showRebootSystemDialog ? html`<cockpit-shutdown-modal .onClose=${() => { this.#showRebootSystemDialog = false; }}></cockpit-shutdown-modal>` : nothing}`;
        }

        case "loadError":
        case "updateError":
            page_status.set_own({ type: "error", title: STATE_HEADINGS[this.#state] });
            return html`
                <div class="pf-v6-l-stack">
                    <cockpit-empty-state icon="exclamation-circle" title=${STATE_HEADINGS[this.#state]}>
                        <p>${_("Please resolve the issue and reload this page.")}</p>
                    </cockpit-empty-state>
                    <pre class="pf-v6-c-code-block pf-v6-u-mx-auto error-log"><code>${this.#errorMessages.filter((m, i) => i == 0 || m != this.#errorMessages[i - 1]).join("\n")}</code></pre>
                </div>`;

        case "applying":
            page_status.set_own(null);
            return this.#renderApplyUpdates();

        case "updateSuccess": {
            if (this.#rebootAfterSuccess) {
                this.#state = "restart";
                cockpit.spawn(["shutdown", "--reboot", "now"], { superuser: "require" });
                return nothing;
            }

            let warningTitle: string | undefined;
            if (!this.#checkRestartAvailable) {
                warningTitle = _("Reboot recommended");
            } else {
                if (this.#restartPackages.reboot.length > 0)
                    warningTitle = cockpit.ngettext("A package needs a system reboot for the updates to take effect:",
                                                    "Some packages need a system reboot for the updates to take effect:",
                                                    this.#restartPackages.reboot.length);
                else if (this.#restartPackages.daemons.length > 0)
                    warningTitle = cockpit.ngettext("A service needs to be restarted for the updates to take effect:",
                                                    "Some services need to be restarted for the updates to take effect:",
                                                    this.#restartPackages.daemons.length);
                else if (this.#restartPackages.manual.length > 0)
                    warningTitle = _("Some software needs to be restarted manually");
            }

            if (warningTitle) {
                page_status.set_own({ type: "warning", title: warningTitle });
            }

            return html`
                ${this.#renderUpdateSuccess()}
                ${this.#showRebootSystemDialog ? html`<cockpit-shutdown-modal .onClose=${() => { this.#showRebootSystemDialog = false; }}></cockpit-shutdown-modal>` : nothing}
                ${this.#showRestartServicesDialog ? this.#renderRestartServicesDialog() : nothing}`;
        }

        case "restart":
            page_status.set_own(null);
            return html`
                <cockpit-empty-state loading title=${_("Restarting")}>
                    <p>${_("Your server will close the connection soon. You can reconnect after it has restarted.")}</p>
                </cockpit-empty-state>`;

        case "uptodate":
            page_status.set_own({ title: STATE_HEADINGS[this.#state], details: { link: false, pficon: "check" } });
            return html`
                <section class="pf-v6-c-page__main-section">
                    <div class="pf-v6-l-gallery ct-cards-grid pf-m-gutter">
                        ${this.#renderStatusCard()}
                        ${this.#renderSettingsCard()}
                        ${this.#renderHistoryCard()}
                    </div>
                </section>
                ${this.#showRestartServicesDialog ? this.#renderRestartServicesDialog() : nothing}
                ${this.#showRebootSystemDialog ? html`<cockpit-shutdown-modal .onClose=${() => { this.#showRebootSystemDialog = false; }}></cockpit-shutdown-modal>` : nothing}`;

        default:
            page_status.set_own(null);
            return nothing;
        }
    }

    #renderStatusCard() {
        return html`
            <div class="pf-v6-c-card${this.#autoupdates_backend ? ' ct-card-info' : ''}" id="status">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-c-card__header-main"><div class="pf-v6-c-card__title"><h2>${_("Status")}</h2></div></div>
                    <div class="pf-v6-c-card__actions">
                        <pf-v6-popover body=${_("Check for updates")}>
                            <pf-v6-button variant="secondary" @click=${() => this.#handleRefresh()}>
                                ${redoIconSvg}
                            </pf-v6-button>
                        </pf-v6-popover>
                    </div>
                </div>
                <div class="pf-v6-c-card__body">
                    <div class="pf-v6-l-stack" style="--pf-v6-l-stack--m-gutter--Gap: var(--pf-v6-global--spacer--md)">
                        ${this.#renderUpdatesStatus()}
                        <pk-kpatch-status></pk-kpatch-status>
                    </div>
                </div>
            </div>`;
    }

    #renderSettingsCard() {
        if (!this.#autoupdates_backend) return nothing;
        return html`
            <div class="pf-v6-c-card ct-card-info" id="settings">
                <div class="pf-v6-c-card__header"><div class="pf-v6-c-card__title"><h2>${_("Settings")}</h2></div></div>
                <div class="pf-v6-c-card__body">
                    <div class="pf-v6-l-stack" style="--pf-v6-l-stack--m-gutter--Gap: var(--pf-v6-global--spacer--md)">
                        <pk-auto-updates .privileged=${this.#privileged}
                                         .packagekit_backend=${this.#backend}
                                         .initial_backend=${this.#autoupdates_backend}>
                        </pk-auto-updates>
                        ${cockpit.info.os_release?.ID === "rhel" ? html`<pk-kpatch-settings .privileged=${this.#privileged}></pk-kpatch-settings>` : nothing}
                    </div>
                </div>
            </div>`;
    }

    #renderAvailableUpdatesCard(applyAll: TemplateResult, applySecurity: TemplateResult | typeof nothing, applyKpatches: TemplateResult | typeof nothing) {
        return html`
            <div class="pf-v6-c-card" id="available-updates">
                <div class="pf-v6-c-card__header">
                    <div class="pf-v6-c-card__header-main"><div class="pf-v6-c-card__title"><h2>${_("Available updates")}</h2></div></div>
                    <div class="pf-v6-c-card__actions">
                        <div class="pk-updates--header--actions">
                            ${this.#cockpitUpdate ? html`
                                <div class="pf-v6-l-flex pf-m-inline-flex cockpit-update-warning">
                                    <div>
                                        ${exclamationTriangleIconSvg}
                                        <strong class="cockpit-update-warning-text">
                                            <span class="pf-screen-reader">${_("Danger alert:")}</span>
                                            ${_("Web Console will restart")}
                                        </strong>
                                    </div>
                                    <div>
                                        <pf-v6-popover body=${_("When the Web Console is restarted, you will no longer see progress information. However, the update process will continue in the background. Reconnect to continue watching the update process.")}>
                                            <pf-v6-button variant="link" inline>${_("More info...")}</pf-v6-button>
                                        </pf-v6-popover>
                                    </div>
                                </div>` : nothing}
                            ${applyKpatches}
                            ${applySecurity}
                            ${applyAll}
                        </div>
                    </div>
                </div>
                <div class="pf-v6-c-card__body contains-list">
                    ${renderUpdatesList(this.#updates)}
                </div>
            </div>`;
    }

    #renderHistoryCard() {
        if (this.#autoupdates_backend?.enabled || this.#history.length === 0) return nothing;
        return html`
            <div class="pf-v6-c-card" id="update-history">
                <div class="pf-v6-c-card__header"><div class="pf-v6-c-card__title"><h2>${_("Update history")}</h2></div></div>
                <div class="pf-v6-c-card__body contains-list">
                    <pk-history .packagekit=${this.#history}></pk-history>
                </div>
            </div>`;
    }

    #renderApplyUpdates() {
        const transactionProps = this.#applyTransactionProps;
        const actions = this.#applyActions;
        let percentage = transactionProps.Percentage || 0;
        if (percentage > 100) percentage = 0;

        const cancelButton = transactionProps.AllowCancel
            ? html`<pf-v6-button variant="secondary" size="sm" @click=${() => PK.call(this.#applyTransaction!, PK.transactionInterface, "Cancel", [])}>${_("Cancel")}</pf-v6-button>`
            : nothing;

        if (actions.length === 0 && percentage === 0) {
            return html`<cockpit-empty-state loading title=${_("Initializing...")}><div slot="actions">${cancelButton}</div></cockpit-empty-state>`;
        }

        const lastAction = actions[actions.length - 1];
        const curPackage = formatPackageId(lastAction?.packageId || transactionProps.LastPackage || "");
        const remain = transactionProps.RemainingTime ? timeformat.distanceToNow(new Date().valueOf() + transactionProps.RemainingTime * 1000) : null;

        return html`
            <div class="progress-main-view">
                <div class="pf-v6-l-grid pf-m-gutter">
                    <div class="pf-v6-l-grid__item pf-m-12-col">
                        <div class="progress-description pf-v6-u-display-flex">
                            <span class="pf-v6-c-spinner pf-m-md pf-m-inline" role="progressbar">
                                <span class="pf-v6-c-spinner__clipper"></span>
                                <span class="pf-v6-c-spinner__lead-ball"></span>
                                <span class="pf-v6-c-spinner__tail-ball"></span>
                            </span>
                            <strong>${PK_STATUS_STRINGS[lastAction?.status] || PK_STATUS_STRINGS[PK.Enum.STATUS_UPDATE]}</strong>
                            &nbsp; <span class="pf-v6-c-truncate">${curPackage}</span>
                        </div>
                        <div class="pf-v6-c-progress pf-m-sm pf-v6-u-mb-xs">
                            <div class="pf-v6-c-progress__description">${remain}</div>
                            <div class="pf-v6-c-progress__bar" role="progressbar" aria-valuenow=${percentage} aria-valuemin="0" aria-valuemax="100" aria-label=${remain ? _("Time remaining: ") : _("Update progress")}>
                                <div class="pf-v6-c-progress__indicator" style="width: ${percentage}%"></div>
                            </div>
                        </div>
                    </div>
                    <div class="pf-v6-l-grid__item pf-m-3-col">${cancelButton}</div>
                    <div class="pf-v6-l-grid__item pf-m-12-col">
                        <div class="pf-v6-c-switch">
                            <input class="pf-v6-c-switch__input" type="checkbox" id="reboot-after"
                                   .checked=${this.#rebootAfterSuccess}
                                   @change=${(e: any) => { this.#rebootAfterSuccess = e.target.checked; }}>
                            <label class="pf-v6-c-switch__label" for="reboot-after">${_("Reboot after completion")}</label>
                        </div>
                    </div>
                    <div class="pf-v6-l-grid__item pf-m-12-col update-log">
                        <pf-v6-expandable-section .toggleText=${_("View update log")}
                                                   @toggle=${() => {
                                                       const log = document.getElementById("update-log");
                                                       if (log) log.scrollTop = log.scrollHeight;
                                                   }}>
                            <div id="update-log" class="update-log-content">
                                <table><tbody>
                                    ${actions.slice(0, -1).map((action, i) => html`
                                        <tr><th>${PK_STATUS_LOG_STRINGS[action.status] || PK_STATUS_LOG_STRINGS[PK.Enum.STATUS_UPDATE]}</th><td>${formatPackageId(action.packageId)}</td></tr>`)}
                                </tbody></table>
                            </div>
                        </pf-v6-expandable-section>
                    </div>
                </div>
            </div>`;
    }

    #renderUpdateSuccess() {
        const reboot = this.#restartPackages.reboot;
        const restart = this.#restartPackages.daemons;
        const manual = this.#restartPackages.manual;

        if (!this.#checkRestartAvailable) {
            const pkgs = Object.keys(this.#history[0]?.packages ?? {});
            const only_kpatch = pkgs.filter(p => p.startsWith("kpatch")).length > 0 &&
                                pkgs.filter(p => !p.startsWith("kernel") && !p.startsWith("kpatch")).length == 0;
            const paragraph = only_kpatch ? null : _("Updated packages may require a reboot to take effect.");
            const actions = only_kpatch
                ? html`<pf-v6-button id="ignore" variant="primary" @click=${() => this.#loadUpdates()}>${_("Continue")}</pf-v6-button>`
                : html`
                    <pf-v6-button id="reboot-system" variant="primary" @click=${() => { this.#showRebootSystemDialog = true; }}>${_("Reboot system...")}</pf-v6-button>
                    <pf-v6-button id="ignore" variant="link" @click=${() => this.#loadUpdates()}>${_("Ignore")}</pf-v6-button>`;

            return html`
                <cockpit-empty-state icon="reboot" title=${_("Update was successful")}>
                    ${paragraph ? html`<p>${paragraph}</p>` : nothing}
                    <div slot="actions">${actions}</div>
                </cockpit-empty-state>
                ${this.#history[0]?.packages ? html`
                    <div class="flow-list-blank-slate">
                        <pf-v6-expandable-section .toggleText=${_("Package information")}>
                            <pk-package-list .packages=${this.#history[0].packages}></pk-package-list>
                        </pf-v6-expandable-section>
                    </div>` : nothing}`;
        }

        // Build entries for the success table
        const entries: any[] = [];
        if (reboot.length > 0) {
            entries.push({
                columns: [{
                    title: html`${rebootingIconSvg}<span class="update-success-table-title">${cockpit.format(cockpit.ngettext("$0 package needs a system reboot", "$0 packages need a system reboot", reboot.length), reboot.length)}</span>`,
                }],
                props: { key: "reboot", id: "reboot-row" },
                hasPadding: true,
                expandedContent: renderTwoColumnContent(reboot),
            });
        }
        if (restart.length > 0) {
            entries.push({
                columns: [{
                    title: html`${processAutomationIconSvg}<span class="update-success-table-title">${cockpit.format(cockpit.ngettext("$0 service needs to be restarted", "$0 services need to be restarted", restart.length), restart.length)}</span>`,
                }],
                props: { key: "service", id: "service-row" },
                hasPadding: true,
                expandedContent: renderTwoColumnContent(restart),
            });
        }
        if (manual.length > 0) {
            entries.push({
                columns: [{
                    title: html`${processAutomationIconSvg}<span class="update-success-table-title">${_("Some software needs to be restarted manually")}</span>`,
                }],
                props: { key: "manual", id: "manual-row" },
                hasPadding: true,
                expandedContent: renderTwoColumnContent(manual),
            });
        }

        const showReboot = reboot.length > 0 || manual.length > 0;

        return html`
            <cockpit-empty-state title=${_("Update was successful")}>
                <div slot="actions">
                    ${entries.length > 0 ? html`
                        <cockpit-listing-table aria-label=${_("Update Success Table")}
                            .columns=${[{ title: _("Info") }]}
                            .showHeader=${false}
                            class="updates-success-table"
                            .rows=${entries}>
                        </cockpit-listing-table>` : nothing}
                    <div class="update-success-actions">
                        ${showReboot ? html`<pf-v6-button id="reboot-system" variant="primary" @click=${() => { this.#showRebootSystemDialog = true; }}>${_("Reboot system...")}</pf-v6-button>` : nothing}
                        ${restart.length > 0 ? html`<pf-v6-button id="choose-service" variant=${showReboot ? "secondary" : "primary"} @click=${() => { this.#showRestartServicesDialog = true; }}>${_("Restart services...")}</pf-v6-button>` : nothing}
                        ${reboot.length > 0 || restart.length > 0 || manual.length > 0
                            ? html`<pf-v6-button id="ignore" variant="link" @click=${() => this.#loadUpdates()}>${_("Ignore")}</pf-v6-button>`
                            : html`<pf-v6-button id="ignore" variant="primary" @click=${() => this.#loadUpdates()}>${_("Continue")}</pf-v6-button>`}
                    </div>
                </div>
            </cockpit-empty-state>
            ${this.#history[0]?.packages ? html`
                <div class="flow-list-blank-slate">
                    <pf-v6-expandable-section .toggleText=${_("Package information")}>
                        <pk-package-list .packages=${this.#history[0].packages}></pk-package-list>
                    </pf-v6-expandable-section>
                </div>` : nothing}`;
    }

    #renderRestartServicesDialog() {
        let body: TemplateResult | typeof nothing = nothing;
        if (this.#checkRestartRunning) {
            body = html`
                <div class="pf-v6-l-flex" style="align-items: center; gap: var(--pf-v6-global--spacer--sm)">
                    <span class="pf-v6-c-spinner pf-m-sm" role="progressbar">
                        <span class="pf-v6-c-spinner__clipper"></span>
                        <span class="pf-v6-c-spinner__lead-ball"></span>
                        <span class="pf-v6-c-spinner__tail-ball"></span>
                    </span>
                    <p>${_("Reloading the state of remaining services")}</p>
                </div>`;
        } else if (this.#restartPackages.daemons.length > 0) {
            body = html`
                <p>${cockpit.ngettext("The following service will be restarted:", "The following services will be restarted:", this.#restartPackages.daemons.length)}</p>
                ${renderTwoColumnContent(this.#restartPackages.daemons, "restart-services-modal-body")}`;
        }

        return html`
            <pf-v6-modal id="restart-services-modal" open position="top" variant="medium"
                         @close=${() => { this.#showRestartServicesDialog = false; }}>
                <span slot="header">${_("Restart services")}</span>
                <div class="pf-v6-l-stack" style="--pf-v6-l-stack--m-gutter--Gap: var(--pf-v6-global--spacer--md)">
                    ${this.#restartDialogError ? html`<cockpit-modal-error .dialogError=${this.#restartDialogError} .dialogErrorDetail=${this.#restartDialogErrorDetail || ''}></cockpit-modal-error>` : nothing}
                    ${body}
                </div>
                ${this.#restartPackages.daemons.includes("cockpit") ? html`
                    <pf-v6-alert slot="footer" variant="warning" inline>
                        <span slot="header">${_("Web Console will restart")}</span>
                        <p>${_("When the Web Console is restarted, you will no longer see progress information. However, the update process will continue in the background. Reconnect to continue watching the update process.")}</p>
                    </pf-v6-alert>` : nothing}
                <pf-v6-button slot="footer" variant="primary"
                              ?disabled=${this.#restartInProgress}
                              @click=${() => this.#restartServices()}>
                    ${_("Restart services")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link"
                              @click=${() => { this.#showRestartServicesDialog = false; }}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }

    #restartServices() {
        const daemons = this.#restartPackages.daemons.sort((a, b) => {
            if (a.includes("cockpit") && b.includes("cockpit")) return 0;
            if (a.includes("cockpit")) return 1;
            return a.localeCompare(b);
        });
        const restarts = daemons.map(svc => cockpit.spawn(["systemctl", "restart", svc], { superuser: "required", err: "message" }));
        this.#restartInProgress = true;
        Promise.all(restarts)
            .then(() => {
                this.#restartPackages = { ...this.#restartPackages, daemons: [] };
                if (this.#state === "updateSuccess") this.#loadUpdates();
                this.#restartInProgress = false;
                this.#showRestartServicesDialog = false;
            })
            .catch((ex: any) => {
                this.#restartDialogError = _("Failed to restart service");
                this.#restartDialogErrorDetail = ex.message;
                this.#checkNeedsRestart();
            });
    }

    override render() {
        let content = this.#renderContent();
        if (!["available", "uptodate"].includes(this.#state))
            content = html`<section class="pf-v6-c-page__main-section">${content}</section>`;

        return html`<div class="pf-v6-c-page pf-m-no-sidebar">${content}</div>`;
    }
}

document.addEventListener("DOMContentLoaded", async () => {
    initStrings();

    try {
        await cockpit.init();
    } catch (exp: any) {
        /* Remove this when every beiboot scenario has Cockpit 336 */
        if (exp.problem === 'not-supported') {
            const os_release = await read_os_release();
            cockpit.info.os_release = os_release;
        }
    }
});

declare global {
    interface HTMLElementTagNameMap {
        'pk-updates-page': PkUpdatesPage;
    }
}
