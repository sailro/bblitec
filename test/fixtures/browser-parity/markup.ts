import { log } from "./log.js";

/** Markup only run time knows: each text is an operand of the template that stores it. */
const texts: readonly string[] = [
    "score < best",
    "a<b",
    "a <b>bold</b> z",
    "1 <2> 3",
    "x <",
    "x </",
    "x </>y",
    "x </ b>y",
    "a < b & c",
    "<p>a<p>b",
    "<p>a<div>b</div>c",
    "<p>a<span>b<p>c",
    "<div>a</p>b</div>",
    "<div/>after",
    "<span/>after<br/>x",
    "<br>x</br>y",
    '<span title="1" title="2">t</span>',
    "<span TITLE=one data-x='&lt;&amp;'>t</span>",
    "<span title>t</span><span title= a>u</span>",
    "a<span title='",
    "a<span",
    "<label>l<b>m</label>n",
    "<div><b>x</b></div><div>y",
    "<p>one</p> <p>two</p>",
    "<button>a<button>b",
    "&copy; &nbsp;| &hellip; &eacute; &rarr; &frac12; &notanentity; &",
    "&amp &lt;b&gt; &copy 1 &ampx &#65;&#x42;&#128;&#0;&#x110000; &#; &#x;",
    "&notit; &notin; &not",
    "<span title='&ampx &amp= &copy1'>q</span>",
    "<svg viewbox='0 0 4 4' width=4 height=4><rect width=4 height=4 /><path d='M0 0h4'/></svg>z",
    "<h1>a<h2>b</h2>",
    "<DIV CLASS=Up>c</DIV>",
    "\n<p>\na</p>\r\nb",
    "<b>a<!-- c --><i>d</i></b>",
    "a<!-->b",
    "a<!--->b",
    "a<!-- c",
    "a<!-- c --!>b",
    "a<!x>b<?y>c",
];

function attributes(element: Element): string {
    return ["title", "class", "data-x", "viewBox"]
        .filter((name) => element.hasAttribute(name))
        .map((name) => ` ${name}=${element.getAttribute(name) ?? ""}`)
        .join("");
}
/** Comments: the native document refuses `childNodes` where it leaves one out. */
function commented(host: Element): string {
    const tags = [...host.querySelectorAll("*")].map(
        (element) => element.tagName,
    );
    return `${tags.join(",")} ${host.textContent ?? ""}`;
}
function shape(node: Node): string {
    let out = "";
    let text = "";
    const end = (): void => {
        if (text !== "") out += JSON.stringify(text);
        text = "";
    };
    for (const child of node.childNodes) {
        if (child instanceof Element) {
            end();
            out += `<${child.tagName}${attributes(child)}>${shape(child)}</>`;
        } else if (child.nodeName === "#text") text += child.textContent ?? "";
    }
    end();
    return out;
}
export function markup(): void {
    const host = document.createElement("div");
    document.body.append(host);
    for (const text of texts) {
        let result = "";
        try {
            host.innerHTML = `<div>${text}</div>`;
            result = /<[!?]/.test(text) ? commented(host) : shape(host);
        } catch (error) {
            result = error instanceof Error ? error.message : "thrown";
        }
        log(`markup ${JSON.stringify(text)}`, result);
    }
    host.remove();
}
