(() => {
    "use strict";
    function applyStyles(root) {
        root.querySelectorAll("[style]").forEach((element) => {
            // Inline attributes supplied by the sanitized renderer are blocked
            // by pretix's CSP. Applying them through this trusted script keeps
            // the existing policy while making preview and editor match mail.
            element.style.cssText = element.getAttribute("style");
        });
        root.querySelectorAll("a").forEach((link) => {
            if (!link.style.color) link.style.color = "inherit";
        });
    }
    document.querySelectorAll(".dp-mail-preview").forEach(applyStyles);
    const source = document.getElementById("id_body");
    const mode = document.getElementById("id_body_is_html");
    const tools = document.getElementById("dp-mail-tools");
    const initial = document.getElementById("dp-mail-initial");
    if (!source || !mode || !tools || !initial) return;

    const editor = document.createElement("div");
    editor.className = "dp-mail-editor";
    editor.contentEditable = "true";
    editor.setAttribute("role", "textbox");
    editor.setAttribute("aria-multiline", "true");
    editor.setAttribute("aria-label", source.labels[0]?.textContent || "Email body");
    // The server provides sanitized HTML using Django's escaped JSON script.
    editor.innerHTML = JSON.parse(initial.textContent);
    source.after(editor);
    applyStyles(editor);
    source.hidden = true;
    source.style.display = "none";
    source.required = false;
    tools.hidden = false;
    editor.before(tools);
    let selection = null;

    function rememberSelection() {
        const current = window.getSelection();
        if (current.rangeCount && editor.contains(current.anchorNode) && editor.contains(current.focusNode)) {
            selection = current.getRangeAt(0).cloneRange();
        }
    }

    function restoreSelection() {
        editor.focus();
        if (selection && editor.contains(selection.startContainer)) {
            const current = window.getSelection();
            current.removeAllRanges();
            current.addRange(selection);
        }
    }

    function sync() {
        source.value = editor.innerHTML;
        mode.value = "true";
    }

    function command(name, value = null) {
        restoreSelection();
        document.execCommand("styleWithCSS", false, true);
        document.execCommand(name, false, value);
        applyStyles(editor);
        rememberSelection();
        sync();
    }

    function textPosition(node, offset) {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.setEnd(node, offset);
        return range.toString().length;
    }

    function pointAt(offset) {
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        let node;
        let remaining = offset;
        while ((node = walker.nextNode())) {
            if (remaining <= node.length) return [node, remaining];
            remaining -= node.length;
        }
        return [editor, editor.childNodes.length];
    }

    function convertLinks() {
        const current = window.getSelection();
        let offsets = null;
        if (current.rangeCount && editor.contains(current.anchorNode) && editor.contains(current.focusNode)) {
            const range = current.getRangeAt(0);
            offsets = [textPosition(range.startContainer, range.startOffset),
                       textPosition(range.endContainer, range.endOffset)];
        }
        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) {
            if (!walker.currentNode.parentElement.closest("a, code")) nodes.push(walker.currentNode);
        }
        let changed = false;
        // A named link is complete at its closing parenthesis. Bare addresses
        // are converted once the user types a separator, so typing cannot
        // freeze an incomplete URL as the destination.
        const pattern = /\[([^\]\r\n]+)\]\((https?:\/\/[^\s<>"')]+|\{event_url\})\)|\{event_url\}|https?:\/\/[^\s<>"']+(?=\s)/gi;
        for (const node of nodes) {
            const fragment = document.createDocumentFragment();
            let offset = 0;
            let matched = false;
            let reduced = 0;
            for (const match of node.data.matchAll(pattern)) {
                // Leave an unfinished named destination intact while typing.
                if (match[0] === "{event_url}" &&
                    /\[[^\]\r\n]+\]\($/.test(node.data.slice(0, match.index))) continue;
                let address = match[2] || match[0];
                let suffix = "";
                if (!match[1] && address !== "{event_url}") {
                    address = address.replace(/[.,;:!?\]]+$/, "");
                    while (address.endsWith(")") &&
                           address.split(")").length > address.split("(").length) {
                        address = address.slice(0, -1);
                    }
                    suffix = match[0].slice(address.length);
                }
                if (address !== "{event_url}") {
                    try {
                        const url = new URL(address);
                        if (!["http:", "https:"].includes(url.protocol)) continue;
                    } catch {
                        continue;
                    }
                }
                fragment.append(document.createTextNode(node.data.slice(offset, match.index)));
                const link = document.createElement("a");
                link.setAttribute("href", address);
                link.style.color = "inherit";
                link.textContent = match[1] || address;
                fragment.append(link, document.createTextNode(suffix));
                const removed = match[0].length - link.textContent.length - suffix.length;
                if (offsets) {
                    const start = textPosition(node, match.index) - reduced;
                    offsets = offsets.map((position) => {
                        if (position <= start) return position;
                        if (position >= start + match[0].length) return position - removed;
                        return start + Math.min(position - start, link.textContent.length);
                    });
                }
                reduced += removed;
                offset = match.index + match[0].length;
                matched = true;
            }
            if (matched) {
                fragment.append(document.createTextNode(node.data.slice(offset)));
                node.replaceWith(fragment);
                changed = true;
            }
        }
        if (changed && offsets) {
            const range = document.createRange();
            const start = pointAt(offsets[0]);
            const end = pointAt(offsets[1]);
            range.setStart(...start);
            range.setEnd(...end);
            if (range.collapsed) {
                const anchor = start[0].parentElement?.closest("a");
                if (anchor && start[1] === start[0].length) range.setStartAfter(anchor);
                range.collapse(true);
            }
            current.removeAllRanges();
            current.addRange(range);
        }
        rememberSelection();
    }

    editor.addEventListener("click", (event) => {
        if (event.target.closest("a")) event.preventDefault();
    });
    convertLinks();
    applyStyles(editor);

    document.addEventListener("selectionchange", rememberSelection);
    editor.addEventListener("input", () => {
        convertLinks();
        applyStyles(editor);
        sync();
    });
    editor.addEventListener("paste", (event) => {
        event.preventDefault();
        command("insertText", event.clipboardData.getData("text/plain"));
        convertLinks();
        applyStyles(editor);
        sync();
    });
    editor.addEventListener("drop", (event) => event.preventDefault());
    tools.querySelectorAll("[data-command]").forEach((button) => {
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => command(button.dataset.command));
    });
    tools.querySelectorAll("select, input").forEach((control) => {
        control.addEventListener("pointerdown", rememberSelection);
        control.addEventListener("keydown", rememberSelection);
    });
    tools.querySelectorAll("[data-select]").forEach((select) => {
        select.addEventListener("change", () => command(select.dataset.select, select.value));
    });
    tools.querySelectorAll("[data-colour]").forEach((input) => {
        input.addEventListener("input", () => command(input.dataset.colour, input.value));
    });
    tools.querySelector("[data-size]").addEventListener("change", (event) => {
        command("fontSize", "7");
        editor.querySelectorAll('span[style]').forEach((node) => {
            if (node.style.fontSize === "xxx-large") node.style.fontSize = event.target.value;
        });
        editor.querySelectorAll('font[size="7"]').forEach((node) => {
            const span = document.createElement("span");
            span.style.fontSize = event.target.value;
            span.append(...node.childNodes);
            node.replaceWith(span);
        });
        applyStyles(editor);
        sync();
    });
    document.getElementById("dp-mail-table").addEventListener("click", () => {
        const rows = Number(document.getElementById("dp-mail-rows").value);
        const columns = Number(document.getElementById("dp-mail-columns").value);
        if (!Number.isInteger(rows) || rows < 1 || rows > 10 ||
            !Number.isInteger(columns) || columns < 1 || columns > 6) return;
        const table = document.createElement("table");
        table.style.borderCollapse = "collapse";
        for (let row = 0; row < rows; row++) {
            const tr = table.insertRow();
            for (let column = 0; column < columns; column++) {
                const cell = tr.insertCell();
                cell.style.border = "1px solid #777";
                cell.style.padding = "8px";
                cell.append(document.createElement("br"));
            }
        }
        command("insertHTML", table.outerHTML + "<p><br></p>");
    });
    document.getElementById("dp-mail-delete-table").addEventListener("click", () => {
        restoreSelection();
        const current = window.getSelection();
        const node = current.anchorNode;
        const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
        const table = element?.closest("table");
        if (table && editor.contains(table)) {
            table.remove();
            selection = null;
            sync();
        }
    });
})();
