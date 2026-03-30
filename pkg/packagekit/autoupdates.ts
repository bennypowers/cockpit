/*
 * Copyright (C) 2017 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import { install_dialog } from "cockpit-components-install-dialog.ts";
import { dialogsContext, type Dialogs } from "dialogs.ts";

import { debug } from "./utils";

const _ = cockpit.gettext;

/**
 * Package manager specific implementations; PackageKit does not cover
 * automatic updates, so we have to implement dnf-automatic and
 * unattended-upgrades configuration ourselves
 */

class ImplBase {
    supported = true;
    enabled: boolean | null = null;
    type: string | null = null;
    day: string | null = null;
    time: string | null = null;
    installed: boolean | null = null;
    packageName: string | null = null;

    async getConfig(): Promise<void> {
        throw new Error("abstract method");
    }

    async setConfig(_enabled: boolean | null, _type: string | null, _day: string | null, _time: string | null): Promise<void> {
        throw new Error("abstract method");
    }

    parseCalendar(spec: string) {
        const daysOfWeek = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
        const validTime = /^((|0|1)[0-9]|2[0-3]):[0-5][0-9]$/;
        const words = spec.trim().toLowerCase().split(/\s+/);

        if (daysOfWeek.indexOf(words[0]) >= 0) {
            this.day = words.shift()!;
        } else if (words[0] === '*-*-*') {
            this.day = "";
            words.shift();
        } else {
            this.day = "";
        }

        if (words.length == 1 && validTime.test(words[0]))
            this.time = words[0].replace(/^0+/, "");
        else
            this.supported = false;
    }
}

class Dnf4Impl extends ImplBase {
    async getConfig() {
        this.packageName = "dnf-automatic";
        try {
            const output = await cockpit.script(
                "set -e; if rpm -q " + this.packageName + " >/dev/null; then echo installed; fi; " +
                "if grep -q '^[ \\t]*upgrade_type[ \\t]*=[ \\t]*security' /etc/dnf/automatic.conf; then echo security; fi; " +
                "TIMER=dnf-automatic-install.timer; " +
                "if systemctl --quiet is-enabled dnf-automatic-install.timer 2>/dev/null; then echo enabled; " +
                "elif systemctl --quiet is-enabled dnf-automatic.timer 2>/dev/null && grep -q '^[ \t]*apply_updates[ \t]*=[ \t]*yes' " +
                "    /etc/dnf/automatic.conf; then echo enabled; TIMER=dnf-automatic.timer; " +
                "fi; " +
                'OUT=$(systemctl cat $TIMER 2>/dev/null || true); ' +
                'echo "$OUT" | grep "^OnUnitInactiveSec= *[^ ]" | tail -n1; ' +
                'echo "$OUT" | grep "^OnCalendar= *[^ ]" | tail -n1; ',
                [], { err: "message" });

            this.installed = (output.indexOf("installed\n") >= 0);
            this.enabled = (output.indexOf("enabled\n") >= 0);
            this.type = (output.indexOf("security\n") >= 0) ? "security" : "all";

            const calIdx = output.indexOf("OnCalendar=");
            if (calIdx >= 0) {
                this.parseCalendar(output.substring(calIdx).split('\n')[0].split("=")[1]);
            } else {
                if (output.indexOf("InactiveSec=1d\n") >= 0)
                    this.day = this.time = "";
                else if (this.installed)
                    this.supported = false;
            }

            debug(`dnf4 getConfig: supported ${this.supported}, enabled ${this.enabled}, type ${this.type}, day ${this.day}, time ${this.time}, installed ${this.installed}; raw response '${output}'`);
        } catch (error) {
            console.error("dnf4 getConfig failed:", error);
            this.supported = false;
        }
    }

    async setConfig(enabled: boolean | null, type: string | null, day: string | null, time: string | null) {
        const timerConf = "/etc/systemd/system/dnf-automatic-install.timer.d/time.conf";
        let script = "set -e; ";

        if (type !== null) {
            const value = (type == "security") ? "security" : "default";
            script += "sed -i '/\\bupgrade_type\\b[ \\t]*=/ { h; s/^.*$/upgrade_type = " + value + "/ }; " +
                      "$ { x; /^$/ { s//upgrade_type = " + value + "/; H }; x }' /etc/dnf/automatic.conf; ";
        }

        if (enabled && !this.enabled && !this.time && !this.day)
            time = "6:00";

        if (time !== null || day !== null) {
            if (day === "" && time === "") {
                script += "rm -f " + timerConf + "; ";
            } else {
                if (day == null) day = this.day;
                if (time == null) time = this.time;
                script += "mkdir -p /etc/systemd/system/dnf-automatic-install.timer.d; ";
                script += "printf '[Timer]\\nOnBootSec=\\nOnCalendar=" + day + " " + time + "\\n' > " + timerConf + "; ";
                script += "systemctl daemon-reload; ";
            }
        }

        if (enabled !== null) {
            const rebootConf = "/etc/systemd/system/dnf-automatic-install.service.d/autoreboot.conf";
            script += "systemctl " + (enabled ? "enable" : "disable") + " --now dnf-automatic-install.timer; ";

            if (enabled) {
                script += "if grep '^[[:space:]]*reboot\\b' /etc/dnf/automatic.conf; then ";
                script += "  sed -i 's/^reboot = never$/reboot = when-needed/' /etc/dnf/automatic.conf; ";
                script += "  rm -f " + rebootConf + "; ";
                script += "else ";
                script += "  mkdir -p /etc/systemd/system/dnf-automatic-install.service.d; ";
                script += "  printf '[Service]\\nExecStartPost=/bin/sh -ec \"" +
                          "if systemctl status --no-pager --lines=100 dnf-automatic-install.service| grep -q ===========$$; then " +
                          "shutdown -r +5 rebooting after applying package updates; fi\"\\n' > " + rebootConf + "; ";
                script += "  systemctl daemon-reload; ";
                script += "fi";
            } else {
                script += "systemctl disable --now dnf-automatic.timer 2>/dev/null || true; ";
                script += "rm -f " + rebootConf + "; ";
            }
        }

        debug(`dnf4 setConfig(${enabled}, "${type}", "${day}", "${time}"): script "${script}"`);

        try {
            await cockpit.script(script, [], { superuser: "require" });
            debug("dnf4 setConfig: configuration updated successfully");
            if (enabled !== null) this.enabled = enabled;
            if (type !== null) this.type = type;
            if (day !== null) this.day = day;
            if (time !== null) this.time = time;
        } catch (error: any) {
            console.error("dnf4 setConfig failed:", error.toString());
        }
    }
}

class Dnf5Impl extends ImplBase {
    configFile = "/etc/dnf/dnf5-plugins/automatic.conf";

    async getConfig() {
        this.packageName = "dnf5-plugin-automatic";

        try {
            await cockpit.spawn(["rpm", "-q", this.packageName], { err: "ignore" });
            this.installed = true;
        } catch {
            this.installed = false;
            debug("dnf5 getConfig: not installed");
            return;
        }

        try {
            const output = await cockpit.script(
                "set -eu;" +
                "if grep -q '^[ \\t]*upgrade_type[ \\t]*=[ \\t]*security' " + this.configFile + "; then echo security; fi; " +
                "if systemctl --quiet is-enabled dnf5-automatic.timer && " +
                "  grep -q '^[ \t]*apply_updates[ \t]*=[ \t]*yes' " + this.configFile + "; then echo enabled; fi; " +
                'OUT=$(systemctl cat dnf5-automatic.timer || true); ' +
                'echo "$OUT" | grep "^OnUnitInactiveSec= *[^ ]" | tail -n1; ' +
                'echo "$OUT" | grep "^OnCalendar= *[^ ]" | tail -n1; ',
                [], { err: "message" });

            this.enabled = (output.indexOf("enabled\n") >= 0);
            this.type = (output.indexOf("security\n") >= 0) ? "security" : "all";

            const calIdx = output.indexOf("OnCalendar=");
            if (calIdx >= 0) {
                this.parseCalendar(output.substring(calIdx).split('\n')[0].split("=")[1]);
            } else {
                if (output.indexOf("InactiveSec=1d\n") >= 0)
                    this.day = this.time = "";
                else if (this.installed)
                    this.supported = false;
            }

            debug(`dnf5 getConfig: supported ${this.supported}, enabled ${this.enabled}, type ${this.type}, day ${this.day}, time ${this.time}, installed ${this.installed}; raw response '${output}'`);
        } catch (error) {
            console.error("dnf5 getConfig failed:", error);
            this.supported = false;
        }
    }

    async setConfig(enabled: boolean | null, type: string | null, day: string | null, time: string | null) {
        const timerConfD = "/etc/systemd/system/dnf5-automatic.timer.d";
        const timerConf = timerConfD + "/time.conf";
        let script = "set -e; ";
        const settings: [string, string][] = [];

        if (type !== null)
            settings.push(["upgrade_type", (type == "security") ? "security" : "default"]);

        if (time !== null || day !== null) {
            if (day === "" && time === "") {
                script += "rm -f " + timerConf + "; ";
            } else {
                if (day == null) day = this.day;
                if (time == null) time = this.time;
                script += "mkdir -p " + timerConfD + "; ";
                script += "printf '[Timer]\\nOnBootSec=\\nOnCalendar=" + day + " " + time + "\\n' > " + timerConf + "; ";
                script += "systemctl daemon-reload; ";
            }
        }

        if (enabled !== null) {
            script += "systemctl " + (enabled ? "enable" : "disable") + " --now dnf5-automatic.timer; ";
            if (enabled) {
                settings.push(["apply_updates", "yes"]);
                settings.push(["reboot", "when-needed"]);
            }
        }

        debug(`dnf5 setConfig(${enabled}, "${type}", "${day}", "${time}"): script "${script}", settings ${settings}`);

        try {
            if (settings.length > 0) {
                await cockpit.file(this.configFile, { superuser: "require" }).modify((content: string) => {
                    const lines = content ? content.split('\n') : [];
                    settings.forEach(([key, value]) => {
                        const idx = lines.findIndex(line => line.startsWith(key));
                        if (idx >= 0)
                            lines[idx] = key + " = " + value;
                        else
                            lines.push(`[commands]\n${key} = ${value}`);
                    });
                    return lines.join('\n');
                });
            }
            await cockpit.script(script, [], { superuser: "require" });
            debug("dnf5 setConfig: configuration updated successfully");
            if (enabled !== null) this.enabled = enabled;
            if (type !== null) this.type = type;
            if (day !== null) this.day = day;
            if (time !== null) this.time = time;
        } catch (error: any) {
            console.error("dnf5 setConfig failed:", error.toString());
        }
    }
}

export function getBackend(packagekit_backend: string, forceReinit?: boolean): Promise<ImplBase | null> {
    if (!(getBackend as any).promise || forceReinit) {
        debug("getBackend() called first time or forceReinit passed, initializing promise");
        (getBackend as any).promise = new Promise<ImplBase | null>((resolve) => {
            if (packagekit_backend === "dnf5") {
                const backend = new Dnf5Impl();
                backend.getConfig().then(() => resolve(backend));
            } else if (packagekit_backend === "dnf") {
                cockpit.spawn(["dnf", "--version"], { err: "message" })
                    .then((version: string) => {
                        const backend = version.includes("dnf5") ? new Dnf5Impl() : new Dnf4Impl();
                        backend.getConfig().then(() => resolve(backend));
                    })
                    .catch((ex: any) => {
                        console.error("failed to run dnf --version:", ex);
                        resolve(null);
                    });
            } else {
                resolve(null);
            }
        });
    }
    return (getBackend as any).promise;
}

/* ===== AutoUpdatesDialog ===== */

@customElement('pk-auto-updates-dialog')
export class AutoUpdatesDialog extends LitElement {
    @property({ attribute: false }) accessor backend!: ImplBase;

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    @state() accessor #pending = false;
    @state() accessor #enabled: boolean = false;
    @state() accessor #type: string | null = null;
    @state() accessor #day = "";
    @state() accessor #time = "";

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#enabled = !!this.backend.enabled;
        this.#type = this.backend.type;
        this.#day = this.backend.day ?? "";
        this.#time = this.backend.time ? this.backend.time.padStart(5, "0") : "";
    }

    #save(event?: Event) {
        this.#pending = true;
        this.backend.setConfig(this.#enabled, this.#type, this.#day, this.#time)
            .finally(() => this.#dialogs.close());
        if (event) event.preventDefault();
        return false;
    }

    override render() {
        return html`
            <pf-v6-modal position="top" variant="small" id="automatic-updates-dialog" open
                         @close=${() => this.#dialogs.close()}>
                <span slot="header">${_("Automatic updates")}</span>
                <form class="pf-v6-c-form pf-m-horizontal" @submit=${(e: Event) => this.#save(e)}>
                    <div class="pf-v6-c-form__group">
                        <label class="pf-v6-c-form__label">${_("Type")}</label>
                        <div class="pf-v6-c-form__group-control">
                            <div class="pf-v6-c-radio">
                                <input class="pf-v6-c-radio__input" type="radio" id="no-updates" name="type"
                                       .checked=${!this.#enabled} ?disabled=${this.#pending}
                                       @change=${() => { this.#enabled = false; this.#type = null; }}>
                                <label class="pf-v6-c-radio__label" for="no-updates">${_("No updates")}</label>
                            </div>
                            <div class="pf-v6-c-radio">
                                <input class="pf-v6-c-radio__input" type="radio" id="security-updates" name="type"
                                       .checked=${this.#enabled && this.#type === "security"} ?disabled=${this.#pending}
                                       @change=${() => { this.#enabled = true; this.#type = "security"; }}>
                                <label class="pf-v6-c-radio__label" for="security-updates">${_("Security updates only")}</label>
                            </div>
                            <div class="pf-v6-c-radio">
                                <input class="pf-v6-c-radio__input" type="radio" id="all-updates" name="type"
                                       .checked=${this.#enabled && this.#type === "all"} ?disabled=${this.#pending}
                                       @change=${() => { this.#enabled = true; this.#type = "all"; }}>
                                <label class="pf-v6-c-radio__label" for="all-updates">${_("All updates")}</label>
                            </div>
                        </div>
                    </div>
                    ${this.#enabled ? html`
                        <div class="pf-v6-c-form__group">
                            <label class="pf-v6-c-form__label">${_("When")}</label>
                            <div class="pf-v6-c-form__group-control">
                                <div class="pf-v6-l-flex auto-update-group">
                                    <select class="pf-v6-c-form-control" id="auto-update-day"
                                            ?disabled=${this.#pending}
                                            @change=${(e: any) => { this.#day = e.target.value == "everyday" ? "" : e.target.value; }}>
                                        ${[
                                            ["everyday", _("every day")],
                                            ["mon", _("Mondays")], ["tue", _("Tuesdays")],
                                            ["wed", _("Wednesdays")], ["thu", _("Thursdays")],
                                            ["fri", _("Fridays")], ["sat", _("Saturdays")],
                                            ["sun", _("Sundays")],
                                        ].map(([val, label]) => html`
                                            <option value=${val} ?selected=${(this.#day || "everyday") === val}>${label}</option>`)}
                                    </select>
                                    <span class="auto-conf-text">${_("at")}</span>
                                    <input type="time" class="pf-v6-c-form-control" id="auto-update-time"
                                           .value=${this.#time} ?disabled=${this.#pending}
                                           @change=${(e: any) => { this.#time = e.target.value; }}>
                                </div>
                            </div>
                        </div>
                        <pf-v6-alert variant="info" inline>
                            <span slot="header">${_("This host will reboot after updates are installed.")}</span>
                        </pf-v6-alert>
                    ` : nothing}
                </form>
                <pf-v6-button slot="footer" variant="primary"
                              ?disabled=${this.#pending}
                              @click=${() => this.#save()}>
                    ${this.#pending ? html`<pf-v6-spinner size="md" class="pf-m-inline"></pf-v6-spinner>` : nothing}
                    ${_("Save changes")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link"
                              ?disabled=${this.#pending}
                              @click=${() => this.#dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

/* ===== AutoUpdates ===== */

@customElement('pk-auto-updates')
export class AutoUpdates extends LitElement {
    @property({ type: Boolean }) accessor privileged = false;
    @property() accessor packagekit_backend = '';
    @property({ attribute: false }) accessor initial_backend: ImplBase | null = null;

    @consume({ context: dialogsContext, subscribe: true })
    accessor #dialogs!: Dialogs;

    @state() accessor #backend: ImplBase | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#backend = this.initial_backend;
    }

    override render() {
        if (!this.#backend) return nothing;

        let stateText: string | null = null;
        if (!this.#backend.enabled) stateText = _("Disabled");
        if (!this.#backend.installed) stateText = _("Not set up");

        const days: Record<string, string> = {
            "": _("every day"),
            mon: _("every Monday"), tue: _("every Tuesday"),
            wed: _("every Wednesday"), thu: _("every Thursday"),
            fri: _("every Friday"), sat: _("every Saturday"),
            sun: _("every Sunday"),
        };

        let desc: string | null = null;
        if (this.#backend.enabled && this.#backend.supported) {
            const day = days[this.#backend.day ?? ""];
            const time = this.#backend.time;
            desc = this.#backend.type == "security"
                ? cockpit.format(_("Security updates will be applied $0 at $1"), day, time)
                : cockpit.format(_("Updates will be applied $0 at $1"), day, time);
        }

        if (this.privileged && this.#backend.installed && !this.#backend.supported) {
            return html`
                <div id="autoupdates-settings">
                    <pf-v6-alert variant="info" inline class="autoupdates-card-error">
                        <span slot="header">${_("Failed to parse unit files for dnf-automatic.timer or dnf-automatic-install.timer. Please remove custom overrides to configure automatic updates.")}</span>
                    </pf-v6-alert>
                </div>`;
        }

        return html`
            <div id="autoupdates-settings">
                <div class="pf-v6-l-flex" style="align-items: center">
                    <div class="pf-v6-l-flex pf-m-grow" style="align-items: baseline">
                        <b>${_("Automatic updates")}</b>
                        <span>${stateText}</span>
                    </div>
                    <pf-v6-button variant="secondary" size="sm"
                                  ?disabled=${!this.privileged}
                                  @click=${() => {
                                      if (!this.#backend!.installed) {
                                          install_dialog(this.#backend!.packageName!)
                                              .then(() => {
                                                  getBackend(this.packagekit_backend, true).then(b => {
                                                      this.#backend = b;
                                                      if (b)
                                                          this.#dialogs.show(html`<pk-auto-updates-dialog .backend=${b}></pk-auto-updates-dialog>`);
                                                  });
                                              }, () => null);
                                      } else {
                                          this.#dialogs.show(html`<pk-auto-updates-dialog .backend=${this.#backend!}></pk-auto-updates-dialog>`);
                                      }
                                  }}>
                        ${!this.#backend.installed ? _("Enable") : _("Edit")}
                    </pf-v6-button>
                </div>
                ${desc}
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'pk-auto-updates-dialog': AutoUpdatesDialog;
        'pk-auto-updates': AutoUpdates;
    }
}
