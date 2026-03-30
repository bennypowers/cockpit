/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import cockpit from "cockpit";
import * as utils from "./utils.js";
import client from "./client.js";

import { dialog_open } from "./dialog.js";

const _ = cockpit.gettext;

/* checked - wraps a callback with error handling, spinning state, and
 * permission checks. Returns an event handler function.
 */
function checked(
    callback: () => Promise<void> | void,
    setSpinning?: (v: boolean) => void,
    excuse?: string,
) {
    return function(event: Event) {
        if (!event) return;

        if (event.type === 'click' && (event as MouseEvent).button !== 0)
            return;
        if (event.type === 'KeyDown' && (event as KeyboardEvent).key !== "Enter")
            return;

        event.stopPropagation();

        if (excuse) {
            dialog_open({ Title: _("Sorry"), Body: excuse });
            return;
        }

        const promise = client.run(callback);
        if (promise) {
            if (setSpinning) setSpinning(true);
            promise.finally(() => { if (setSpinning) setSpinning(false) });
            promise.catch(function(error: any) {
                console.warn(error.toString());
                dialog_open({ Title: _("Error"), Body: error.toString() });
            });
        }
    };
}

/* StorageControl - renders content gated by superuser permission.
 * If excuse is set, wraps in a tooltip-like span with title.
 * Returns nothing if superuser not allowed.
 */
function StorageControl(
    excuse: string | undefined,
    content: (excuse?: string) => TemplateResult,
): TemplateResult | typeof nothing {
    if (!client.superuser.allowed)
        return nothing;

    if (excuse) {
        return html`<span title=${excuse}>${content(excuse)}</span>`;
    } else {
        return content();
    }
}

/* StorageButton - a privileged action button.
 *
 * Usage: ${StorageButton({ onClick: () => ..., children: html`Label` })}
 *
 * Since this needs local spinning state, it's a custom element.
 */
@customElement('storage-button')
export class StorageButtonElement extends LitElement {
    @property() accessor id = '';
    @property() accessor kind = 'secondary';
    @property() accessor excuse = '';
    @property() accessor ariaLabel = '';
    @property({ type: Boolean }) accessor spinner = false;

    @state() accessor #spinning = false;

    // Set by parent via property
    onClick: (() => Promise<void> | void) | null = null;

    override createRenderRoot() { return this; }

    override render() {
        return StorageControl(this.excuse || undefined, (excuse) => html`
            <pf-v6-button id=${this.id || nothing}
                aria-label=${this.ariaLabel || nothing}
                variant=${this.kind}
                ?disabled=${!!excuse || (this.spinner && this.#spinning)}
                ?loading=${this.spinner ? this.#spinning : false}
                @click=${checked(
                    () => this.onClick?.(),
                    this.spinner ? (v: boolean) => { this.#spinning = v } : undefined,
                )}>
                <slot></slot>
            </pf-v6-button>`);
    }
}

/* Convenience function to create a StorageButton inline in templates.
 */
export function StorageButton({
    id, kind, excuse, onClick, children, ariaLabel, spinner,
}: {
    id?: string;
    kind?: string;
    excuse?: string;
    onClick: () => Promise<void> | void;
    children: TemplateResult | string;
    ariaLabel?: string;
    spinner?: boolean;
}): TemplateResult {
    return html`<storage-button
        id=${id || nothing}
        kind=${kind || 'secondary'}
        excuse=${excuse || nothing}
        ariaLabel=${ariaLabel || nothing}
        ?spinner=${!!spinner}
        .onClick=${onClick}>${children}</storage-button>`;
}

/* StorageLink - a privileged inline link button.
 */
export function StorageLink({
    id, excuse, onClick, children,
}: {
    id?: string;
    excuse?: string;
    onClick: () => Promise<void> | void;
    children: TemplateResult | string;
}): TemplateResult | typeof nothing {
    return StorageControl(excuse, (exc) => html`
        <pf-v6-button id=${id || nothing}
            variant="link" inline
            ?disabled=${!!exc}
            @click=${checked(onClick)}>
            ${children}
        </pf-v6-button>`);
}

/* StorageOnOff - switch for async actions with error handling.
 */
@customElement('storage-on-off')
export class StorageOnOffElement extends LitElement {
    @property() accessor excuse = '';
    @property() accessor ariaLabel = '';
    @property({ type: Boolean }) accessor state = false;

    @state() accessor #promise: Promise<any> | null = null;
    @state() accessor #goalState = false;

    // Set by parent via property
    onChange: ((val: boolean) => Promise<any> | void) | null = null;

    override createRenderRoot() { return this; }

    #onChange(val: boolean) {
        const promise = this.onChange?.(val);
        if (promise) {
            promise.catch((error: any) => {
                dialog_open({ Title: _("Error"), Body: error.toString() });
            }).finally(() => { this.#promise = null });
        }
        this.#promise = promise ?? null;
        this.#goalState = val;
    }

    override render() {
        return StorageControl(this.excuse || undefined, (excuse) => html`
            <pf-v6-switch
                ?checked=${this.#promise ? this.#goalState : this.state}
                aria-label=${this.ariaLabel || nothing}
                ?disabled=${!!(excuse || this.#promise)}
                @change=${(e: Event) => this.#onChange((e.target as any).checked)}>
            </pf-v6-switch>`);
    }
}

export function StorageOnOff({
    excuse, state: checked, onChange, "aria-label": ariaLabel,
}: {
    excuse?: string;
    state: boolean;
    onChange: (val: boolean) => Promise<any> | void;
    "aria-label"?: string;
}): TemplateResult {
    return html`<storage-on-off
        excuse=${excuse || nothing}
        ariaLabel=${ariaLabel || nothing}
        ?state=${checked}
        .onChange=${onChange}></storage-on-off>`;
}

/* StorageUsageBar - usage bar showing bytes used out of total.
 */
export function StorageUsageBar({
    stats, critical, block, offset, total, short: isShort,
}: {
    stats: [number, number] | null;
    critical?: number;
    block?: string;
    offset?: number;
    total?: number;
    short?: boolean;
}): TemplateResult | typeof nothing {
    if (!stats)
        return nothing;

    const fraction = stats[0] / stats[1];
    const off_fraction = (offset || 0) / stats[1];
    const total_fraction = (total || 0) / stats[1];
    const labelText = utils.format_fsys_usage(stats[0], stats[1]);

    return html`
        <div>
            <span class="usage-text pf-v6-u-text-nowrap">${labelText}</span>
            <div class="usage-bar${fraction > (critical || 0.95) ? ' usage-bar-danger' : ''}${isShort ? ' usage-bar-short' : ''}"
                 role="progressbar"
                 aria-valuemin="0" aria-valuemax=${stats[1]} aria-valuenow=${stats[0]}
                 aria-label=${cockpit.format(_("Usage of $0"), block || '')}
                 aria-valuetext=${labelText}>
                <div class="usage-bar-indicator usage-bar-other" aria-hidden="true"
                     style="width: ${total_fraction * 100}%"></div>
                <div class="usage-bar-indicator"
                     style="inset-inline-start: ${off_fraction * 100}%; width: ${fraction * 100}%"></div>
            </div>
        </div>`;
}

/* StorageSize - static size display that aligns with StorageUsageBar.
 */
export function StorageSize({ size }: { size: number }): TemplateResult {
    return html`
        <div>
            <span class="usage-text pf-v6-u-text-nowrap">${utils.fmt_size(size)}</span>
            <div class="usage-bar usage-bar-short usage-bar-empty"></div>
        </div>`;
}

/* StorageMenuItem - a dropdown item with permission gating.
 */
export function StorageMenuItem({
    onClick, danger, excuse, children, isDisabled,
}: {
    onClick: () => Promise<void> | void;
    danger?: boolean;
    excuse?: string;
    children: TemplateResult | string;
    isDisabled?: boolean;
}): TemplateResult {
    return html`
        <button class="pf-v6-c-menu__item${danger && !excuse ? ' delete-resource-dangerous' : ''}"
                ?disabled=${isDisabled || !!excuse}
                title=${excuse || nothing}
                @click=${checked(onClick, undefined, excuse)}>
            ${children}
        </button>`;
}

/* StorageBarMenu - a dropdown menu (kebab or bars icon) gated by superuser.
 */
@customElement('storage-bar-menu')
export class StorageBarMenuElement extends LitElement {
    @property() accessor label = '';
    @property({ type: Boolean }) accessor isKebab = false;

    @state() accessor #isOpen = false;

    override createRenderRoot() { return this; }

    override render() {
        if (!client.superuser.allowed)
            return nothing;

        return html`
            <pf-v6-dropdown
                ?open=${this.#isOpen}
                @toggle=${() => { this.#isOpen = !this.#isOpen }}
                @select=${() => { this.#isOpen = false }}>
                <pf-v6-button slot="trigger" variant="plain" aria-label=${this.label || nothing}>
                    ${this.isKebab
                        ? html`<pf-v6-icon icon="ellipsis-v" set="fas"></pf-v6-icon>`
                        : html`<pf-v6-icon icon="bars" set="fas" size="lg"></pf-v6-icon>`}
                </pf-v6-button>
                <slot></slot>
            </pf-v6-dropdown>`;
    }
}

export function StorageBarMenu({
    label, isKebab, menuItems,
}: {
    label?: string;
    isKebab?: boolean;
    menuItems: TemplateResult | TemplateResult[];
}): TemplateResult | typeof nothing {
    if (!client.superuser.allowed)
        return nothing;

    return html`<storage-bar-menu label=${label || nothing} ?isKebab=${!!isKebab}>
        ${menuItems}
    </storage-bar-menu>`;
}

declare global {
    interface HTMLElementTagNameMap {
        'storage-button': StorageButtonElement;
        'storage-on-off': StorageOnOffElement;
        'storage-bar-menu': StorageBarMenuElement;
    }
}
