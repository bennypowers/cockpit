/*
 * Copyright (C) 2022 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */
import cockpit from "cockpit";
import { LitElement, html, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { consume } from '@lit/context';
import { dialogsContext, type Dialogs } from "dialogs.js";

import './profiles-menu-dialog-body.js';
import '../../lib/cockpit-components-privileged.js';
import '../../lib/cockpit-components-inline-notification.js';

import "./cryptoPolicies.scss";

const _ = cockpit.gettext;

const displayProfileText = (profile: string) => profile === "DEFAULT" ? _("Default") : profile;
const isInconsistentPolicy = (policy: string, fipsEnabled: boolean) => (policy === "FIPS") !== fipsEnabled;

const getFipsConfigurable = () => cockpit.spawn(["/bin/sh", "-c", "command -v fips-mode-setup"], { error: "ignore" })
    .then(() => true).catch(() => false);

@customElement('crypto-policy-row')
export class CryptoPolicyRow extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #currentCryptoPolicy: string | null = null;
    @state() accessor #fipsEnabled: boolean | null = null;
    @state() accessor #fipsConfigurable: boolean | null = null;
    @state() accessor #shaSubPolicyAvailable: string | false | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.file("/proc/sys/crypto/fips_enabled").read()
            .then((content: string | null) => { this.#fipsEnabled = content ? content.trim() === "1" : false });
        getFipsConfigurable().then(v => { this.#fipsConfigurable = v });
        cockpit.file("/etc/crypto-policies/config")
            .watch(async (contents: string | null) => {
                try {
                    this.#currentCryptoPolicy = (await cockpit.spawn(["update-crypto-policies", "--show"])).trim();
                } catch {
                    const filteredContent = contents?.split('\n').filter(line => !line.startsWith("#")).join('\n');
                    this.#currentCryptoPolicy = filteredContent?.trim() ?? null;
                }
            });
        cockpit.file("/usr/share/crypto-policies/policies/modules/SHA1.pmod").read()
            .then((content: string | null) => { this.#shaSubPolicyAvailable = content ? content.trim() : false });
    }

    override render() {
        if (this.#currentCryptoPolicy === null || this.#fipsEnabled === null || this.#fipsConfigurable === null)
            return nothing;

        const policyRender = (this.#currentCryptoPolicy.startsWith("FIPS") && !this.#fipsConfigurable)
            ? html`<span id="crypto-policy-current">${displayProfileText(this.#currentCryptoPolicy)}</span>`
            : html`<cockpit-privileged-button buttonId="crypto-policy-button"
                        excuse=${_("The user $0 is not permitted to change cryptographic policies")}
                        variant="link"
                        @click=${() => this.dialogs.show(html`
                            <crypto-policy-dialog
                                .currentCryptoPolicy=${this.#currentCryptoPolicy}
                                .fipsEnabled=${this.#fipsEnabled}
                                .fipsConfigurable=${this.#fipsConfigurable}
                                .shaSubPolicyAvailable=${this.#shaSubPolicyAvailable}>
                            </crypto-policy-dialog>`)}>
                    ${displayProfileText(this.#currentCryptoPolicy)}
                </cockpit-privileged-button>`;

        return html`
            <tr class="pf-v6-c-table__tr">
                <th class="pf-v6-c-table__th" scope="row">${_("Cryptographic policy")}</th>
                <td class="pf-v6-c-table__td">${policyRender}</td>
            </tr>`;
    }
}

@customElement('crypto-policy-dialog')
export class CryptoPolicyDialog extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #error: any = undefined;
    @state() accessor #inProgress = false;
    @state() accessor #selected = '';

    accessor currentCryptoPolicy = '';
    accessor fipsEnabled = false;
    accessor fipsConfigurable = false;
    accessor reApply = false;
    accessor shaSubPolicyAvailable: string | false | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        this.#selected = this.currentCryptoPolicy;
    }

    override render() {
        const cryptopolicies: Record<string, any> = {
            DEFAULT: _("Recommended, secure settings for current threat models."),
            "DEFAULT:SHA1": _("DEFAULT with SHA-1 signature verification allowed."),
            LEGACY: _("Higher interoperability at the cost of an increased attack surface."),
            "LEGACY:AD-SUPPORT": _("LEGACY with Active Directory interoperability."),
            FIPS: _("Only use approved and allowed algorithms when booting in FIPS mode."),
            "FIPS:OSPP": _("FIPS with further Common Criteria restrictions."),
            FUTURE: _("Protects from anticipated near-term future attacks at the expense of interoperability."),
        };

        const policies = Object.keys(cryptopolicies)
            .filter(pol => pol.endsWith(':SHA1') ? this.shaSubPolicyAvailable : true)
            .filter(pol => pol.startsWith("FIPS") ? this.fipsConfigurable : true)
            .map(policy => ({
                name: policy,
                title: displayProfileText(policy),
                description: cryptopolicies[policy],
                active: !isInconsistentPolicy(policy, this.fipsEnabled) && policy === this.currentCryptoPolicy,
                inconsistent: isInconsistentPolicy(policy, this.fipsEnabled) && policy === this.currentCryptoPolicy,
                recommended: policy === 'DEFAULT',
            }));

        if (!(this.currentCryptoPolicy in cryptopolicies)) {
            policies.push({
                name: this.currentCryptoPolicy, title: displayProfileText(this.currentCryptoPolicy),
                description: _("Custom cryptographic policy"),
                active: !isInconsistentPolicy(this.currentCryptoPolicy, this.fipsEnabled),
                inconsistent: isInconsistentPolicy(this.currentCryptoPolicy, this.fipsEnabled),
                recommended: false,
            });
        }

        return html`
            <pf-v6-modal position="top" variant="medium" class="ct-m-stretch-body" ?open=${true}
                @close=${() => this.dialogs.close()} id="crypto-policy-dialog">
                <span slot="header">${_("Change cryptographic policy")}</span>
                ${this.#error ? html`<cockpit-modal-error .dialogError=${typeof this.#error == 'string' ? this.#error : this.#error.message}></cockpit-modal-error>` : nothing}
                <profiles-menu-dialog-body
                    .active_profile=${this.currentCryptoPolicy}
                    .profiles=${policies}
                    .isDisabled=${this.#inProgress}
                    @profile-select=${(e: CustomEvent) => { this.#selected = e.detail.name }}>
                </profiles-menu-dialog-body>
                ${this.#inProgress
                    ? html`<span slot="footer" class="pf-v6-l-flex pf-m-space-items-sm pf-m-align-items-center">${_("Applying new policy... This may take a few minutes.")}</span>`
                    : nothing}
                <pf-v6-button slot="footer" id="crypto-policy-save-reboot" variant="primary"
                    ?disabled=${this.#inProgress} ?loading=${this.#inProgress}
                    @click=${() => this.#setPolicy()}>
                    ${this.reApply ? _("Reapply and reboot") : _("Apply and reboot")}
                </pf-v6-button>
                <pf-v6-button slot="footer" variant="link" ?disabled=${this.#inProgress}
                    @click=${() => this.dialogs.close()}>
                    ${_("Cancel")}
                </pf-v6-button>
            </pf-v6-modal>`;
    }

    async #setPolicy() {
        this.#inProgress = true;
        try {
            if (this.#selected === "FIPS") {
                await cockpit.spawn(["fips-mode-setup", "--enable"], { superuser: "require", err: "message" });
            } else {
                if (this.fipsConfigurable)
                    await cockpit.spawn(["fips-mode-setup", "--disable"], { superuser: "require", err: "message" });
                await cockpit.spawn(["update-crypto-policies", "--set", this.#selected], { superuser: "require", err: "message" });
            }
            await cockpit.spawn(["shutdown", "--reboot", "now"], { superuser: "require", err: "message" });
        } catch (error) { this.#error = error; }
        finally { this.#inProgress = false; }
    }
}

@customElement('crypto-policy-status')
export class CryptoPolicyStatus extends LitElement {
    @consume({ context: dialogsContext, subscribe: true })
    accessor dialogs!: Dialogs;

    @state() accessor #currentCryptoPolicy: string | null = null;
    @state() accessor #fipsEnabled: boolean | null = null;
    @state() accessor #fipsConfigurable: boolean | null = null;

    override createRenderRoot() { return this; }

    override connectedCallback() {
        super.connectedCallback();
        cockpit.file("/etc/crypto-policies/state/current")
            .watch((content: string | null) => { this.#currentCryptoPolicy = content ? content.trim().split(':', 1)[0] : undefined as any });
        getFipsConfigurable().then(v => { this.#fipsConfigurable = v });
        cockpit.file("/proc/sys/crypto/fips_enabled").read()
            .then((content: string | null) => { this.#fipsEnabled = content ? content.trim() === "1" : false });
    }

    override render() {
        if (this.#currentCryptoPolicy === null || this.#fipsConfigurable === null) return nothing;
        if (!isInconsistentPolicy(this.#currentCryptoPolicy, this.#fipsEnabled!)) return nothing;

        return html`
            <li class="system-health-crypto-policies">
                <div class="pf-v6-l-flex pf-m-nowrap">
                    <div><pf-v6-icon icon="exclamation-triangle" set="fas" class="crypto-policies-health-card-icon"></pf-v6-icon></div>
                    <div>
                        <div id="inconsistent_crypto_policy">
                            ${this.#currentCryptoPolicy === "FIPS" ? _("FIPS is not properly enabled") : _("Cryptographic policy is inconsistent")}
                        </div>
                        <a href="#" class="pf-v6-c-button pf-m-link pf-m-inline pf-v6-u-font-size-sm"
                           @click=${(ev: Event) => {
                               ev.preventDefault();
                               this.dialogs.show(html`<crypto-policy-dialog
                                   .currentCryptoPolicy=${this.#currentCryptoPolicy}
                                   .fipsEnabled=${this.#fipsEnabled}
                                   .fipsConfigurable=${this.#fipsConfigurable}
                                   .reApply=${true}></crypto-policy-dialog>`);
                           }}>
                            ${_("Review cryptographic policy")}
                        </a>
                    </div>
                </div>
            </li>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'crypto-policy-row': CryptoPolicyRow;
        'crypto-policy-dialog': CryptoPolicyDialog;
        'crypto-policy-status': CryptoPolicyStatus;
    }
}
