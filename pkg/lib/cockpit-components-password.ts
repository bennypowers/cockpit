/*
 * Copyright (C) 2020 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { debounce } from 'throttle-debounce';

import './cockpit-components-password.scss';

const _ = cockpit.gettext;

interface PasswordQuality {
    value: number;
    message?: string | undefined;
}

export function password_quality(password: string, force?: boolean): Promise<PasswordQuality> {
    return new Promise((resolve, reject) => {
        cockpit.spawn(['/usr/bin/pwscore'], { err: "message" })
            .input(password)
            .done(function(content: string) {
                const quality = parseInt(content, 10);
                if (quality === 0 && !force)
                    reject(new Error(_("Password is too weak")));
                else
                    resolve({ value: quality, message: quality === 100 ? _("Excellent password") : undefined });
            })
            .fail(function(ex: any) {
                if (!force)
                    reject(new Error(ex.message || _("Password is not acceptable")));
                else
                    resolve({ value: 0 });
            });
    });
}

@customElement('cockpit-password-input')
export class PasswordFormFields extends LitElement {
    @property() accessor password_label = '';
    @property() accessor password_confirm_label = '';
    @property() accessor password_label_info = '';
    @property() accessor initial_password = '';
    @property() accessor error_password = '';
    @property() accessor error_password_confirm = '';
    @property() accessor idPrefix = '';

    @state() accessor #password = '';
    @state() accessor #passwordConfirm = '';
    @state() accessor #passwordStrength = -1;
    @state() accessor #passwordMessage = '';
    @state() accessor #passwordHidden = true;
    @state() accessor #passwordConfirmHidden = true;

    #debouncedPasswordQuality = debounce(300, (value: string) => {
        password_quality(value).catch(() => ({ value: 0 })).then((quality: PasswordQuality) => {
            this.#passwordStrength = quality.value;
            this.#passwordMessage = quality.message || '';
        });
    });

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        this.#password = this.initial_password || '';
    }

    #emitChange(field: 'password' | 'password_confirm', value: string) {
        this.dispatchEvent(new CustomEvent('change', {
            detail: { field, value },
            bubbles: true,
            composed: true,
        }));
    }

    #onPasswordChanged(value: string) {
        this.#password = value;
        this.#emitChange('password', value);

        if (value) {
            this.#debouncedPasswordQuality(value);
        } else {
            this.#passwordStrength = -1;
            this.#passwordMessage = '';
        }
    }

    #onConfirmChanged(value: string) {
        this.#passwordConfirm = value;
        this.#emitChange('password_confirm', value);
    }

    override render() {
        let variant: string;
        let message: string;
        let messageColor: string;
        if (this.#passwordStrength > 66) {
            variant = "success";
            messageColor = "pf-v6-u-success-color-200";
            message = _("Strong password");
        } else if (this.#passwordStrength > 33) {
            variant = "warning";
            messageColor = "pf-v6-u-warning-color-200";
            message = _("Acceptable password");
        } else {
            variant = "danger";
            messageColor = "pf-v6-u-danger-color-200";
            message = _("Weak password");
        }

        const passwordMessage = this.#passwordMessage || message;

        let passwordStrengthValue = this.#passwordStrength;
        if (this.#password !== '' && (passwordStrengthValue >= 0 && passwordStrengthValue < 25))
            passwordStrengthValue = 25;

        const variantClass = variant === "success" ? "pf-m-success"
            : variant === "warning" ? "pf-m-warning"
                : "pf-m-danger";

        return html`
            <div class="pf-v6-c-form__group" id="${this.idPrefix}-pw1-group">
                <div class="pf-v6-c-form__group-label">
                    <label class="pf-v6-c-form__label" for="${this.idPrefix}-pw1">
                        <span class="pf-v6-c-form__label-text">${this.password_label}</span>
                    </label>
                    ${this.password_label_info
                        ? html`<pf-v6-popover>
                            <pf-v6-button slot="trigger" variant="plain"
                                id="${this.password_label}-help-popup-button"
                                aria-label="${_("Help")}">
                                <pf-v6-icon icon="question-circle" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                            ${this.password_label_info}
                        </pf-v6-popover>`
                        : nothing}
                </div>
                <div class="pf-v6-c-form__group-control">
                    <div class="pf-v6-c-input-group">
                        <div class="pf-v6-c-input-group__item pf-m-fill">
                            <input class="pf-v6-c-form-control check-passwords"
                                type="${this.#passwordHidden ? 'password' : 'text'}"
                                id="${this.idPrefix}-pw1"
                                autocomplete="new-password"
                                .value=${this.#password}
                                @input=${(e: Event) => this.#onPasswordChanged((e.target as HTMLInputElement).value)} />
                        </div>
                        <div class="pf-v6-c-input-group__item">
                            <pf-v6-button variant="control"
                                @click=${() => { this.#passwordHidden = !this.#passwordHidden; }}
                                aria-label="${this.#passwordHidden ? _("Show password") : _("Hide password")}">
                                <pf-v6-icon icon="${this.#passwordHidden ? 'eye' : 'eye-slash'}" set="fas"></pf-v6-icon>
                            </pf-v6-button>
                        </div>
                    </div>
                    ${passwordStrengthValue >= 0
                        ? html`<div class="pf-v6-l-flex pf-m-space-items-sm">
                            <div class="pf-v6-l-flex__item">
                                <div class="pf-v6-c-progress pf-m-sm ${variantClass} pf-v6-u-pt-xs ct-password-strength-meter"
                                    id="${this.idPrefix}-meter"
                                    role="progressbar"
                                    aria-label="${_("password quality")}"
                                    aria-valuemin="0" aria-valuemax="100"
                                    aria-valuenow="${passwordStrengthValue}">
                                    <div class="pf-v6-c-progress__bar">
                                        <div class="pf-v6-c-progress__indicator" style="width: ${passwordStrengthValue}%"></div>
                                    </div>
                                </div>
                            </div>
                            <div class="pf-v6-l-flex__item">
                                <div id="${this.idPrefix}-password-meter-message"
                                    class="pf-v6-c-form__helper-text ${messageColor}"
                                    aria-live="polite">${passwordMessage}</div>
                            </div>
                        </div>`
                        : nothing}
                    ${this.error_password
                        ? html`<div class="pf-v6-c-form__helper-text">
                            <ul class="pf-v6-c-helper-text" aria-live="polite" id="password-error-message">
                                <li class="pf-v6-c-helper-text__item pf-m-warning">
                                    <span class="pf-v6-c-helper-text__item-text">${this.error_password}</span>
                                </li>
                            </ul>
                        </div>`
                        : nothing}
                </div>
            </div>

            ${this.password_confirm_label
                ? html`<div class="pf-v6-c-form__group" id="${this.idPrefix}-pw2-group">
                    <div class="pf-v6-c-form__group-label">
                        <label class="pf-v6-c-form__label" for="${this.idPrefix}-pw2">
                            <span class="pf-v6-c-form__label-text">${this.password_confirm_label}</span>
                        </label>
                    </div>
                    <div class="pf-v6-c-form__group-control">
                        <div class="pf-v6-c-input-group">
                            <div class="pf-v6-c-input-group__item pf-m-fill">
                                <input class="pf-v6-c-form-control"
                                    type="${this.#passwordConfirmHidden ? 'password' : 'text'}"
                                    id="${this.idPrefix}-pw2"
                                    autocomplete="new-password"
                                    .value=${this.#passwordConfirm}
                                    @input=${(e: Event) => this.#onConfirmChanged((e.target as HTMLInputElement).value)} />
                            </div>
                            <div class="pf-v6-c-input-group__item">
                                <pf-v6-button variant="control"
                                    @click=${() => { this.#passwordConfirmHidden = !this.#passwordConfirmHidden; }}
                                    aria-label="${this.#passwordConfirmHidden ? _("Show confirmation password") : _("Hide confirmation password")}">
                                    <pf-v6-icon icon="${this.#passwordConfirmHidden ? 'eye' : 'eye-slash'}" set="fas"></pf-v6-icon>
                                </pf-v6-button>
                            </div>
                        </div>
                        ${this.error_password_confirm
                            ? html`<cockpit-form-helper
                                .fieldId=${this.idPrefix + "-pw2"}
                                .helperTextInvalid=${this.error_password_confirm}
                            ></cockpit-form-helper>`
                            : nothing}
                    </div>
                </div>`
                : nothing}`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-password-input': PasswordFormFields;
    }
}
