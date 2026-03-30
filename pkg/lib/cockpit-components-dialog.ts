/*
 * Copyright (C) 2016 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import cockpit from 'cockpit';
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'cockpit-components-dialog.scss';

const _ = cockpit.gettext;

/* Callback to update progress message and optional cancel function */
type ProgressCallback = (msg: string, cancel?: (() => void) | null) => void;

/* A single action for the dialog footer */
export interface DialogAction {
    clicked: (updateProgress: ProgressCallback) => Promise<void>;
    caption?: string;
    disabled?: boolean;
    style?: string;
    danger?: boolean;
}

export interface DialogCancelButton {
    text?: string;
    variant?: string;
}

export interface DialogFooterProps {
    actions: DialogAction[];
    cancel_clicked?: () => void;
    cancel_button?: DialogCancelButton;
    idle_message?: TemplateResult | string;
    dialog_done?: (success: boolean) => void;
    set_error: (error: unknown) => void;
    extra_element?: TemplateResult;
}

export interface DialogProps {
    title?: string;
    body?: TemplateResult;
    static_error?: string;
    id?: string;
    variant?: string;
    titleIconVariant?: string;
    helpLink?: string;
    helpMessage?: TemplateResult | string;
}

@customElement('cockpit-dialog-footer')
export class CockpitDialogFooter extends LitElement {
    @property({ attribute: false }) accessor actions: DialogAction[] = [];
    @property({ attribute: false }) accessor cancel_clicked: (() => void) | undefined;
    @property({ attribute: false }) accessor cancel_button: DialogCancelButton | undefined;
    @property({ attribute: false }) accessor idle_message: TemplateResult | string | undefined;
    @property({ attribute: false }) accessor dialog_done: ((success: boolean) => void) | undefined;
    @property({ attribute: false }) accessor set_error!: (error: unknown) => void;
    @property({ attribute: false }) accessor extra_element: TemplateResult | undefined;

    @state() accessor #actionInProgress = false;
    @state() accessor #actionProgressMessage = '';
    @state() accessor #actionProgressCancel: (() => void) | null = null;
    @state() accessor #actionCanceled = false;
    @state() accessor #actionCaptionInProgress = '';

    override createRenderRoot() {
        return this;
    }

    #updateProgress(msg: string, cancel?: (() => void) | null) {
        this.#actionProgressMessage = msg;
        this.#actionProgressCancel = cancel ?? null;
    }

    #actionClick(handler: DialogAction['clicked'], caption: string, e?: Event) {
        this.#actionProgressMessage = '';
        this.#actionInProgress = true;
        this.#actionCaptionInProgress = caption;
        this.#actionCanceled = false;

        const p = handler((msg, cancel) => this.#updateProgress(msg, cancel))
            .then(() => {
                this.set_error(null);
                this.#actionInProgress = false;
                if (this.dialog_done)
                    this.dialog_done(true);
            })
            .catch((error: unknown) => {
                if (this.#actionCanceled) {
                    if (this.dialog_done)
                        this.dialog_done(false);
                } else {
                    this.set_error(error);
                    this.#actionInProgress = false;
                }
                /* Always log global dialog errors for easier debugging */
                if (error) {
                    const err = error as Error;
                    console.warn(err.message || String(error));
                }
            });

        if ((p as unknown as { progress?: ProgressCallback }).progress)
            (p as unknown as { progress: ProgressCallback }).progress(
                (msg, cancel) => this.#updateProgress(msg, cancel));

        if (e)
            e.stopPropagation();
    }

    #cancelClick(e?: Event) {
        this.#actionCanceled = true;

        if (this.cancel_clicked)
            this.cancel_clicked();

        // an action might be in progress, let that handler decide what to do if they added a cancel function
        if (this.#actionInProgress && this.#actionProgressCancel) {
            this.#actionProgressCancel();
            return;
        }

        if (this.dialog_done)
            this.dialog_done(false);
        if (e)
            e.stopPropagation();
    }

    override render() {
        const cancelText = this.cancel_button?.text ?? _("Cancel");
        const cancelVariant = this.cancel_button?.variant ?? "link";

        const actionsDisabled = this.#actionInProgress;
        const cancelDisabled = this.#actionInProgress && !this.#actionProgressCancel;

        let waitElement;
        if (this.#actionInProgress) {
            waitElement = html`<div class="dialog-wait-ct">
                <span>${this.#actionProgressMessage}</span>
            </div>`;
        } else if (this.idle_message) {
            waitElement = html`<div class="dialog-wait-ct">
                ${this.idle_message}
            </div>`;
        }

        return html`
            ${this.extra_element ?? nothing}
            ${this.actions.map(action => {
                const caption = action.caption ?? _("Ok");
                let variant = action.style || "secondary";
                if (variant === "primary" && action.danger)
                    variant = "danger";
                const isLoading = this.#actionInProgress && this.#actionCaptionInProgress === caption;
                return html`
                    <pf-v6-button slot="footer"
                        class="apply"
                        variant=${variant}
                        ?loading=${isLoading}
                        ?danger=${action.danger ?? false}
                        ?disabled=${actionsDisabled || (action.disabled ?? false)}
                        @click=${(e: Event) => this.#actionClick(action.clicked, caption, e)}
                    >${caption}</pf-v6-button>`;
            })}
            <pf-v6-button slot="footer" variant=${cancelVariant} class="cancel"
                ?disabled=${cancelDisabled}
                @click=${(e: Event) => this.#cancelClick(e)}
            >${cancelText}</pf-v6-button>
            ${waitElement ?? nothing}
        `;
    }
}

@customElement('cockpit-legacy-dialog')
export class CockpitLegacyDialog extends LitElement {
    @property() accessor title = '';
    @property({ attribute: false }) accessor body: TemplateResult | undefined;
    @property() accessor static_error = '';
    @property() accessor error = '';
    @property() accessor dialogId = '';
    @property() accessor variant = 'medium';
    @property() accessor titleIconVariant = '';
    @property() accessor helpLink = '';
    @property({ attribute: false }) accessor helpMessage: TemplateResult | string | undefined;
    @property({ attribute: false }) accessor footer: TemplateResult | undefined;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();
        // For the scenario that cockpit-storage is used inside anaconda Web UI
        window.sessionStorage.setItem("cockpit_has_modal", "true");

        // if we used a button to open this, make sure it's not focused anymore
        if (document.activeElement instanceof HTMLElement)
            document.activeElement.blur();
    }

    override disconnectedCallback() {
        super.disconnectedCallback();
        window.sessionStorage.setItem("cockpit_has_modal", "false");
    }

    override render() {
        const errorMsg = this.error || this.static_error;
        const errorAlert = errorMsg
            ? html`<pf-v6-alert variant="danger" inline>
                       <span slot="header">${errorMsg}</span>
                   </pf-v6-alert>`
            : nothing;

        let helpTrigger = nothing;
        if (this.helpMessage) {
            const footerContent = this.helpLink
                ? html`<a href=${this.helpLink} target="_blank" rel="noopener noreferrer">
                           ${_("Learn more")} <pf-v6-icon icon="external-link-alt" set="fas"></pf-v6-icon>
                       </a>`
                : nothing;

            helpTrigger = html`
                <pf-v6-popover>
                    <pf-v6-button slot="trigger" variant="plain" aria-label=${_("Learn more")}>
                        <pf-v6-icon icon="question-circle" set="fas"></pf-v6-icon>
                    </pf-v6-button>
                    ${this.helpMessage}
                    ${footerContent !== nothing ? html`<span slot="footer">${footerContent}</span>` : nothing}
                </pf-v6-popover>`;
        }

        return html`
            <pf-v6-modal open position="top" variant=${this.variant || "medium"}
                         id=${this.dialogId || nothing}
                         @cancel=${(e: Event) => e.preventDefault()}>
                <span slot="header">${this.title} ${helpTrigger}</span>
                <div class="pf-v6-l-stack pf-m-gutter">
                    ${errorAlert}
                    <div class="pf-v6-l-stack__item">
                        ${this.body ?? nothing}
                    </div>
                </div>
                ${this.footer ?? nothing}
            </pf-v6-modal>`;
    }
}

/* Create and show a dialog
 * For this, create a containing DOM node at the body level.
 * The returned object has the following methods:
 *     - setFooterProps: replace the current footerProps and render
 *     - setProps: replace the current props and render
 *     - close: close the dialog and remove from DOM
 * The DOM node is freed once the dialog has closed.
 */
export function show_modal_dialog(props: DialogProps, footerProps: Omit<DialogFooterProps, 'set_error'> & { set_error?: DialogFooterProps['set_error']; dialog_done?: (success: boolean) => void }) {
    const dialogName = 'cockpit_modal_dialog';
    // don't allow nested dialogs, just close whatever is open
    const curElement = document.getElementById(dialogName);
    if (curElement) {
        curElement.remove();
    }

    // create the dialog element
    const dialogEl = document.createElement('cockpit-legacy-dialog') as CockpitLegacyDialog;
    dialogEl.id = dialogName;
    document.body.appendChild(dialogEl);

    // register our own on-close callback
    let origCallback: ((success: boolean) => void) | undefined;
    const closeCallback = function(success: boolean) {
        if (origCallback)
            origCallback(success);
        dialogEl.remove();
    };

    let error: string | null = null;

    const dialogObj = {
        props: props as DialogProps,
        footerProps: null as DialogFooterProps | null,
        render() {
            if (!dialogEl.offsetParent)
                return;

            // Apply dialog props
            dialogObj.props = dialogObj.props || {};
            dialogEl.title = dialogObj.props.title || '';
            dialogEl.body = dialogObj.props.body;
            dialogEl.static_error = dialogObj.props.static_error || '';
            dialogEl.dialogId = dialogObj.props.id || '';
            dialogEl.variant = dialogObj.props.variant || 'medium';
            dialogEl.helpLink = dialogObj.props.helpLink || '';
            dialogEl.helpMessage = dialogObj.props.helpMessage;
            dialogEl.error = error || '';

            // Build footer from footer props
            if (dialogObj.footerProps) {
                const fp = dialogObj.footerProps;
                const footerEl = document.createElement('cockpit-dialog-footer') as CockpitDialogFooter;
                footerEl.setAttribute('slot', 'footer');
                footerEl.actions = fp.actions;
                footerEl.cancel_clicked = fp.cancel_clicked;
                footerEl.cancel_button = fp.cancel_button;
                footerEl.idle_message = fp.idle_message;
                footerEl.dialog_done = fp.dialog_done;
                footerEl.set_error = fp.set_error;
                footerEl.extra_element = fp.extra_element;

                dialogEl.footer = html`
                    ${fp.extra_element ?? nothing}
                    <cockpit-dialog-footer
                        .actions=${fp.actions}
                        .cancel_clicked=${fp.cancel_clicked}
                        .cancel_button=${fp.cancel_button}
                        .idle_message=${fp.idle_message}
                        .dialog_done=${fp.dialog_done}
                        .set_error=${fp.set_error}
                        .extra_element=${fp.extra_element}
                    ></cockpit-dialog-footer>`;
            }
        },
        setFooterProps(fp: typeof footerProps) {
            dialogObj.footerProps = fp as DialogFooterProps;
            if (dialogObj.footerProps.dialog_done !== closeCallback) {
                origCallback = dialogObj.footerProps.dialog_done;
                dialogObj.footerProps.dialog_done = closeCallback;
            }
            dialogObj.footerProps.set_error = (e: unknown) => {
                if (typeof e === 'object' && e !== null) {
                    const err = e as Error;
                    error = err.message || String(e);
                } else {
                    error = e as string | null;
                }
                dialogObj.render();
            };
            dialogObj.render();
        },
        setProps(p: DialogProps) {
            dialogObj.props = p;
            dialogObj.render();
        },
        close() {
            dialogEl.remove();
        }
    };

    dialogObj.setFooterProps(footerProps);
    dialogObj.setProps(props);
    dialogObj.render();

    return dialogObj;
}

export function apply_modal_dialog(event: Event) {
    const target = event.target as HTMLElement;
    const dialog = target?.closest("[role=dialog]") ?? target?.closest("pf-v6-modal");
    const button = dialog?.querySelector("button.apply, pf-v6-button.apply");

    if (button) {
        const clickEvent = new MouseEvent('click', {
            view: window,
            bubbles: true,
            cancelable: true,
            button: 0
        });
        button.dispatchEvent(clickEvent);
    }

    event.preventDefault();
    return false;
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-legacy-dialog': CockpitLegacyDialog;
        'cockpit-dialog-footer': CockpitDialogFooter;
    }
}
