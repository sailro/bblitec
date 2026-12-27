const sheet=document.createElement("style"); sheet.id="sheet"; sheet.textContent=`
    .panel{display:block;width:240px}
    .panel::before{content:"";display:block;width:30px;height:11px;background-color:#123456;box-shadow:inset 0 0 0 2px red, 2px 3px 4px blue}
    .panel > .item::before{content:"<b>{" attr(data-label) "}";color:#112233}
    #item::before{content:"ID:" attr(data-label)}
    .item::before{content:"later"}
    .panel > .item::after{content:"End";display:flex;width:40px;height:15px}
    .panel:hover > .item::before{color:#445566}
    .panel:hover::before{box-shadow:inset 0 0 0 3px green}
    .panel > .item.off::before{content:none}
    #item.off::before{content:none}
    .panel > .item:empty{background-color:#abcdef}
    .panel > .item:first-child{padding-left:3px}
    .item + .tail{padding-left:4px}
    .tail:only-of-type{padding-right:5px}
    .tail::before{content:"/* keep */ @keyframes literal { }"}
    .tail::after{content:">";position:absolute;right:6px;top:0}
    .hint{color:#334455}
    .hint::placeholder{color:#123456;opacity:0.6}
    :where(#hint)::placeholder{color:red}
    :is(.hint,.unused)::placeholder{opacity:0.8}
    .hint:focus::placeholder{color:#654321}
    @media (max-width:500px){#item::before{content:"Narrow"}}
`;
document.head.appendChild(sheet);
const panel=document.createElement("div"); panel.id="panel"; panel.className="panel";
const item=document.createElement("button"); item.id="item"; item.className="item"; item.setAttribute("data-label","Ready");
const tail=document.createElement("span"); tail.id="tail"; tail.className="tail"; tail.textContent="Tail";
panel.append(item,tail); document.body.appendChild(panel);
const hint=document.createElement("input"); hint.id="hint"; hint.className="hint";
hint.setAttribute("placeholder","Type"); document.body.appendChild(hint);
const note=document.createElement("textarea"); note.id="note"; note.className="hint";
note.setAttribute("placeholder","Notes"); document.body.appendChild(note);
globalThis.close();
export {};
