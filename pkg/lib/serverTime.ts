/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing, type TemplateResult } from "lit";
import { customElement, state } from "lit/decorators.js";
import { consume } from "@lit/context";

import { show_modal_dialog, type DialogProps } from "cockpit-components-dialog.ts";

import * as service from "service.js";
import * as timeformat from "timeformat";
import * as python from "python.js";
// @ts-expect-error: magic verbatim string import, not a JS module
import get_timesync_backend_py from "./get-timesync-backend.py";

import { superuser } from "superuser.js";

import "serverTime.scss";

const _ = cockpit.gettext;

export function ServerTime() {
    const self = this;
    cockpit.event_target(self);

    function emit_changed() {
        self.dispatchEvent("changed");
    }

    let time_offset = null;
    let remote_offset = null;

    let client = null;
    let timedate = null;

    function connect() {
        if (client) {
            timedate.removeEventListener("changed", emit_changed);
            client.close();
        }
        client = cockpit.dbus('org.freedesktop.timedate1', { superuser: "try" });
        timedate = client.proxy();
        timedate.addEventListener("changed", emit_changed);
        client.subscribe({
            interface: "org.freedesktop.DBus.Properties",
            member: "PropertiesChanged"
        }, ntp_updated);
    }

    const timedate1_service = service.proxy("dbus-org.freedesktop.timedate1.service");
    const timesyncd_service = service.proxy("systemd-timesyncd.service");
    const chronyd_service = service.proxy("chronyd.service");

    timesyncd_service.addEventListener("changed", emit_changed);
    chronyd_service.addEventListener("changed", emit_changed);

    /*
     * The time we return from here as its UTC time set to the
     * server time. This is the only way to get predictable
     * behavior.
     */
    Object.defineProperty(self, 'utc_fake_now', {
        enumerable: true,
        get: function get() {
            const offset = time_offset + remote_offset;
            return new Date(offset + (new Date()).valueOf());
        }
    });

    Object.defineProperty(self, 'now', {
        enumerable: true,
        get: function get() {
            return new Date(time_offset + (new Date()).valueOf());
        }
    });

    const updateInterval = window.setInterval(emit_changed, 30000);

    self.wait = function wait() {
        if (remote_offset === null)
            return self.update();
        return Promise.resolve();
    };

    self.update = function update() {
        return cockpit.spawn(["date", "+%s:%z"], { err: "message" })
                .then(data => {
                    const parts = data.trim().split(":");
                    const timems = parseInt(parts[0], 10) * 1000;
                    let tzmin = parseInt(parts[1].slice(-2), 10);
                    const tzhour = parseInt(parts[1].slice(0, -2));
                    if (tzhour < 0)
                        tzmin = -tzmin;
                    const offsetms = (tzhour * 3600000) + tzmin * 60000;
                    const now = new Date();
                    time_offset = (timems - now.valueOf());
                    remote_offset = offsetms;
                    emit_changed();
                })
                .catch(ex => console.log("Couldn't calculate server time offset: " + cockpit.message(ex)));
    };

    /* There is no way to make sense of this date without a round trip to the
     * server, as the timezone is really server specific. */
    self.change_time = (datestr, timestr) => cockpit.spawn(["date", "--date=" + datestr + " " + timestr, "+%s"])
            .then(data => {
                const seconds = parseInt(data.trim(), 10);
                return timedate.call('SetTime', [seconds * 1000 * 1000, false, true])
                        .then(self.update);
            });

    self.bump_time = function (millis) {
        return timedate.call('SetTime', [millis, true, true]);
    };

    self.get_time_zone = function () {
        return timedate.Timezone;
    };

    self.set_time_zone = function (tz) {
        return timedate.call('SetTimezone', [tz, true]);
    };

    self.poll_ntp_synchronized = () => client.call(
        timedate.path, "org.freedesktop.DBus.Properties", "Get", ["org.freedesktop.timedate1", "NTPSynchronized"])
            .then(result => {
                const ifaces = { "org.freedesktop.timedate1": { NTPSynchronized: result[0].v } };
                const data = { };
                data[timedate.path] = ifaces;
                client.notify(data);
            })
            .catch(error => {
                if (error.name != "org.freedesktop.DBus.Error.UnknownProperty" &&
                        error.problem != "not-found")
                    console.log("can't get NTPSynchronized property", error);
            });

    let ntp_waiting_value = null;
    let ntp_waiting_resolve = null;

    function ntp_updated(path, iface, member, args) {
        if (!ntp_waiting_resolve || !args[1].NTP)
            return;
        if (ntp_waiting_value !== args[1].NTP.v)
            console.warn("Unexpected value of NTP");
        ntp_waiting_resolve();
        ntp_waiting_resolve = null;
    }

    self.set_ntp = function set_ntp(val) {
        const promise = new Promise((resolve, reject) => {
            ntp_waiting_resolve = resolve;
        });
        ntp_waiting_value = val;
        client.call(timedate.path,
                    "org.freedesktop.DBus.Properties", "Get", ["org.freedesktop.timedate1", "NTP"])
                .then(result => {
                // Check if don't want to enable enabled or disable disabled
                    if (result[0].v === val) {
                        ntp_waiting_resolve();
                        ntp_waiting_resolve = null;
                        return;
                    }
                    timedate.call('SetNTP', [val, true])
                            .catch(e => {
                                ntp_waiting_resolve();
                                ntp_waiting_resolve = null;
                                console.error("Failed to call SetNTP:", e.message); // not-covered: OS error
                            });
                });
        return promise;
    };

    self.get_ntp_active = function () {
        return timedate.NTP;
    };

    self.get_ntp_supported = function () {
        return timedate.CanNTP;
    };

    self.get_ntp_status = function () {
        const status = {
            initialized: false,
            active: false,
            synch: false,
            service: null,
            server: null,
            sub_status: null
        };

        // flag for tests that timedated/timesyncd proxies got initialized
        if (timedate.CanNTP !== undefined &&
            timedate1_service.unit && timedate1_service.unit.Id &&
            timesyncd_service.exists !== null &&
            chronyd_service.exists !== null)
            status.initialized = true;

        status.active = timedate.NTP;
        status.synch = timedate.NTPSynchronized;

        const timesyncd_server_regex = /.*time server (.*)\./i;

        const timesyncd_status = (timesyncd_service.state == "running" &&
                                timesyncd_service.service?.StatusText);

        if (timesyncd_service.state == "running")
            status.service = "systemd-timesyncd.service";
        else if (chronyd_service.state == "running")
            status.service = "chronyd.service";

        if (timesyncd_status) {
            const match = timesyncd_status.match(timesyncd_server_regex);
            if (match)
                status.server = match[1];
            else if (timesyncd_status != "Idle." && timesyncd_status !== "")
                status.sub_status = timesyncd_status;
        }

        return status;
    };

    function get_timesync_backend() {
        return python.spawn(get_timesync_backend_py, [], { superuser: "try", err: "message" })
                .then(data => {
                    const unit = data.trim();
                    if (unit == "systemd-timesyncd.service")
                        return "timesyncd";
                    else if (unit == "chrony.service" || unit == "chronyd.service")
                        return "chronyd";
                    else
                        return null;
                });
    }

    function get_custom_ntp_timesyncd() {
        const custom_ntp_config_file = cockpit.file("/etc/systemd/timesyncd.conf.d/50-cockpit.conf",
                                                    { superuser: "try" });

        const result = {
            backend: "timesyncd",
            enabled: false,
            servers: []
        };

        return custom_ntp_config_file.read()
                .then(function(text) {
                    let ntp_line = "";
                    if (text) {
                        result.enabled = true;
                        text.split("\n").forEach(function(line) {
                            if (line.indexOf("NTP=") === 0) {
                                ntp_line = line.slice(4);
                                result.enabled = true;
                            } else if (line.indexOf("#NTP=") === 0) {
                                ntp_line = line.slice(5);
                                result.enabled = false;
                            }
                        });

                        result.servers = ntp_line.split(" ").filter(function(val) {
                            return val !== "";
                        });
                        if (result.servers.length === 0)
                            result.enabled = false;
                    }
                    return result;
                })
                .catch(function(error) {
                    console.warn("failed to load time servers", error);
                    return result;
                });
    }

    async function set_custom_ntp_timesyncd(config) {
        const conf_path = "/etc/systemd/timesyncd.conf.d/50-cockpit.conf";
        const custom_ntp_config_file = cockpit.file(conf_path, { superuser: "require" });

        const text = `# This file is automatically generated by Cockpit\n\n[Time]\n${config.enabled ? "" : "#"}NTP=${config.servers.join(" ")}\n`;

        // this must be readable with tight umask, timesyncd runs as unprivileged user
        await cockpit.spawn(["mkdir", "-p", "-m755", "/etc/systemd/timesyncd.conf.d"], { superuser: "require" });
        await custom_ntp_config_file.replace(text);
        await cockpit.spawn(["chmod", "644", conf_path], { superuser: "require" });
    }

    const chronyd_sourcedir = "/etc/chrony/sources.d";
    const chronyd_sources_enabled = chronyd_sourcedir + "/cockpit.sources";
    const chronyd_sources_disabled = chronyd_sourcedir + "/cockpit.disabled";

    function get_custom_ntp_chronyd() {
        const enabled_file = cockpit.file(chronyd_sources_enabled, { superuser: "try" });
        const disabled_file = cockpit.file(chronyd_sources_disabled, { superuser: "try" });

        function parse_servers(data) {
            if (!data)
                return [];
            const servers = [];
            data.split("\n").forEach(function(line) {
                const parts = line.split(" ");
                if (parts[0] == "server")
                    servers.push(parts[1]);
            });
            return servers;
        }

        return enabled_file.read()
                .then(data => {
                    if (data) {
                        return {
                            backend: "chronyd",
                            enabled: true,
                            servers: parse_servers(data)
                        };
                    } else {
                        return disabled_file.read()
                                .then(data => {
                                    return {
                                        backend: "chronyd",
                                        enabled: false,
                                        servers: parse_servers(data)
                                    };
                                });
                    }
                });
    }

    function set_custom_ntp_chronyd(config) {
        const enabled_file = cockpit.file(chronyd_sources_enabled, { superuser: "require" });
        const disabled_file = cockpit.file(chronyd_sources_disabled, { superuser: "require" });

        const text = "# This file is automatically generated by Cockpit\n\n" + config.servers.map(s => `server ${s}\n`).join("");

        // HACK - https://bugzilla.redhat.com/show_bug.cgi?id=2168863
        function ensure_sourcedir() {
            function add_sourcedir(data) {
                const line = "sourcedir " + chronyd_sourcedir;
                if (data && data.indexOf(line) == -1)
                    data += "\n# Added by Cockpit\n" + line + "\n";
                return data;
            }
            return cockpit.file("/etc/chrony.conf", { superuser: "require" }).modify(add_sourcedir);
        }

        return cockpit.spawn(["mkdir", "-p", chronyd_sourcedir], { superuser: "require" })
                .then(() => {
                    if (config.enabled)
                        return enabled_file.replace(text).then(() => disabled_file.replace(null)).then(ensure_sourcedir);
                    else
                        return disabled_file.replace(text).then(() => enabled_file.replace(null));
                });
    }

    self.get_custom_ntp = function () {
        return get_timesync_backend().then(backend => {
            if (backend == "timesyncd") {
                return get_custom_ntp_timesyncd();
            } else if (backend == "chronyd") {
                return get_custom_ntp_chronyd();
            } else {
                return Promise.resolve({ backend: null, servers: [], enabled: false });
            }
        });
    };

    self.set_custom_ntp = function (config) {
        if (config.backend == "timesyncd") {
            return set_custom_ntp_timesyncd(config);
        } else if (config.backend == "chronyd") {
            return set_custom_ntp_chronyd(config);
        } else {
            return Promise.resolve();
        }
    };

    self.get_timezones = function() {
        return cockpit.spawn(["/usr/bin/timedatectl", "list-timezones"])
                .then(content => content.split('\n').filter(tz => tz != ""));
    };

    /* NTPSynchronized needs to be polled so we just do that
     * always.
     */

    const ntp_poll_interval = window.setInterval(function() {
        self.poll_ntp_synchronized();
    }, 5000);

    self.close = function close() {
        window.clearInterval(updateInterval);
        window.clearInterval(ntp_poll_interval);
        client.close();
    };

    connect();
    superuser.addEventListener("reconnect", connect);
    self.update();
}

@customElement('server-time-config')
export class ServerTimeConfig extends LitElement {
    @state() accessor #server_time: any = null;
    @state() accessor #ntp: any = null;
    @state() accessor #tz: string | null = null;

    override createRenderRoot() {
        return this;
    }

    #onChanged = () => {
        this.#ntp = this.#server_time.get_ntp_status();
        this.#tz = this.#server_time.get_time_zone();
        this.requestUpdate();
    };

    override connectedCallback() {
        super.connectedCallback();
        this.#server_time = new ServerTime();
        this.#server_time.addEventListener("changed", this.#onChanged);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        if (this.#server_time) {
            this.#server_time.removeEventListener("changed", this.#onChanged);
            this.#server_time.close();
            this.#server_time = null;
        }
    }

    override render() {
        if (!this.#server_time)
            return nothing;

        const ntp = this.#ntp;
        const tz = this.#tz;

        const systime_button = html`
            <pf-v6-button variant="link" id="system_information_systime_button"
                @click=${() => change_systime_dialog(this.#server_time, tz)}
                data-timedated-initialized=${ntp?.initialized ?? nothing}
                inline
                ?disabled=${!superuser.allowed || !tz}>
                ${timeformat.dateTimeUTC(this.#server_time.utc_fake_now)}
            </pf-v6-button>`;

        let ntp_status: TemplateResult | typeof nothing = nothing;
        if (ntp?.active) {
            let icon: TemplateResult;
            let header: string;
            let body: TemplateResult | string = "";
            let footer: TemplateResult | typeof nothing = nothing;

            if (ntp.synch) {
                icon = html`<pf-v6-icon icon="info-circle" set="fas" class="ct-info-circle" status="info"></pf-v6-icon>`;
                header = _("Synchronized");
                if (ntp.server)
                    body = html`<div>${cockpit.format(_("Synchronized with $0"), ntp.server)}</div>`;
            } else {
                if (ntp.server) {
                    icon = html`<pf-v6-spinner size="md"></pf-v6-spinner>`;
                    header = _("Synchronizing");
                    body = html`<div>${cockpit.format(_("Trying to synchronize with $0"), ntp.server)}</div>`;
                } else {
                    icon = html`<pf-v6-icon icon="exclamation-circle" set="fas" class="ct-exclamation-circle" status="danger"></pf-v6-icon>`;
                    header = _("Not synchronized");
                    if (ntp.service) {
                        footer = html`
                            <pf-v6-button variant="link"
                                @click=${() => cockpit.jump("/system/services#/" +
                                                            encodeURIComponent(ntp.service))}>
                                ${_("Log messages")}
                            </pf-v6-button>`;
                    }
                }
            }

            if (ntp.sub_status) {
                body = html`${body}<div>${ntp.sub_status}</div>`;
            }

            ntp_status = html`
                <pf-v6-popover>
                    <span slot="trigger">${icon!}</span>
                    <span slot="header">${header!}</span>
                    ${body}
                    ${footer !== nothing ? html`<span slot="footer">${footer}</span>` : nothing}
                </pf-v6-popover>`;
        }

        return html`
            <div class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center">
                ${systime_button}
                ${ntp_status}
            </div>`;
    }
}

function renderValidated(errors: Record<string, string>, error_key: string, content: TemplateResult): TemplateResult {
    const error = errors?.[error_key];
    return html`
        <div class="${error ? "ct-validation-wrapper has-error" : "ct-validation-wrapper"}">
            ${content}
            ${error ? html`<span class="help-block dialog-error">${error}</span>` : nothing}
        </div>`;
}

function renderValidatedInput(errors: Record<string, string>, error_key: string, content: TemplateResult): TemplateResult {
    const error = errors?.[error_key];
    return html`
        <span class="${error ? "ct-validation-wrapper has-error" : "ct-validation-wrapper"}">
            ${content}
        </span>`;
}

function renderChangeSystimeBody(state: any, errors: Record<string, string>, change: Function): TemplateResult {
    const {
        time_zone, time_zones,
        mode,
        manual_date, manual_time,
        ntp_supported, custom_ntp
    } = state;

    function add_server(event: Event, index: number) {
        custom_ntp.servers.splice(index + 1, 0, "");
        change("custom_ntp", custom_ntp);
        event.stopPropagation();
        event.preventDefault();
    }

    function remove_server(event: Event, index: number) {
        custom_ntp.servers.splice(index, 1);
        change("custom_ntp", custom_ntp);
        event.stopPropagation();
        event.preventDefault();
    }

    function change_server(event: Event, index: number, value: string) {
        custom_ntp.servers[index] = value;
        change("custom_ntp", custom_ntp);
        event.stopPropagation();
        event.preventDefault();
    }

    const ntp_servers = (custom_ntp.servers as string[]).map((s: string, i: number) => html`
        <div class="ntp-server-input-group pf-v6-l-flex pf-m-space-items-sm">
            <div class="pf-v6-l-flex__item pf-m-grow">
                <input class="pf-v6-c-form-control" type="text"
                    .value=${s}
                    placeholder=${_("NTP server")}
                    aria-label=${_("NTP server")}
                    @change=${(e: Event) => change_server(e, i, (e.target as HTMLInputElement).value)} />
            </div>
            <pf-v6-button variant="secondary" @click=${(e: Event) => add_server(e, i)}>
                <pf-v6-icon icon="plus" set="fas"></pf-v6-icon>
            </pf-v6-button>
            <pf-v6-button variant="secondary" @click=${(e: Event) => remove_server(e, i)}
                ?disabled=${i === custom_ntp.servers.length - 1}>
                <pf-v6-icon icon="xmark" set="fas"></pf-v6-icon>
            </pf-v6-button>
        </div>
    `);

    const mode_options = [
        { value: "manual_time", content: _("Manually") },
        { value: "ntp_time", content: _("Automatically using NTP"), disabled: !ntp_supported },
    ];

    if (custom_ntp.backend)
        mode_options.push(
            {
                value: "ntp_time_custom",
                disabled: !ntp_supported,
                content: (custom_ntp.backend == "chronyd")
                    ? _("Automatically using additional NTP servers")
                    : _("Automatically using specific NTP servers")
            });

    const tz_options = (time_zones || []).map((tz: string) => (
        { value: tz, content: tz.replaceAll("_", " ") }
    ));

    return html`
        <form class="pf-v6-c-form pf-m-horizontal">
            <div class="pf-v6-c-form__group">
                <label class="pf-v6-c-form__label" for="systime-timezones">
                    <span class="pf-v6-c-form__label-text">${_("Time zone")}</span>
                </label>
                <div class="pf-v6-c-form__group-control">
                    ${renderValidated(errors, "time_zone", html`
                        <cockpit-typeahead-select id="systime-timezones"
                            .selectOptions=${tz_options}
                            .selected=${time_zone}
                            ?isScrollable=${true}
                            @select=${(e: CustomEvent) => change("time_zone", e.detail.value)}>
                        </cockpit-typeahead-select>
                    `)}
                </div>
            </div>
            <div class="pf-v6-c-form__group">
                <label class="pf-v6-c-form__label" for="change_systime_btn">
                    <span class="pf-v6-c-form__label-text">${_("Set time")}</span>
                </label>
                <div class="pf-v6-c-form__group-control pf-m-stack">
                    <cockpit-simple-select
                        id="change_systime"
                        .options=${mode_options}
                        .selected=${mode}
                        @select=${(e: CustomEvent) => change("mode", e.detail.value)}>
                    </cockpit-simple-select>
                    ${mode == "manual_time" ? html`
                        <div class="pf-v6-l-flex pf-m-space-items-sm" id="systime-manual-row">
                            ${renderValidatedInput(errors, "manual_date", html`
                                <input class="pf-v6-c-form-control" type="date" id="systime-date-input"
                                    aria-label=${_("Pick date")}
                                    .value=${manual_date}
                                    @change=${(e: Event) => change("manual_date", (e.target as HTMLInputElement).value)} />
                            `)}
                            ${renderValidatedInput(errors, "manual_time", html`
                                <input class="pf-v6-c-form-control" type="time" id="systime-time-input"
                                    .value=${manual_time}
                                    @change=${(e: Event) => {
                                        const val = (e.target as HTMLInputElement).value;
                                        change("manual_time", val, !!val);
                                    }} />
                            `)}
                            ${renderValidated(errors, "manual_date", html``)}
                            ${renderValidated(errors, "manual_time", html``)}
                        </div>
                    ` : nothing}
                    ${mode == "ntp_time_custom" ? renderValidated(errors, "ntp_servers", html`
                        <div id="systime-ntp-servers">
                            ${ntp_servers}
                        </div>
                    `) : nothing}
                </div>
            </div>
        </form>`;
}

function has_errors(errors: Record<string, string>) {
    for (const field in errors) {
        if (errors[field])
            return true;
    }
    return false;
}

function change_systime_dialog(server_time: any, timezone: string) {
    let dlg: ReturnType<typeof show_modal_dialog> | null = null;
    const state: any = {
        time_zone: timezone,
        time_zones: null,
        mode: null,
        ntp_supported: server_time.get_ntp_supported(),
        custom_ntp: null,
        manual_time_valid: true,
    };
    let errors: Record<string, string> = { };

    function get_current_time() {
        state.manual_date = server_time.utc_fake_now.toISOString().split("T")[0];

        const minutes = server_time.utc_fake_now.getUTCMinutes();
        // normalize to two digits
        const minutes_str = (minutes < 10) ? "0" + minutes.toString() : minutes.toString();
        state.manual_time = `${server_time.utc_fake_now.getUTCHours()}:${minutes_str}`;
    }

    function change(field: string, value: any, isValid?: boolean) {
        state[field] = value;
        errors = { };

        if (field == "mode" && value == "manual_time")
            get_current_time();

        if (field == "manual_time")
            state.manual_time_valid = value && isValid;

        update();
    }

    function validate() {
        errors = { };

        if (state.time_zone == "")
            errors.time_zone = _("Invalid timezone");

        if (state.mode == "manual_time") {
            const new_date = new Date(state.manual_date);
            if (isNaN(new_date.getTime()) || new_date.getTime() < 0)
                errors.manual_date = _("Invalid date format");

            if (!state.manual_time_valid)
                errors.manual_time = _("Invalid time format");
        }

        if (state.mode == "ntp_time_custom") {
            if (state.custom_ntp.servers.filter((s: string) => !!s).length == 0)
                errors.ntp_servers = _("Need at least one NTP server");
        }

        return !has_errors(errors);
    }

    function apply() {
        return server_time.set_time_zone(state.time_zone)
                .then(() => {
                    if (state.mode == "manual_time") {
                        return server_time.set_ntp(false)
                                .then(() => server_time.change_time(state.manual_date,
                                                                    state.manual_time));
                    } else {
                        // Switch off NTP, write the config file, and switch NTP back on
                        state.custom_ntp.enabled = (state.mode == "ntp_time_custom");
                        state.custom_ntp.servers = state.custom_ntp.servers.filter((s: string) => !!s);
                        return server_time.set_ntp(false)
                                .then(() => server_time.set_custom_ntp(state.custom_ntp))
                                .then(() => server_time.set_ntp(true));
                    }
                });
    }

    function update() {
        const props: DialogProps = {
            id: "system_information_change_systime",
            title: _("Change system time"),
            body: renderChangeSystimeBody(state, errors, change)
        };

        const footer = {
            actions: [
                {
                    caption: _("Change"),
                    style: "primary",
                    clicked: () => {
                        if (validate()) {
                            return apply();
                        } else {
                            update();
                            return Promise.reject();
                        }
                    }
                }
            ]
        };

        if (!dlg)
            dlg = show_modal_dialog(props, footer);
        else {
            dlg.setProps(props);
            dlg.setFooterProps(footer);
        }
    }

    Promise.all([server_time.get_custom_ntp(), server_time.get_timezones()])
            .then(([custom_ntp, time_zones]: [any, string[]]) => {
                if (custom_ntp.servers.length == 0)
                    custom_ntp.servers = [""];
                state.custom_ntp = custom_ntp;
                state.time_zones = time_zones;
                if (server_time.get_ntp_active()) {
                    if (custom_ntp.enabled)
                        state.mode = "ntp_time_custom";
                    else
                        state.mode = "ntp_time";
                } else {
                    state.mode = "manual_time";
                    get_current_time();
                }
                update();
            });
}

declare global {
    interface HTMLElementTagNameMap {
        'server-time-config': ServerTimeConfig;
    }
}
