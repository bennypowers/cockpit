/*
 * Copyright (C) 2019 Red Hat, Inc.
 * SPDX-License-Identifier: LGPL-2.1-or-later
 */

import { LitElement, html, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import 'context-menu.scss';

/*
 * A context menu component
 *
 * Usage:
 *   <cockpit-context-menu parentId="my-area">
 *     <pf-v6-menu-item @select=${...}>Action 1</pf-v6-menu-item>
 *     <pf-v6-menu-item @select=${...}>Action 2</pf-v6-menu-item>
 *   </cockpit-context-menu>
 *
 * Properties:
 *   - parentId (required): ID of the element in which to listen for right clicks
 *   - children (slot): menu items to render in the context menu
 *
 * Holding shift while right-clicking allows the native browser context menu
 * to appear instead (useful for inspecting elements).
 */
@customElement('cockpit-context-menu')
export class ContextMenu extends LitElement {
    @property() accessor parentId = '';

    @state() accessor #visible = false;
    @state() accessor #left = 0;
    @state() accessor #top = 0;

    #menuRef: HTMLElement | null = null;
    #handleContextMenu: ((e: MouseEvent) => void) | null = null;
    #handleClick: ((e: MouseEvent) => void) | null = null;

    override createRenderRoot() {
        return this;
    }

    override connectedCallback() {
        super.connectedCallback();

        this.#handleContextMenu = (event: MouseEvent) => {
            /* In Firefox they explicitly prevent us from interrupting when holding shift while
             * right-clicking for context. Let's make it default for all browsers so they can inspect, etc.
             */
            if (event.shiftKey) {
                this.#visible = false;
                return;
            }
            event.preventDefault();
            this.#visible = true;

            // Defer positioning until the next frame so the menu is rendered and measurable
            requestAnimationFrame(() => this.#positionMenu(event));
        };

        this.#handleClick = (event: MouseEvent) => {
            if (event.button === 0)
                this.#visible = false;
        };

        const parent = document.getElementById(this.parentId);
        if (parent)
            parent.addEventListener('contextmenu', this.#handleContextMenu);
        document.addEventListener('click', this.#handleClick);
    }

    override disconnectedCallback() {
        super.disconnectedCallback();

        if (this.#handleContextMenu) {
            const parent = document.getElementById(this.parentId);
            if (parent)
                parent.removeEventListener('contextmenu', this.#handleContextMenu);
        }
        if (this.#handleClick)
            document.removeEventListener('click', this.#handleClick);
    }

    #positionMenu(event: MouseEvent) {
        const root = this.querySelector('.contextMenu') as HTMLElement | null;
        if (!root) return;
        this.#menuRef = root;

        const clickX = event.clientX;
        const clickY = event.clientY;
        const screenW = window.innerWidth;
        const screenH = window.innerHeight;
        const rootW = root.offsetWidth;
        const rootH = root.offsetHeight;

        const right = (screenW - clickX) > rootW;
        const top = (screenH - clickY) > rootH;

        this.#left = right ? clickX + 5 : clickX - rootW - 5;
        this.#top = top ? clickY + 5 : clickY - rootH - 5;
    }

    override render() {
        if (!this.#visible)
            return nothing;

        return html`
            <div class="contextMenu pf-v6-c-menu"
                 style="position: fixed; left: ${this.#left}px; top: ${this.#top}px; z-index: 9999;">
                <div class="pf-v6-c-menu__content">
                    <ul class="pf-v6-c-menu__list">
                        <slot></slot>
                    </ul>
                </div>
            </div>`;
    }
}

declare global {
    interface HTMLElementTagNameMap {
        'cockpit-context-menu': ContextMenu;
    }
}
