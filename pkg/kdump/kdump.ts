/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import '../lib/patternfly/patternfly-6-cockpit.scss';
import 'polyfills';
import 'cockpit-dark-theme'; // once per page

import cockpit from "cockpit";

import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';

import * as kdumpClient from "./kdump-client.js";
import { superuser } from "superuser";
import { read_os_release } from "os-release.js";
import { fmt_to_html } from 'utils.js';
import { show_modal_dialog } from "cockpit-components-dialog.js";

import { dialogsContext, type Dialogs } from "dialogs.js";
import '../lib/dialogs.js';
import '../lib/cockpit-components-empty-state.js';
import '../lib/cockpit-components-form-helper.js';
import '../lib/cockpit-components-inline-notification.js';
import '../lib/cockpit-components-privileged.js';
import '../lib/cockpit-components-modifications.js';

import './kdump.scss';

const _ = cockpit.gettext;
const DEFAULT_KDUMP_PATH = "/var/crash";

cockpit.translate();
superuser.reload_page_on_change();

// --- Pure functions ---

function getLocation(target: any, config: any): string {
    let path = target.path || DEFAULT_KDUMP_PATH;
    if (target.type === "ssh") {
        path = `${target.server}:${path}`;
    } else if (target.type == "nfs") {
        if (!config.nfs_supports_directory) path = '';
        path = path[0] !== '/' ? '/' + path : path;
        path = `${target.server}:${target.export + path}`;
    }
    return path;
}

function exportAnsibleTask(settings: any, os_release: any): string {
    const target = Object.keys(settings.targets)[0];
    const targetSettings = settings.targets[target];
    const kdump_core_collector = settings.core_collector;

    let role_name = "linux-system-roles";
    if (os_release?.PLATFORM_ID?.startsWith('platform:el') || os_release.ID_LIKE?.includes('rhel'))
        role_name = "rhel-system-roles";

    let ansible = `
---
- name: install ${role_name}
  package:
    name: ${role_name}
    state: present
  delegate_to: 127.0.0.1
  become: true
- name: run kdump system role
  include_role:
    name: ${role_name}.kdump
  vars:
    kdump_path: ${targetSettings.path || DEFAULT_KDUMP_PATH}
    kdump_core_collector: ${kdump_core_collector}`;

    if (target === "ssh") {
        let ssh_user: string;
        let ssh_server: string;
        const parts = targetSettings.server.split('@');
        if (parts.length === 1) {
            ssh_user = "root";
            ssh_server = parts[0];
        } else {
            ssh_user = parts[0];
            ssh_server = parts[1];
        }
        ansible += `
    kdump_target:
      type: ssh
    kdump_sshkey: ${targetSettings.sshkey}
    kdump_ssh_server: ${ssh_server}
    kdump_ssh_user: ${ssh_user}`;
    } else if (target === "nfs") {
        ansible += `
    kdump_target:
      type: nfs
      location: ${targetSettings.server}:${targetSettings.export}
`;
    }
    return ansible;
}

// --- Settings Modal ---

@customElement('kdump-settings-modal')
export class KdumpSettingsModal extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    settings: any;
    initialTarget: any;
    handleSave: (s: any) => Promise<void> = () => Promise.resolve();

    @state() accessor #isSaving = false;
    @state() accessor #error: any = null;
    @state() accessor #storageLocation = '';
    @state() accessor #compressionEnabled = false;
    @state() accessor #directory = DEFAULT_KDUMP_PATH;
    @state() accessor #server = '';
    @state() accessor #exportPath = '';
    @state() accessor #sshkey = '';
    @state() accessor #sshkeyError = '';

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#storageLocation = Object.keys(this.settings.targets)[0];
        this.#compressionEnabled = this.settings.compression?.enabled;
        this.#directory = this.initialTarget.path || DEFAULT_KDUMP_PATH;
        this.#server = this.settings.targets.nfs?.server || this.settings.targets.ssh?.server || '';
        this.#exportPath = this.settings.targets.nfs?.export || '';
        this.#sshkey = this.settings.targets.ssh?.sshkey || '';
    }

    #changeStorageLocation(target: string) {
        this.#error = null;
        this.#directory = DEFAULT_KDUMP_PATH;
        this.#server = '';
        this.#storageLocation = target;
    }

    #changeSSHKey(value: string) {
        this.#sshkeyError = (value.trim() && !value.match("/.+")) ? _("SSH key isn't a path") : '';
        this.#sshkey = value;
    }

    #saveSettings() {
        this.#error = null;
        this.#isSaving = true;
        const newSettings: any = {
            compression: { allowed: this.settings.compression?.allowed, enabled: this.#compressionEnabled },
            targets: {
                [this.#storageLocation]: {
                    type: this.#storageLocation,
                    path: this.#directory === DEFAULT_KDUMP_PATH ? "" : this.#directory,
                }
            },
            _internal: { ...this.settings._internal },
        };

        if (this.#storageLocation === "ssh") {
            newSettings.targets.ssh.server = this.#server;
            newSettings.targets.ssh.sshkey = this.#sshkey;
        }
        if (this.#storageLocation === "nfs") {
            newSettings.targets.nfs.server = this.#server;
            newSettings.targets.nfs.export = this.#exportPath;
        }

        this.handleSave(newSettings)
            .then(() => this.dialogs.close())
            .finally(() => { this.#isSaving = false })
            .catch((error: any) => {
                if (error.details) {
                    error.message = _("Unable to save settings");
                    this.#error = error;
                } else {
                    this.#error = { message: cockpit.format(_("Unable to save settings: $0"), String(error)) };
                }
            });
    }

    override render() {
        return html`
            <pf-v6-modal open position="top" variant="small" id="kdump-settings-dialog"
                         @close=${() => this.dialogs.close()}>
                <span slot="header">${_("Crash dump location")}</span>

                ${this.#error ? html`
                    <cockpit-modal-error dialogError=${this.#error.message || this.#error}
                        dialogErrorDetail=${this.#error.details || ''}
                        isExpandable></cockpit-modal-error>
                ` : nothing}

                <pf-v6-form id="kdump-settings-form" horizontal>
                    <pf-v6-form-group label=${_("Location")}>
                        <select id="kdump-settings-location" .value=${this.#storageLocation}
                                @change=${(e: Event) => this.#changeStorageLocation((e.target as HTMLSelectElement).value)}>
                            <option value="local">${_("Local filesystem")}</option>
                            <option value="ssh">${_("Remote over SSH")}</option>
                            <option value="nfs">${_("Remote over NFS")}</option>
                        </select>
                    </pf-v6-form-group>

                    ${this.#storageLocation === "local" ? html`
                        <pf-v6-form-group label=${_("Directory")}>
                            <pf-v6-text-input id="kdump-settings-local-directory"
                                placeholder=${DEFAULT_KDUMP_PATH}
                                .value=${this.#directory}
                                required
                                @input=${(e: InputEvent) => { this.#directory = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                    ` : nothing}

                    ${this.#storageLocation === "nfs" ? html`
                        <pf-v6-form-group label=${_("Server")}>
                            <pf-v6-text-input id="kdump-settings-nfs-server"
                                placeholder="penguin.example.com"
                                .value=${this.#server} required
                                @input=${(e: InputEvent) => { this.#server = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                        <pf-v6-form-group label=${_("Export")}>
                            <pf-v6-text-input id="kdump-settings-nfs-export"
                                placeholder="/export/cores"
                                .value=${this.#exportPath} required
                                @input=${(e: InputEvent) => { this.#exportPath = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                        ${this.settings.nfs_supports_directory ? html`
                            <pf-v6-form-group label=${_("Directory")}>
                                <pf-v6-text-input id="kdump-settings-nfs-directory"
                                    placeholder=${DEFAULT_KDUMP_PATH}
                                    .value=${this.#directory} required
                                    @input=${(e: InputEvent) => { this.#directory = (e.target as HTMLInputElement).value }}>
                                </pf-v6-text-input>
                            </pf-v6-form-group>
                        ` : nothing}
                    ` : nothing}

                    ${this.#storageLocation === "ssh" ? html`
                        <pf-v6-form-group label=${_("Server")}>
                            <pf-v6-text-input id="kdump-settings-ssh-server"
                                placeholder="user@server.com"
                                .value=${this.#server} required
                                @input=${(e: InputEvent) => { this.#server = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                        <pf-v6-form-group label=${_("SSH key")}>
                            <pf-v6-text-input id="kdump-settings-ssh-key"
                                placeholder="/root/.ssh/kdump_id_rsa"
                                .value=${this.#sshkey}
                                @input=${(e: InputEvent) => this.#changeSSHKey((e.target as HTMLInputElement).value)}>
                            </pf-v6-text-input>
                            ${this.#sshkeyError
                                ? html`<cockpit-form-helper helperTextInvalid=${this.#sshkeyError}></cockpit-form-helper>`
                                : nothing}
                        </pf-v6-form-group>
                        <pf-v6-form-group label=${_("Directory")}>
                            <pf-v6-text-input id="kdump-settings-ssh-directory"
                                placeholder=${DEFAULT_KDUMP_PATH}
                                .value=${this.#directory} required
                                @input=${(e: InputEvent) => { this.#directory = (e.target as HTMLInputElement).value }}>
                            </pf-v6-text-input>
                        </pf-v6-form-group>
                    ` : nothing}

                    <pf-v6-form-group label=${_("Compression")}>
                        <label>
                            <input type="checkbox" id="kdump-settings-compression"
                                .checked=${this.#compressionEnabled}
                                ?disabled=${!this.settings.compression?.allowed}
                                @change=${(e: Event) => { this.#compressionEnabled = (e.target as HTMLInputElement).checked }} />
                            ${_("Compress crash dumps to save space")}
                        </label>
                    </pf-v6-form-group>
                </pf-v6-form>

                <pf-v6-button slot="footer" variant="primary"
                    ?loading=${this.#isSaving}
                    ?disabled=${this.#isSaving || !!this.#sshkeyError}
                    @click=${() => this.#saveSettings()}>
                    ${_("Save changes")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link"
                    ?disabled=${this.#isSaving}
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }
}

// --- Main Page ---

@customElement('kdump-page')
export class KdumpPage extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #stateChanging = false;
    @state() accessor #kdumpStatus: any = undefined;
    @state() accessor #kdumpMemory: number | string | undefined = undefined;
    @state() accessor #crashkernel = false;
    @state() accessor #osRelease: any = null;

    #client = new kdumpClient.KdumpClient();

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();

        read_os_release().then((os: any) => { this.#osRelease = os });

        cockpit.file("/proc/cmdline").read()
            .then((content: string | null) => {
                if (content !== null)
                    this.#crashkernel = content.indexOf('crashkernel=') !== -1;
            })
            .catch((err: any) => console.error("cannot read /proc/cmdline", err));

        cockpit.file("/sys/kernel/kexec_crash_size").read()
            .then((content: string | null) => {
                const value = parseInt(content!, 10);
                if (!isNaN(value)) {
                    if (value >= 1024 * 1024) this.#kdumpMemory = value;
                    else if (value >= 1024) this.#kdumpMemory = value * 1024;
                    else this.#kdumpMemory = value * 1024 * 1024;
                } else {
                    this.#kdumpMemory = 0;
                }
            })
            .catch(() => { this.#kdumpMemory = "error" });

        this.#client.addEventListener('kdumpStatusChanged', (_event: Event, status: any) => {
            this.#kdumpStatus = status;
        });
    }

    #setServiceState(_event: Event, desiredState: boolean) {
        if (this.#stateChanging) return;
        const promise = desiredState ? this.#client.ensureOn() : this.#client.ensureOff();
        this.#stateChanging = true;
        promise
            .catch((error: any) => console.warn("Failed to change kdump state:", error))
            .finally(() => { this.#stateChanging = false });
    }

    #saveSettings = (settings: any) =>
        this.#client.validateSettings(settings)
            .then(() => this.#client.writeSettings(settings));

    #handleSettingsClick() {
        const el = document.createElement('kdump-settings-modal') as KdumpSettingsModal;
        el.settings = this.#kdumpStatus.config;
        el.initialTarget = this.#kdumpStatus.target;
        el.handleSave = this.#saveSettings;
        this.dialogs.show(html`${el}`);
    }

    #handleTestSettingsClick() {
        const target = this.#kdumpStatus.target;
        let verifyMessage = '';
        if (!target.multipleTargets) {
            const path = getLocation(target, this.#kdumpStatus.config);
            if (target.type === "local")
                verifyMessage = ' ' + cockpit.format(_("Results of the crash will be stored in $0 as vmcore, if kdump is properly configured."), path);
            else if (target.type === "ssh" || target.type == "nfs")
                verifyMessage = ' ' + cockpit.format(_("Results of the crash will be copied through $0 to $1 as vmcore, if kdump is properly configured."),
                    target.type === "ssh" ? "SSH" : "NFS", path);
        }

        show_modal_dialog(
            {
                title: _("Test kdump settings"),
                body: html`
                    <p>${_("Test kdump settings by crashing the kernel. This may take a while and the system might not automatically reboot. Do not purposefully crash the system while any important task is running.")}</p>
                    ${verifyMessage ? html`<p>${verifyMessage}</p>` : nothing}`,
                titleIconVariant: "warning",
            },
            {
                actions: [{
                    clicked: () => this.#client.crashKernel(),
                    caption: _("Crash system"),
                    style: 'danger',
                }],
            }
        );
    }

    #handleAutomationClick() {
        let kdumpconf = this.#client.exportConfig(this.#kdumpStatus.config);
        kdumpconf = kdumpconf.replaceAll('$', '\\$');

        let enableCrashKernel = '';
        if (this.#osRelease?.NAME?.includes('Fedora'))
            enableCrashKernel = '\n# A reboot will be required if crashkernel was not set before\nkdumpctl reset-crashkernel';

        let shell: string;
        if (this.#osRelease?.NAME?.includes('MicroOS')) {
            enableCrashKernel = '\n# A reboot will be required if crashkernel was not set before\ntransactional-update setup-kdump';
            shell = `\ncat > /etc/kdump.conf << EOF\n ${kdumpconf}\nEOF\n${enableCrashKernel}\n`;
        } else {
            shell = `\ncat > /etc/kdump.conf << EOF\n${kdumpconf}\nEOF\nsystemctl enable --now kdump.service\n${enableCrashKernel}\n`;
        }

        const isMicroOS = this.#osRelease?.NAME?.includes('MicroOS');
        const ansible = isMicroOS ? null : exportAnsibleTask(this.#kdumpStatus.config, this.#osRelease);

        const el = document.createElement('cockpit-modifications-export-dialog') as any;
        el.shell = shell;
        el.ansible = ansible;
        el.onClose = () => this.dialogs.close();
        this.dialogs.show(html`${el}`);
    }

    override render() {
        const status = this.#kdumpStatus;
        const serviceRunning = status?.target && status?.installed && status?.state === "running";
        const targetCanChange = status?.target && !status.target.multipleTargets &&
            ["local", "ssh", "nfs"].includes(status.target.type);

        // Location display
        let kdumpLocation = html`<span class="pf-v6-c-spinner pf-m-md" role="progressbar"></span> ${_("Loading...")}`;
        if (status?.target) {
            const target = status.target;
            if (target.multipleTargets)
                kdumpLocation = html`${_("invalid: multiple targets defined")}`;
            else {
                const path = getLocation(target, status.config);
                const typeLabels: Record<string, string> = {
                    local: cockpit.format(_("Local, $0"), path),
                    ssh: cockpit.format(_("Remote over SSH, $0"), path),
                    nfs: cockpit.format(_("Remote over NFS, $0"), path),
                    raw: _("Raw to a device"),
                    mount: _("On a mounted device"),
                    ftp: _("Remote over FTP"),
                    sftp: _("Remote over SFTP"),
                    cifs: _("Remote over CIFS/SMB"),
                };
                kdumpLocation = html`${typeLabels[target.type] || _("No configuration found")}`;
            }
        }

        // Reserved memory
        let reservedMemory;
        if (this.#kdumpMemory === undefined)
            reservedMemory = html`<span class="pf-v6-c-spinner pf-m-md" role="progressbar"></span> ${_("Reading...")}`;
        else if (this.#kdumpMemory === 0)
            reservedMemory = html`${_("None")}`;
        else if (typeof this.#kdumpMemory === 'number')
            reservedMemory = html`${cockpit.format_bytes(this.#kdumpMemory, { base2: true })}`;
        else
            reservedMemory = nothing;

        // Alert
        let alertMessage: any = nothing;
        let alertDetail: any = nothing;
        if (!this.#stateChanging && status?.installed !== undefined) {
            if (status.installed) {
                if (this.#kdumpMemory == 0) {
                    alertMessage = fmt_to_html(_("Kernel did not boot with the $0 setting"),
                        html`<code>crashkernel</code>`);
                    alertDetail = fmt_to_html(
                        _("Reserve memory at boot time by setting a '$0' option on the kernel command line. For example, append '$1' to $2 in $3 or use your distribution's kernel argument editor."),
                        html`<code>crashkernel</code>`, html`<code>crashkernel=512M</code>`,
                        html`<code>GRUB_CMDLINE_LINUX</code>`, html`<code>/etc/default/grub</code>`);
                } else if (status.state == "failed") {
                    alertMessage = html`
                        ${_("Service has an error")}
                        <pf-v6-button variant="link" inline
                            @click=${() => cockpit.jump("/system/services#/kdump.service", cockpit.transport.host)}>
                            ${_("more details")}
                        </pf-v6-button>`;
                }
            } else {
                alertMessage = _("Kdump service is not installed.");
                alertDetail = fmt_to_html(_("Install the $0 package."), html`<code>kexec-tools</code>`);
            }
        }

        return html`
            <pf-v6-page class="pf-m-no-sidebar">
                <pf-v6-page-main>
                    <div class="pf-v6-l-flex pf-m-align-items-center" style="gap: var(--pf-v6-global--spacer--md)">
                        <h2 class="pf-v6-u-font-size-3xl">${_("Kernel crash dump")}</h2>
                        ${this.#crashkernel ? html`
                            <pf-v6-switch
                                ?checked=${!!serviceRunning}
                                label=${serviceRunning ? _("Enabled") : _("Disabled")}
                                ?disabled=${this.#stateChanging}
                                aria-label=${_("kdump status")}
                                @change=${(e: Event) => this.#setServiceState(e, (e.target as any).checked)}>
                            </pf-v6-switch>
                        ` : html`<small>${_("Currently not supported")}</small>`}
                        ${targetCanChange && status?.config !== null && this.#osRelease !== null ? html`
                            <pf-v6-button id="kdump-automation-script" variant="secondary"
                                @click=${() => this.#handleAutomationClick()}>
                                ${_("View automation script")}
                            </pf-v6-button>
                        ` : nothing}
                    </div>
                </pf-v6-page-main>
                <pf-v6-page-main>
                    ${alertMessage !== nothing ? html`
                        <pf-v6-alert variant="danger" inline style="margin-bottom: var(--pf-v6-global--spacer--md)">
                            <span slot="header">${alertMessage}</span>
                            ${alertDetail}
                        </pf-v6-alert>
                    ` : nothing}

                    <pf-v6-card variant="plain">
                        <h4 slot="title">${_("Kdump settings")}</h4>
                        <dl class="pf-v6-c-description-list pf-m-horizontal-on-sm">
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${_("Reserved memory")}</dt>
                                <dd class="pf-v6-c-description-list__description">${reservedMemory}</dd>
                            </div>
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term">${_("Crash dump location")}</dt>
                                <dd class="pf-v6-c-description-list__description">
                                    <div class="pf-v6-l-flex" style="gap: var(--pf-v6-global--spacer--sm)">
                                        <span id="kdump-target-info">${kdumpLocation}</span>
                                        ${targetCanChange ? html`
                                            <pf-v6-button variant="link" inline id="kdump-change-target"
                                                @click=${() => this.#handleSettingsClick()}>
                                                ${_("Edit")}
                                            </pf-v6-button>` : nothing}
                                    </div>
                                </dd>
                            </div>
                            <div class="pf-v6-c-description-list__group">
                                <dt class="pf-v6-c-description-list__term"></dt>
                                <dd class="pf-v6-c-description-list__description">
                                    ${serviceRunning ? html`
                                        <cockpit-privileged-button variant="secondary" isDanger
                                            excuse=${_("The user $0 is not permitted to test crash the kernel")}
                                            @click=${() => this.#handleTestSettingsClick()}>
                                            ${_("Test configuration")}
                                        </cockpit-privileged-button>
                                    ` : html`
                                        <span title=${_("Test is only available while the kdump service is running.")}>
                                            <pf-v6-button variant="secondary" disabled>
                                                ${_("Test configuration")}
                                            </pf-v6-button>
                                        </span>
                                    `}
                                </dd>
                            </div>
                        </dl>
                    </pf-v6-card>
                </pf-v6-page-main>
            </pf-v6-page>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'kdump-page': KdumpPage;
        'kdump-settings-modal': KdumpSettingsModal;
    }
}
