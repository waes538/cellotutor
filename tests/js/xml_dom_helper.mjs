/* Lightweight pure-JS XML DOMParser & XMLSerializer helper for Node unit tests.
   Zero external npm dependencies; implements the subset of DOM used by static/transpose.js. */

function decodeEntities(str) {
  return String(str)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function encodeAttr(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function encodeText(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

class XmlNode {
  constructor(nodeType, ownerDocument = null) {
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
  }

  get children() {
    return this.childNodes.filter((c) => c.nodeType === 1);
  }

  get nextSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    const idx = siblings.indexOf(this);
    return idx >= 0 && idx + 1 < siblings.length ? siblings[idx + 1] : null;
  }

  get previousSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    const idx = siblings.indexOf(this);
    return idx > 0 ? siblings[idx - 1] : null;
  }

  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    node.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument;
    this.childNodes.push(node);
    return node;
  }

  insertBefore(newNode, refNode) {
    if (!refNode) return this.appendChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx < 0) return this.appendChild(newNode);
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    newNode.parentNode = this;
    newNode.ownerDocument = this.nodeType === 9 ? this : this.ownerDocument;
    this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentNode = null;
    }
    return node;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
}

class XmlText extends XmlNode {
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this.data = String(text);
  }

  get textContent() {
    return this.data;
  }

  set textContent(val) {
    this.data = String(val);
  }
}

class XmlComment extends XmlNode {
  constructor(text, ownerDocument) {
    super(8, ownerDocument);
    this.data = String(text);
  }
}

function parseSimpleToken(token) {
  const match = /^([A-Za-z0-9_:*.-]+)?((?:\[[A-Za-z0-9_:.-]+(?:=(?:"[^"]*"|'[^']*'|[^\]]*))?\])*)$/.exec(
    token.trim()
  );
  if (!match) return { tag: token.trim(), attrs: [] };
  const tag = match[1] || "*";
  const attrs = [];
  const attrRe = /\[([A-Za-z0-9_:.-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/g;
  let m;
  while ((m = attrRe.exec(match[2] || "")) !== null) {
    const val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
    attrs.push({ name: m[1], value: val });
  }
  return { tag, attrs };
}

function matchesSimple(el, spec) {
  if (!el || el.nodeType !== 1) return false;
  if (spec.tag !== "*" && el.nodeName !== spec.tag) return false;
  for (const attr of spec.attrs) {
    if (!el.hasAttribute(attr.name)) return false;
    if (attr.value !== undefined && el.getAttribute(attr.name) !== attr.value) return false;
  }
  return true;
}

function parseSelectorParts(selector) {
  return selector
    .split(",")
    .map((branch) => {
      const tokens = [];
      const re = /\s*(>)\s*|\s+|([^\s>]+)/g;
      let pendingRel = null;
      let m;
      while ((m = re.exec(branch.trim())) !== null) {
        if (m[1] === ">") {
          pendingRel = ">";
        } else if (m[2]) {
          tokens.push({ rel: tokens.length === 0 ? null : (pendingRel || " "), spec: parseSimpleToken(m[2]) });
          pendingRel = null;
        }
      }
      return tokens;
    })
    .filter((b) => b.length > 0);
}

function matchesChain(el, chain) {
  const last = chain[chain.length - 1];
  if (!matchesSimple(el, last.spec)) return false;
  let cur = el;
  for (let i = chain.length - 1; i > 0; i--) {
    const rel = chain[i].rel;
    const prevSpec = chain[i - 1].spec;
    if (rel === ">") {
      cur = cur.parentNode;
      if (!cur || !matchesSimple(cur, prevSpec)) return false;
    } else {
      let anc = cur.parentNode;
      while (anc && anc.nodeType === 1 && !matchesSimple(anc, prevSpec)) {
        anc = anc.parentNode;
      }
      if (!anc || anc.nodeType !== 1) return false;
      cur = anc;
    }
  }
  return true;
}

function collectElements(root, out = []) {
  for (const ch of root.childNodes) {
    if (ch.nodeType === 1) {
      out.push(ch);
      collectElements(ch, out);
    }
  }
  return out;
}

class XmlElement extends XmlNode {
  constructor(tagName, ownerDocument, namespaceURI = null) {
    super(1, ownerDocument);
    this.tagName = tagName;
    this.nodeName = tagName;
    this.namespaceURI = namespaceURI;
    this._attrs = new Map();
  }

  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }

  setAttribute(name, value) {
    this._attrs.set(name, String(value));
  }

  hasAttribute(name) {
    return this._attrs.has(name);
  }

  removeAttribute(name) {
    this._attrs.delete(name);
  }

  get attributes() {
    return Array.from(this._attrs.entries()).map(([name, value]) => ({ name, value }));
  }

  get textContent() {
    let out = "";
    for (const ch of this.childNodes) {
      if (ch.nodeType === 3 || ch.nodeType === 1) out += ch.textContent;
    }
    return out;
  }

  set textContent(val) {
    this.childNodes = [];
    const text = val == null ? "" : String(val);
    if (text !== "") {
      this.appendChild(new XmlText(text, this.ownerDocument));
    }
  }

  querySelectorAll(selector) {
    const branches = parseSelectorParts(selector);
    const all = collectElements(this);
    return all.filter((el) => branches.some((chain) => matchesChain(el, chain)));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

class XmlDocument extends XmlNode {
  constructor() {
    super(9, null);
    this.ownerDocument = this;
    this.doctypeStr = "";
  }

  get documentElement() {
    return this.children[0] || null;
  }

  createElement(tagName) {
    return new XmlElement(tagName, this, null);
  }

  createElementNS(namespaceURI, tagName) {
    return new XmlElement(tagName, this, namespaceURI || null);
  }

  createTextNode(text) {
    return new XmlText(text, this);
  }

  querySelectorAll(selector) {
    const branches = parseSelectorParts(selector);
    const all = collectElements(this);
    return all.filter((el) => branches.some((chain) => matchesChain(el, chain)));
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function makeErrorDoc(msg) {
  const doc = new XmlDocument();
  const root = doc.createElement("parsererror");
  root.textContent = msg;
  doc.appendChild(root);
  return doc;
}

export class DOMParser {
  parseFromString(xmlString) {
    const src = String(xmlString || "");
    if (!src.trim()) return makeErrorDoc("Empty XML input");

    const doc = new XmlDocument();
    const stack = [doc];
    let i = 0;
    let sawRoot = false;

    while (i < src.length) {
      const lt = src.indexOf("<", i);
      if (lt === -1) {
        const trailing = src.slice(i);
        if (trailing.trim()) {
          if (stack.length === 1) return makeErrorDoc("Unexpected text outside root element");
          stack[stack.length - 1].appendChild(new XmlText(decodeEntities(trailing), doc));
        }
        break;
      }

      if (lt > i) {
        const text = src.slice(i, lt);
        if (stack.length > 1) {
          stack[stack.length - 1].appendChild(new XmlText(decodeEntities(text), doc));
        } else if (text.trim()) {
          return makeErrorDoc("Unexpected text before root element");
        }
      }

      if (src.startsWith("<!--", lt)) {
        const end = src.indexOf("-->", lt + 4);
        if (end === -1) return makeErrorDoc("Unclosed comment");
        if (stack.length > 1) {
          stack[stack.length - 1].appendChild(new XmlComment(src.slice(lt + 4, end), doc));
        }
        i = end + 3;
        continue;
      }

      if (src.startsWith("<![CDATA[", lt)) {
        const end = src.indexOf("]]>", lt + 9);
        if (end === -1) return makeErrorDoc("Unclosed CDATA");
        if (stack.length > 1) {
          stack[stack.length - 1].appendChild(new XmlText(src.slice(lt + 9, end), doc));
        }
        i = end + 3;
        continue;
      }

      if (src.startsWith("<?", lt)) {
        const end = src.indexOf("?>", lt + 2);
        if (end === -1) return makeErrorDoc("Unclosed processing instruction");
        i = end + 2;
        continue;
      }

      if (src.startsWith("<!DOCTYPE", lt) || src.startsWith("<!doctype", lt)) {
        const end = src.indexOf(">", lt + 9);
        if (end === -1) return makeErrorDoc("Unclosed DOCTYPE");
        doc.doctypeStr = src.slice(lt, end + 1);
        i = end + 1;
        continue;
      }

      if (src.startsWith("</", lt)) {
        const gt = src.indexOf(">", lt + 2);
        if (gt === -1) return makeErrorDoc("Unclosed closing tag");
        const tag = src.slice(lt + 2, gt).trim();
        const top = stack.pop();
        if (!top || top === doc || top.tagName !== tag) {
          return makeErrorDoc(`Mismatched closing tag </${tag}>`);
        }
        i = gt + 1;
        continue;
      }

      // Opening or self-closing tag
      let pos = lt + 1;
      let quote = null;
      let gt = -1;
      while (pos < src.length) {
        const ch = src[pos];
        if (quote) {
          if (ch === quote) quote = null;
        } else {
          if (ch === '"' || ch === "'") quote = ch;
          else if (ch === ">") {
            gt = pos;
            break;
          }
        }
        pos++;
      }
      if (gt === -1) return makeErrorDoc("Unclosed start tag");

      let inner = src.slice(lt + 1, gt);
      const selfClose = inner.endsWith("/");
      if (selfClose) inner = inner.slice(0, -1);

      const nameMatch = /^([A-Za-z_][A-Za-z0-9_:.-]*)([\s\S]*)$/.exec(inner.trim());
      if (!nameMatch) return makeErrorDoc("Invalid tag name");
      const tagName = nameMatch[1];
      const attrStr = nameMatch[2];

      if (stack.length === 1) {
        if (sawRoot) return makeErrorDoc("Multiple root elements");
        sawRoot = true;
      }

      const parentEl = stack[stack.length - 1];
      const inheritedNs = parentEl && parentEl.nodeType === 1 ? parentEl.namespaceURI : null;
      const el = doc.createElementNS(inheritedNs, tagName);
      const attrRe = /([A-Za-z_][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        const val = am[2] !== undefined ? am[2] : am[3];
        const decoded = decodeEntities(val);
        el.setAttribute(am[1], decoded);
        if (am[1] === "xmlns") el.namespaceURI = decoded || null;
      }

      parentEl.appendChild(el);
      if (!selfClose) stack.push(el);
      i = gt + 1;
    }

    if (stack.length !== 1 || !sawRoot) {
      return makeErrorDoc("Unclosed element or missing root element");
    }
    return doc;
  }
}

function serializeNode(node) {
  if (node.nodeType === 3) return encodeText(node.data);
  if (node.nodeType === 8) return `<!--${node.data}-->`;
  if (node.nodeType === 1) {
    let attrs = "";
    for (const { name, value } of node.attributes) {
      attrs += ` ${name}="${encodeAttr(value)}"`;
    }
    if (!node.childNodes.length) {
      return `<${node.tagName}${attrs}/>`;
    }
    const inner = node.childNodes.map(serializeNode).join("");
    return `<${node.tagName}${attrs}>${inner}</${node.tagName}>`;
  }
  if (node.nodeType === 9) {
    const parts = [];
    if (node.doctypeStr) parts.push(node.doctypeStr);
    if (node.documentElement) parts.push(serializeNode(node.documentElement));
    return parts.join("\n");
  }
  return "";
}

export class XMLSerializer {
  serializeToString(node) {
    return serializeNode(node);
  }
}
