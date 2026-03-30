/*
 * Copyright (C) 2024 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { EmitterController, EventController, LoggedInUserController } from "hooks";
import '../lib/dialogs.js';

import './topnav.js';
import './nav.js';
import './hosts.js';
import './hosts_dialog.js';
import './frames.js';
import './failures.js';

import { ShellState } from "./state";
import { IdleTimeoutState } from "./idle.js";
import { HostModalState } from "./hosts_dialog.js";
import { connect_host } from "./hosts_dialog.js";

import 'cockpit-dark-theme'; // once per page

import '../lib/patternfly/patternfly-6-cockpit.scss';
import "./shell.scss";

const _ = cockpit.gettext;

@customElement('cockpit-shell')
export class CockpitShell extends LitElement {
    @state() accessor #ready = false;

    #state = new ShellState();
    #idleState = new IdleTimeoutState();
    #hostModalState = HostModalState();
    #user = new LoggedInUserController(this);

    // Re-render when these emit events
    #stateUpdated = new EmitterController(this, () => this.#state, "update");
    #idleUpdated = new EmitterController(this, () => this.#idleState, "update");
    #hostModalChanged = new EventController(this, () => this.#hostModalState, "changed");

    #connectCleanup: (() => void) | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#connectCleanup = this.#state.on("connect", () => {
            connect_host(this.#hostModalState, this.#state, this.#state.current_machine);
        });
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        this.#connectCleanup?.();
    }

    override render() {
        const current_user = this.#user.value?.name || "";
        const {
            ready, problem, config,
            current_machine, current_manifest_item,
        } = this.#state;

        if (problem && !ready)
            return html`<cockpit-early-failure></cockpit-early-failure>`;

        if (!ready)
            return nothing;

        cockpit.assert(current_machine && current_manifest_item);

        const title_parts = [];
        if (current_manifest_item.label)
            title_parts.push(current_manifest_item.label);
        title_parts.push((current_machine.user || current_user) + "@" + current_machine.label);
        document.title = title_parts.join(" - ");

        if (this.#idleState.final_countdown)
            document.title = "(" + this.#idleState.final_countdown + ") " + document.title;

        document.documentElement.lang = config.language;
        if (config.language_direction)
            document.documentElement.dir = config.language_direction;

        const hasProblem = !!problem;
        const notConnected = current_machine.state != "connected";
        const hostAccentStyle = current_machine.address == "localhost"
            ? ""
            : `--ct-color-host-accent: ${current_machine.color}`;

        return html`
            <div id="main" class="page" style=${hostAccentStyle}>
                <pf-v6-skip-to-content href="#content"
                    @click=${(ev: Event) => {
                        const el = document.getElementById("content");
                        el?.focus();
                        el?.scrollIntoView();
                        ev.preventDefault();
                    }}>
                    ${_("Skip to content")}
                </pf-v6-skip-to-content>
                <pf-v6-skip-to-content href="#hosts-sel"
                    @click=${(ev: Event) => {
                        const el = document.getElementById("hosts-sel");
                        el?.focus();
                        el?.scrollIntoView();
                        ev.preventDefault();
                    }}>
                    ${_("Skip main navigation")}
                </pf-v6-skip-to-content>

                <div id="sidebar-toggle" class="pf-v6-c-select pf-m-dark sidebar-toggle">
                    <cockpit-sidebar-toggle></cockpit-sidebar-toggle>
                </div>

                <div id="nav-system" class="area-ct-subnav nav-system-menu sidebar interact">
                    <nav id="host-apps" class="host-apps">
                        <cockpit-page-nav .state=${this.#state}></cockpit-page-nav>
                    </nav>
                </div>

                <nav id="hosts-sel" class="navbar navbar-default navbar-pf navbar-pf-vertical" tabindex="-1">
                    ${config.host_switcher_enabled
                        ? html`<cockpit-hosts .state=${this.#state}
                                              .hostModalState=${this.#hostModalState}
                                              selector="nav-hosts">
                               </cockpit-hosts>`
                        : html`<cockpit-current-host .currentUser=${current_user}
                                                     .machine=${current_machine}>
                               </cockpit-current-host>`
                    }
                </nav>

                <div id="nav-hosts" class="area-ct-subnav nav-hosts-menu sidebar"></div>

                <div id="topnav" class="header">
                    <cockpit-topnav .state=${this.#state}></cockpit-topnav>
                </div>

                <cockpit-frames ?hidden=${hasProblem || notConnected}
                                .state=${this.#state}
                                .idleState=${this.#idleState}>
                </cockpit-frames>

                ${(hasProblem || notConnected) ? html`
                    <div id="failure-content" class="area-ct-content" role="main" tabindex="-1">
                        ${hasProblem
                            ? html`<cockpit-disconnected .problem=${problem}></cockpit-disconnected>`
                            : html`<cockpit-machine-troubleshoot
                                        .machine=${current_machine}
                                        @troubleshoot=${() => connect_host(this.#hostModalState, this.#state, current_machine)}>
                                   </cockpit-machine-troubleshoot>`
                        }
                    </div>
                ` : nothing}

                <cockpit-final-countdown-modal .state=${this.#idleState}>
                </cockpit-final-countdown-modal>
                <cockpit-host-modal .state=${this.#hostModalState}
                                    .machines=${this.#state.machines}>
                </cockpit-host-modal>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-shell': CockpitShell;
    }
}

interface ShellWindow extends Window {
    features?: object;
}

function init() {
    cockpit.translate();

    window.name = "cockpit1";

    (window as ShellWindow).features = {
        navbar_is_for_current_machine: true
    };

    function follow(arg: unknown) {
        if (arguments.length == 1 && arg && typeof arg == "object" && "then" in arg && typeof arg.then == "function") {
            arg.then(function(...args: unknown[]) { console.log(...args) },
                     function(...args: unknown[]) { console.error(...args) });
            if ("stream" in arg && typeof arg.stream == "function")
                arg.stream(function(...args: unknown[]) { console.log(...args) });
        }
    }

    let zz_value: unknown;

    Object.defineProperties(window, {
        cockpit: { value: cockpit },
        zz: {
            get: function() { return zz_value },
            set: function(val) { zz_value = val; follow(val) }
        }
    });

    const shell = document.getElementById("shell")!;
    shell.innerHTML = '<cockpit-dialogs><cockpit-shell></cockpit-shell></cockpit-dialogs>';
}

document.addEventListener("DOMContentLoaded", init);
