/*
 * Copyright (C) 2025 Red Hat, Inc.
 *
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

/** Dialog Implementation Convenience Kit **/

/* TODOs:

   - progress reporting
   - array splicing via value handles
   - different validation rules for different actions
 */

/* This is a framework for conveniently implementing dialogs. It is
   meant to save us from having to think through all the details every
   time of how a dialog should work exactly and to allow us to just
   get on with the business logic.

   The framework has two parts (like git): plumbing and porcelain.

   The plumbing takes care of the state management of dialog values,
   asynchronous and debounced input validation, progress feedback and
   errors from actions, etc. It's basically a couple of rather
   complicated JavaScript classes that work in the background.  This
   is the part we don't want to implement from scratch for every
   dialog.

   The porcelain is a set of Lit elements and template functions that
   integrate with the plumbing. They are usually very straightforward
   and easy to write. If none of the existing ones works for you, just
   write a new one that does. But they are boilerplatey, so having
   common ones for common things like text input fields makes a lot of
   sense, too.

   PLUMBING API

   The central piece of the plumbing API is the DialogState class (and
   its factory functions createDialogState / createDialogState_async).
   You can think of it as state management on steroids.

   - dlg = createDialogState(init, validate)

   Creates a new DialogState instance. The values of the input fields
   of a dialog are stored in a JavaScript object, and that object is
   initialized to "init", or the result of calling "init" if it is a
   function.

   The "validate" parameter is a function that performs input
   validation.

   - createDialogState_async(init, validate) -> Promise

   Async variant. Returns a promise that resolves to DialogState or
   rejects with DialogError.

   - dlg.field(name) / dlg.top() / dlg.values / handle.get() /
     handle.set() / handle.sub() / handle.at() / handle.map() /
     handle.forEach() / handle.remove() / handle.add()

   All unchanged from the original API.

   - dlg.run_action(func), dlg.validate(), dlg.set_cancel(func)

   All unchanged from the original API.

   PORCELAIN GALLERY (Lit elements and template functions)

   - dialog-error-message: Shows error alert from dlg.error
   - dialog-action-button: Apply button
   - dialog-cancel-button: Cancel button
   - dialog-text-input: Text input with FormGroup
   - dialog-password-input: Password input with visibility toggle
   - dialog-checkbox: Checkbox with FormGroup
   - dialog-radio-select: Radio button group
   - dialog-dropdown-select: FormSelect dropdown
   - dialog-dropdown-select-object: FormSelect for arbitrary types
   - dialog-helper-text: Validation/warning/explanation text
 */

import { LitElement, html, nothing, type TemplateResult } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { EventEmitter } from 'cockpit/event';

import cockpit from "cockpit";

const _ = cockpit.gettext;

function debug(...args: unknown[]) {
    if (window.debugging == "all" || window.debugging?.includes("dialog"))
        console.debug("dialog:", ...args);
}

type ArrayElement<ArrayType> =
  ArrayType extends readonly (infer ElementType)[] ? ElementType : never;

function toSpliced<T>(arr: T[], start: number, deleteCount: number, ...rest: T[]): T[] {
    const copy = [...arr];
    copy.splice(start, deleteCount, ...rest);
    return copy;
}

export class DialogField<T> {
    /* eslint-disable no-use-before-define */
    #dialog: DialogState<unknown>;
    /* eslint-enable */
    #getter: () => T;
    #setter: (val: T) => void;
    #path: string;

    constructor(
        dialog: DialogState<unknown>,
        getter: () => T,
        setter: (val: T) => void,
        path: string
    ) {
        this.#dialog = dialog;
        this.#getter = getter;
        this.#setter = setter;
        this.#path = path;
    }

    validation_text(): string | undefined {
        return this.#dialog._get_validation(this.#path);
    }

    get(): T {
        return this.#getter();
    }

    set(val: T): void {
        this.#setter(val);
    }

    id(tag: string = "field"): string {
        return "dialog-" + tag + "-" + this.#path;
    }

    map<X>(func: (val: DialogField<ArrayElement<T>>, index: number) => X): X[] {
        const val = this.get();
        if (Array.isArray(val)) {
            return val.map((_, i) => func(this.sub(i as keyof T) as DialogField<ArrayElement<T>>, i));
        } else
            return [];
    }

    forEach(func: (val: DialogField<ArrayElement<T>>, index: number) => void): void {
        const val = this.get();
        if (Array.isArray(val)) {
            val.forEach((_, i) => func(this.sub(i as keyof T) as DialogField<ArrayElement<T>>, i));
        }
    }

    remove(index: number) {
        const val = this.get();
        if (Array.isArray(val)) {
            for (let j = index; j < val.length - 1; j++)
                this.#dialog._rename_validation_state(this.#path, j + 1, j);
            this.set(toSpliced(val, index, 1) as T);
        }
    }

    add(item: ArrayElement<T>) {
        const val = this.get();
        if (Array.isArray(val)) {
            this.set(val.concat(item) as T);
        }
    }

    sub<K extends keyof T>(tag: K, update_func?: ((val: T[K]) => void) | undefined): DialogField<T[K]> {
        return new DialogField<T[K]>(
            this.#dialog,
            () => this.get()[tag],
            (val) => {
                const container = this.get();
                if (Array.isArray(container) && typeof tag == "number")
                    this.#setter(toSpliced(container, tag, 1, val) as T);
                else
                    this.#setter({ ...container, [tag]: val });
                if (update_func)
                    update_func(val);
            },
            this.#path ? this.#path + "." + String(tag) : String(tag)
        );
    }

    at<TT extends T>(witness: TT): DialogField<TT> {
        cockpit.assert(Object.is(witness, this.get()));
        return new DialogField<TT>(
            this.#dialog,
            () => this.get() as TT,
            (val) => {
                this.#setter(val);
            },
            this.#path,
        );
    }

    validate(func: (val: T) => string | undefined): void {
        const val = this.get();
        this.#dialog._validate_value(this.#path, val, () => func(val));
    }

    validate_async(debounce: number, func: (val: T) => Promise<string | undefined>): void {
        const val = this.get();
        this.#dialog._validate_value_async(this.#path, val, debounce, () => func(val));
    }
}

interface DialogValidationState {
    path: string;
    cached_value: unknown;
    cached_result: string | undefined;
    timeout_id: number;
    promise: Promise<void> | undefined;
    round_id: unknown;
}

interface DialogStateEvents {
    changed(): void;
}

export class DialogState<V> extends EventEmitter<DialogStateEvents> {
    values: V;

    busy: boolean = false;
    actions_disabled: boolean = false;
    cancel_disabled: boolean = false;
    cancel_function: (() => void) | null = null;

    error: unknown = null;

    #validation_failed: boolean = false;
    #online_validation: boolean = false;
    #action_running: boolean = false;
    #validation: Record<string, string | undefined> = { };
    #validation_state: Record<string, DialogValidationState> = { };

    /* eslint-disable no-use-before-define */
    #validate_callback: undefined | ((dlg: DialogState<V>) => void);
    /* eslint-enable */

    constructor(init: V, validate: undefined | ((dlg: DialogState<V>) => void)) {
        super();
        this.#validate_callback = validate;
        this.values = init;
    }

    #update() {
        this.busy = this.#action_running;
        this.actions_disabled = this.#action_running || this.#validation_failed;
        this.cancel_disabled = this.#action_running && !this.cancel_function;
        this.emit("changed");
    }

    /* VALIDATION */

    #trigger_validation(): void {
        debug("trigger validation");
        if (!this.#validate_callback)
            return;
        this.#validation = { };
        this.#validation_failed = false;
        this.#validate_callback(this);
        this.#update();
    }

    #set_validation(path: string, result: string | undefined) {
        if (result) {
            this.#validation[path] = result;
            this.#validation_failed = true;
            this.#online_validation = true;
            this.#update();
        }
    }

    _get_validation(path: string): string | undefined {
        if (path in this.#validation)
            return this.#validation[path];
        else
            return undefined;
    }

    #get_validation_state(path: string): DialogValidationState {
        if (!(path in this.#validation_state))
            this.#validation_state[path] = {
                path,
                cached_value: undefined,
                cached_result: undefined,
                timeout_id: 0,
                promise: undefined,
                round_id: undefined,
            };
        return this.#validation_state[path];
    }

    #set_validation_state_result(
        state: DialogValidationState,
        val: unknown,
        result: string | undefined,
    ) {
        state.cached_value = val;
        state.cached_result = result;
        state.timeout_id = 0;
        state.promise = undefined;
        state.round_id = undefined;
        this.#set_validation(state.path, result);
    }

    #probe_validation_state_cache(state: DialogValidationState, val: unknown): boolean {
        if (Object.is(state.cached_value, val)) {
            state.round_id = this.#get_current_validation_round_id();
            debug("cache hit", state.path, state.cached_result);
            this.#set_validation(state.path, state.cached_result);
            return true;
        } else
            return false;
    }

    _validate_value(path: string, val: unknown, func: () => string | undefined): void {
        const state = this.#get_validation_state(path);
        if (!this.#probe_validation_state_cache(state, val)) {
            const result = func();
            debug("sync validate", state.path, result);
            this.#set_validation_state_result(state, val, result);
        }
    }

    #get_current_validation_round_id(): unknown {
        return this.#validation;
    }

    #is_current_validation_round_id(id: unknown): boolean {
        return Object.is(id, this.#validation);
    }

    #set_validation_state_timeout(
        state: DialogValidationState,
        val: unknown,
        delay: number,
        func: () => void,
    ) {
        if (state.timeout_id) {
            debug("timeout cancel", state.path);
            window.clearTimeout(state.timeout_id);
            state.timeout_id = 0;
        }
        if (this.#action_running || delay == 0) {
            func();
        } else {
            state.cached_value = val;
            state.cached_result = undefined;
            state.timeout_id = window.setTimeout(
                () => {
                    debug("timeout", state.path);
                    if (!this.#validation_state_is_current(state)) {
                        debug("timeout outdated", state.path);
                        return;
                    }
                    func();
                },
                delay);
            state.promise = undefined;
            state.round_id = this.#get_current_validation_round_id();
        }
    }

    #set_validation_state_promise(
        state: DialogValidationState,
        val: unknown,
        prom: Promise<void>,
    ) {
        state.cached_value = val;
        state.cached_result = undefined;
        state.timeout_id = 0;
        state.promise = prom;
        state.round_id = this.#get_current_validation_round_id();
    }

    #validation_state_is_current(state: DialogValidationState, prom?: Promise<void>): boolean {
        return (
            (!prom || Object.is(state.promise, prom)) &&
                this.#is_current_validation_round_id(state.round_id)
        );
    }

    _validate_value_async(path: string, val: unknown, debounce: number, func: () => Promise<string | undefined>): void {
        const state = this.#get_validation_state(path);
        if (!this.#probe_validation_state_cache(state, val)) {
            debug("async validate start debounce", state.path, val);
            this.#set_validation_state_timeout(
                state,
                val,
                debounce,
                () => {
                    debug("async validate start promise", state.path, val);
                    const prom =
                        func()
                                .catch(
                                    ex => {
                                        console.error(ex);
                                        return undefined;
                                    }
                                )
                                .then(
                                    result => {
                                        if (this.#validation_state_is_current(state, prom)) {
                                            debug("async validate done", state.path, result);
                                            this.#set_validation_state_result(state, val, result);
                                        } else {
                                            debug("promise outdated", state.path);
                                        }
                                    }
                                );
                    this.#set_validation_state_promise(state, val, prom);
                }
            );
        }
    }

    _rename_validation_state(path: string, from: number, to: number) {
        const from_path = path + "." + String(from);
        const to_path = path + "." + String(to);
        if (from_path in this.#validation_state) {
            debug("rename", from_path, to_path);
            this.#validation_state[to_path] = this.#validation_state[from_path];
            this.#validation_state[to_path].path = to_path;
            delete this.#validation_state[from_path];
        }
        for (const k in this.#validation_state) {
            if (k.indexOf(from_path + ".") == 0) {
                const to = to_path + k.substring(from_path.length);
                debug("rename", k, to);
                this.#validation_state[to] = this.#validation_state[k];
                this.#validation_state[to].path = to;
                delete this.#validation_state[k];
            }
        }
    }

    async validate(): Promise<boolean> {
        this.#cancel_all_validation_timeouts();
        this.#trigger_validation();
        await this.#wait_for_validation_promises();
        return !this.#validation_failed;
    }

    #cancel_all_validation_timeouts() {
        for (const p in this.#validation_state) {
            const state = this.#validation_state[p];
            if (state.timeout_id) {
                debug("timeout bulk cancel", p);
                window.clearTimeout(state.timeout_id);
                delete this.#validation_state[p];
            }
        }
    }

    async #wait_for_validation_promises(): Promise<void> {
        for (const path in this.#validation_state) {
            const state = this.#validation_state[path];
            if (state.promise) {
                debug("waiting for promise", path);
                await state.promise;
                debug("waiting for promise done", path);
            }
        }
    }

    set_cancel(cancel: (() => void) | null) {
        this.cancel_function = cancel;
        this.#update();
    }

    async run_action(func: (vals: V) => Promise<void>): Promise<boolean> {
        this.error = null;
        this.cancel_function = null;
        this.#action_running = true;
        this.#update();
        if (!await this.validate()) {
            this.#action_running = false;
            this.#update();
            return false;
        }

        try {
            await func(this.values);
        } catch (ex) {
            console.error(String(ex));
            this.error = ex;
        }

        this.cancel_function = null;
        this.#action_running = false;
        this.#update();

        return !this.error;
    }

    top(update_func?: ((val: V) => void) | undefined): DialogField<V> {
        return new DialogField<V>(
            this as DialogState<unknown>,
            () => this.values,
            (val) => {
                debug("set", val);
                if (this.#action_running) {
                    debug("set denied");
                    return;
                }
                this.values = val;
                this.#update();
                if (this.#online_validation)
                    this.#trigger_validation();
                if (update_func)
                    update_func(val);
            },
            "");
    }

    field<K extends keyof V>(tag: K, update_func?: ((val: V[K]) => void) | undefined): DialogField<V[K]> {
        return this.top().sub(tag, update_func);
    }
}

export class DialogError {
    title: string;
    details: string | TemplateResult;

    constructor(title: string, details?: string | TemplateResult) {
        this.title = title;
        this.details = details ?? '';
    }

    toString() {
        return this.title + ": " + String(this.details);
    }

    static fromError(title: string, err: unknown) {
        if (err && typeof err == "object" && "message" in err && typeof err.message == "string") {
            return new DialogError(title, err.message);
        } else {
            return new DialogError(title, String(err));
        }
    }
}

/* Factory functions replacing the React hooks */

export function createDialogState<V extends object>(
    init: V | (() => V),
    validate?: undefined | ((dlg: DialogState<V>) => void),
): DialogState<V> {
    return new DialogState(
        typeof init == "function" ? (init as () => V)() : init,
        validate,
    );
}

export async function createDialogState_async<V extends object>(
    init: () => Promise<V>,
    validate?: undefined | ((dlg: DialogState<V>) => void),
): Promise<DialogState<V>> {
    try {
        return new DialogState<V>(await init(), validate);
    } catch (ex) {
        if (ex instanceof DialogError)
            throw ex;
        else
            throw DialogError.fromError(_("Error during initialization"), ex);
    }
}

/* Keep the old names as aliases for backward compatibility with React consumers */
export { createDialogState as useDialogState };
export { createDialogState_async as useDialogState_async };

// Common elements

@customElement('dialog-error-message')
export class DialogErrorMessageElement extends LitElement {
    @property({ attribute: false }) accessor dialog: DialogState<unknown> | DialogError | null = null;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const err = (!this.dialog || this.dialog instanceof DialogError) ? this.dialog : this.dialog.error;
        if (!err)
            return nothing;

        let title: string;
        let details: string | TemplateResult;

        if (err instanceof DialogError) {
            title = err.title;
            details = err.details;
        } else if (err && typeof err == "object" && "message" in err && typeof err.message == "string") {
            title = _("Failed");
            details = err.message;
        } else {
            title = _("Failed");
            details = String(err);
        }

        return html`
            <pf-v6-alert
                id="dialog-error-message"
                variant="danger"
                inline
            >
                <span slot="header">${title}</span>
                ${details}
            </pf-v6-alert>`;
    }
}

/* Template function variant for inline use */
export function DialogErrorMessage<V>(dialog: DialogState<V> | DialogError | null): TemplateResult | typeof nothing {
    if (!dialog)
        return nothing;
    return html`<dialog-error-message .dialog=${dialog}></dialog-error-message>`;
}

@customElement('dialog-action-button')
export class DialogActionButtonElement extends LitElement {
    @property({ attribute: false }) accessor dialog: DialogState<unknown> | DialogError | null = null;
    @property({ attribute: false }) accessor action: ((values: unknown) => Promise<void>) | null = null;
    @property({ attribute: false }) accessor onClose: (() => void) | undefined;
    @property() accessor variant = 'primary';
    @property({ type: Boolean }) accessor danger = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const dlg = this.dialog;
        return html`
            <pf-v6-button
                slot="footer"
                id="dialog-apply"
                ?loading=${!!dlg && !(dlg instanceof DialogError) && dlg.busy}
                ?disabled=${!dlg || dlg instanceof DialogError || dlg.actions_disabled}
                variant=${this.variant}
                ?danger=${this.danger}
                @click=${async () => {
                    cockpit.assert(dlg && !(dlg instanceof DialogError));
                    cockpit.assert(this.action);
                    if (await dlg.run_action(this.action) && this.onClose)
                        this.onClose();
                }}
            ><slot></slot></pf-v6-button>`;
    }
}

/* Template function variant */
export function DialogActionButton<V>(
    dialog: DialogState<V> | DialogError | null,
    action: (values: V) => Promise<void>,
    label: string | TemplateResult,
    onClose?: () => void,
): TemplateResult {
    return html`
        <dialog-action-button
            .dialog=${dialog}
            .action=${action}
            .onClose=${onClose}
        >${label}</dialog-action-button>`;
}

@customElement('dialog-cancel-button')
export class DialogCancelButtonElement extends LitElement {
    @property({ attribute: false }) accessor dialog: DialogState<unknown> | DialogError | null = null;
    @property({ attribute: false }) accessor onClose!: () => void;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const dlg = this.dialog;
        return html`
            <pf-v6-button
                slot="footer"
                id="dialog-cancel"
                ?disabled=${!dlg || (dlg instanceof DialogState && dlg.cancel_disabled)}
                variant="link"
                @click=${() => {
                    if (dlg instanceof DialogState && dlg.cancel_function)
                        dlg.cancel_function();
                    else
                        this.onClose();
                }}
            >${_("Cancel")}</pf-v6-button>`;
    }
}

/* Template function variant */
export function DialogCancelButton<V>(
    dialog: DialogState<V> | DialogError | null,
    onClose: () => void,
): TemplateResult {
    return html`<dialog-cancel-button .dialog=${dialog} .onClose=${onClose}></dialog-cancel-button>`;
}

/* Common dialog field implementations */

type falsy = null | undefined | false;

@customElement('dialog-helper-text')
export class DialogHelperTextElement extends LitElement {
    @property({ attribute: false }) accessor field!: DialogField<unknown>;
    @property() accessor excuse: string | falsy = undefined;
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;

    override createRenderRoot() {
        return this;
    }

    override render() {
        let text: string | TemplateResult | undefined | falsy = this.field.validation_text();
        let variant = "error";
        if (!text && this.excuse) {
            text = this.excuse;
            variant = "default";
        }
        if (!text && this.warning) {
            text = this.warning;
            variant = "warning";
        }
        if (!text) {
            text = this.explanation;
            variant = "default";
        }

        if (!text)
            return nothing;

        const variantClass = variant === "error" ? "pf-m-error"
            : variant === "warning" ? "pf-m-warning"
            : "";

        return html`
            <div class="pf-v6-c-form__helper-text">
                <div class="pf-v6-c-helper-text">
                    <div class="pf-v6-c-helper-text__item ${variantClass}"
                         id=${this.field.id("helper-text")}>
                        <span class="pf-v6-c-helper-text__item-text">${text}</span>
                    </div>
                </div>
            </div>`;
    }
}

/* Template function variant */
export function DialogHelperText<V>(
    field: DialogField<V>,
    opts?: { excuse?: string | falsy; warning?: string | TemplateResult | falsy; explanation?: string | TemplateResult | falsy },
): TemplateResult {
    return html`<dialog-helper-text
        .field=${field}
        .excuse=${opts?.excuse}
        .warning=${opts?.warning}
        .explanation=${opts?.explanation}
    ></dialog-helper-text>`;
}

function renderOptionalFormGroup(
    label: string | TemplateResult | null | undefined,
    fieldId: string | undefined,
    content: TemplateResult,
    extraProps?: { hasNoPaddingTop?: boolean; isInline?: boolean; id?: string; dataValue?: string },
): TemplateResult {
    if (label) {
        return html`
            <div class="pf-v6-c-form__group"
                 id=${extraProps?.id ?? nothing}
                 data-value=${extraProps?.dataValue ?? nothing}>
                <label class="pf-v6-c-form__label" for=${fieldId ?? nothing}>
                    <span class="pf-v6-c-form__label-text">${label}</span>
                </label>
                <div class="pf-v6-c-form__group-control ${extraProps?.isInline ? 'pf-m-inline' : ''} ${extraProps?.hasNoPaddingTop ? 'pf-m-no-padding-top' : ''}">
                    ${content}
                </div>
            </div>`;
    } else {
        return content;
    }
}

@customElement('dialog-text-input')
export class DialogTextInputElement extends LitElement {
    @property({ attribute: false }) accessor label: string | null = null;
    @property({ attribute: false }) accessor field!: DialogField<string>;
    @property() accessor excuse: string | falsy = undefined;
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;
    @property({ type: Boolean }) accessor isDisabled = false;
    @property() accessor type = 'text';

    override createRenderRoot() {
        return this;
    }

    override render() {
        const content = html`
            <input class="pf-v6-c-form-control"
                id=${this.field.id()}
                type=${this.type}
                .value=${this.field.get()}
                ?disabled=${!!this.excuse || this.isDisabled}
                @input=${(e: Event) => this.field.set((e.target as HTMLInputElement).value)}
            />
            <dialog-helper-text .field=${this.field}
                .excuse=${this.excuse} .warning=${this.warning} .explanation=${this.explanation}
            ></dialog-helper-text>`;

        return renderOptionalFormGroup(this.label, this.field.id(), content);
    }
}

/* Template function variant */
export function DialogTextInput(
    field: DialogField<string>,
    opts?: {
        label?: string | null;
        excuse?: string | falsy;
        warning?: string | TemplateResult | falsy;
        explanation?: string | TemplateResult | falsy;
        isDisabled?: boolean;
        type?: string;
    },
): TemplateResult {
    return html`<dialog-text-input
        .label=${opts?.label ?? null}
        .field=${field}
        .excuse=${opts?.excuse}
        .warning=${opts?.warning}
        .explanation=${opts?.explanation}
        ?isDisabled=${opts?.isDisabled ?? false}
        type=${opts?.type ?? 'text'}
    ></dialog-text-input>`;
}

@customElement('dialog-password-input')
export class DialogPasswordInputElement extends LitElement {
    @property({ attribute: false }) accessor label: string | null = null;
    @property({ attribute: false }) accessor field!: DialogField<string>;
    @property() accessor excuse: string | falsy = undefined;
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;
    @property({ type: Boolean }) accessor isDisabled = false;

    @state() accessor #visible = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const content = html`
            <div class="pf-v6-c-input-group">
                <div class="pf-v6-c-input-group__item pf-m-fill">
                    <input class="pf-v6-c-form-control"
                        id=${this.field.id()}
                        type=${this.#visible ? "text" : "password"}
                        .value=${this.field.get()}
                        ?disabled=${!!this.excuse || this.isDisabled}
                        @input=${(e: Event) => this.field.set((e.target as HTMLInputElement).value)}
                    />
                </div>
                <div class="pf-v6-c-input-group__item">
                    <pf-v6-button
                        variant="control"
                        aria-label=${this.#visible ? _("Hide password") : _("Show password")}
                        @click=${() => { this.#visible = !this.#visible }}
                    >
                        <pf-v6-icon icon=${this.#visible ? "eye-slash" : "eye"} set="fas"></pf-v6-icon>
                    </pf-v6-button>
                </div>
            </div>
            <dialog-helper-text .field=${this.field}
                .excuse=${this.excuse} .warning=${this.warning} .explanation=${this.explanation}
            ></dialog-helper-text>`;

        return renderOptionalFormGroup(this.label, this.field.id(), content);
    }
}

@customElement('dialog-checkbox')
export class DialogCheckboxElement extends LitElement {
    @property({ attribute: false }) accessor field_label: string | null = null;
    @property() accessor checkbox_label = '';
    @property({ attribute: false }) accessor field!: DialogField<boolean>;
    @property() accessor excuse: string | falsy = undefined;
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const content = html`
            <div class="pf-v6-c-check">
                <input class="pf-v6-c-check__input" type="checkbox"
                    id=${this.field.id()}
                    ?checked=${this.field.get()}
                    ?disabled=${!!this.excuse}
                    @change=${(e: Event) => this.field.set((e.target as HTMLInputElement).checked)}
                />
                <label class="pf-v6-c-check__label" for=${this.field.id()}>${this.checkbox_label}</label>
            </div>
            <dialog-helper-text .field=${this.field}
                .excuse=${this.excuse} .warning=${this.warning} .explanation=${this.explanation}
            ></dialog-helper-text>`;

        return renderOptionalFormGroup(this.field_label, undefined, content, { hasNoPaddingTop: true });
    }
}

/* Template function variant */
export function DialogCheckbox(
    field: DialogField<boolean>,
    checkbox_label: string,
    opts?: {
        field_label?: string | null;
        excuse?: string | falsy;
        warning?: string | TemplateResult | falsy;
        explanation?: string | TemplateResult | falsy;
    },
): TemplateResult {
    return html`<dialog-checkbox
        .field_label=${opts?.field_label ?? null}
        .checkbox_label=${checkbox_label}
        .field=${field}
        .excuse=${opts?.excuse}
        .warning=${opts?.warning}
        .explanation=${opts?.explanation}
    ></dialog-checkbox>`;
}

export interface DialogRadioSelectOption<T extends string> {
    value: T,
    label: string | TemplateResult,
    explanation?: string | TemplateResult,
    excuse?: string | falsy,
}

@customElement('dialog-radio-select')
export class DialogRadioSelectElement extends LitElement {
    @property({ attribute: false }) accessor label: string | null = null;
    @property({ attribute: false }) accessor field!: DialogField<string>;
    @property({ attribute: false }) accessor options: DialogRadioSelectOption<string>[] = [];
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;
    @property({ type: Boolean }) accessor isInline = false;

    override createRenderRoot() {
        return this;
    }

    override render() {
        const content = html`
            ${this.options.map((o, i) => {
                const exc = o.excuse ? html` (${o.excuse})` : nothing;
                const pad = (!this.isInline && i < this.options.length - 1) ? html`<br />\u00A0` : nothing;
                const exp = o.explanation ? html`<br /><small>${o.explanation}${pad}</small>` : nothing;
                const radioLabel = html`<span id=${this.field.id(o.value + "-label")}>${o.label}${exc}${exp}</span>`;

                return html`
                    <div class="pf-v6-c-radio">
                        <input class="pf-v6-c-radio__input" type="radio"
                            id=${this.field.id(o.value)}
                            name=${o.value}
                            ?checked=${this.field.get() == o.value}
                            ?disabled=${!!o.excuse}
                            @change=${() => this.field.set(o.value)}
                        />
                        <label class="pf-v6-c-radio__label" for=${this.field.id(o.value)}>${radioLabel}</label>
                    </div>`;
            })}
            <dialog-helper-text .field=${this.field}
                .warning=${this.warning} .explanation=${this.explanation}
            ></dialog-helper-text>`;

        return renderOptionalFormGroup(this.label, undefined, content, {
            hasNoPaddingTop: true,
            isInline: this.isInline,
            id: this.field.id(),
            dataValue: this.field.get(),
        });
    }
}

/* Template function variant */
export function DialogRadioSelect<T extends string>(
    field: DialogField<T>,
    options: DialogRadioSelectOption<T>[],
    opts?: {
        label?: string | null;
        warning?: string | TemplateResult | falsy;
        explanation?: string | TemplateResult | falsy;
        isInline?: boolean;
    },
): TemplateResult {
    return html`<dialog-radio-select
        .label=${opts?.label ?? null}
        .field=${field}
        .options=${options}
        .warning=${opts?.warning}
        .explanation=${opts?.explanation}
        ?isInline=${opts?.isInline ?? false}
    ></dialog-radio-select>`;
}

export interface DialogDropdownSelectOption<T extends string> {
    value: T;
    label: string;
}

@customElement('dialog-dropdown-select')
export class DialogDropdownSelectElement extends LitElement {
    @property({ attribute: false }) accessor label: string | null = null;
    @property({ attribute: false }) accessor field!: DialogField<string>;
    @property() accessor excuse: string | falsy = undefined;
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor options: DialogDropdownSelectOption<string>[] = [];

    override createRenderRoot() {
        return this;
    }

    override render() {
        const content = html`
            <select class="pf-v6-c-form-control"
                id=${this.field.id()}
                ?disabled=${!!this.excuse}
                .value=${this.field.get()}
                @change=${(e: Event) => this.field.set((e.target as HTMLSelectElement).value)}
            >
                ${this.options.map(o => html`
                    <option value=${o.value} ?selected=${this.field.get() === o.value}>${o.label}</option>
                `)}
            </select>
            <dialog-helper-text .field=${this.field}
                .excuse=${this.excuse} .warning=${this.warning} .explanation=${this.explanation}
            ></dialog-helper-text>`;

        return renderOptionalFormGroup(this.label, undefined, content);
    }
}

/* Template function variant */
export function DialogDropdownSelect<T extends string>(
    field: DialogField<T>,
    options: DialogDropdownSelectOption<T>[],
    opts?: {
        label?: string | null;
        excuse?: string | falsy;
        warning?: string | TemplateResult | falsy;
        explanation?: string | TemplateResult | falsy;
    },
): TemplateResult {
    return html`<dialog-dropdown-select
        .label=${opts?.label ?? null}
        .field=${field}
        .options=${options}
        .excuse=${opts?.excuse}
        .warning=${opts?.warning}
        .explanation=${opts?.explanation}
    ></dialog-dropdown-select>`;
}

@customElement('dialog-dropdown-select-object')
export class DialogDropdownSelectObjectElement extends LitElement {
    @property({ attribute: false }) accessor label: string | null = null;
    @property({ attribute: false }) accessor field!: DialogField<unknown>;
    @property() accessor excuse: string | falsy = undefined;
    @property({ attribute: false }) accessor warning: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor explanation: string | TemplateResult | falsy = undefined;
    @property({ attribute: false }) accessor options: unknown[] = [];
    @property({ attribute: false }) accessor option_label: (o: unknown) => string =
        (o: unknown): string => { cockpit.assert(typeof o == "string"); return o as string };

    override createRenderRoot() {
        return this;
    }

    override render() {
        const currentLabel = this.option_label(this.field.get());

        const content = html`
            <select class="pf-v6-c-form-control"
                id=${this.field.id()}
                ?disabled=${!!this.excuse}
                .value=${currentLabel}
                @change=${(e: Event) => {
                    const val = (e.target as HTMLSelectElement).value;
                    const opt = this.options.find(o => this.option_label(o) == val);
                    this.field.set(opt!);
                }}
            >
                ${this.options.map(o => {
                    const l = this.option_label(o);
                    return html`<option value=${l} ?selected=${currentLabel === l}>${l}</option>`;
                })}
            </select>
            <dialog-helper-text .field=${this.field}
                .excuse=${this.excuse} .warning=${this.warning} .explanation=${this.explanation}
            ></dialog-helper-text>`;

        return renderOptionalFormGroup(this.label, undefined, content);
    }
}

/* Template function variant */
export function DialogDropdownSelectObject<T>(
    field: DialogField<T>,
    options: T[],
    opts?: {
        label?: string | null;
        excuse?: string | falsy;
        warning?: string | TemplateResult | falsy;
        explanation?: string | TemplateResult | falsy;
        option_label?: (o: T) => string;
    },
): TemplateResult {
    return html`<dialog-dropdown-select-object
        .label=${opts?.label ?? null}
        .field=${field}
        .options=${options}
        .excuse=${opts?.excuse}
        .warning=${opts?.warning}
        .explanation=${opts?.explanation}
        .option_label=${opts?.option_label ?? ((o: T) => { cockpit.assert(typeof o == "string"); return o as string })}
    ></dialog-dropdown-select-object>`;
}

/* Also export the OptionalFormGroup helper for external use */
export { renderOptionalFormGroup as OptionalFormGroup };

declare global {
    interface HTMLElementTagNameMap {
        'dialog-error-message': DialogErrorMessageElement;
        'dialog-action-button': DialogActionButtonElement;
        'dialog-cancel-button': DialogCancelButtonElement;
        'dialog-helper-text': DialogHelperTextElement;
        'dialog-text-input': DialogTextInputElement;
        'dialog-password-input': DialogPasswordInputElement;
        'dialog-checkbox': DialogCheckboxElement;
        'dialog-radio-select': DialogRadioSelectElement;
        'dialog-dropdown-select': DialogDropdownSelectElement;
        'dialog-dropdown-select-object': DialogDropdownSelectObjectElement;
    }
}
