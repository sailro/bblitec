import { type ApiSnapshot } from "./api-surface.js";
import { type ApiUsage } from "./api-usage.js";
import { assessApiCases } from "./api-evidence.js";
import { type ApiBinding } from "./api-bindings.js";

export function apiCoverageReport(
    snapshot: ApiSnapshot,
    usage: ApiUsage,
    cases: ReturnType<typeof assessApiCases>,
    filter = "",
    bindings: readonly ApiBinding[] = [],
    referencedOnly = false,
) {
    const uses = new Map<string, ApiUsage["uses"]>();
    for (const use of usage.uses) {
        const sites = uses.get(use.id) ?? [];
        sites.push(use);
        uses.set(use.id, sites);
    }
    const byTarget = new Map<string, typeof cases>();
    const byOwner = new Map<string, ApiBinding[]>();
    for (const binding of bindings)
        byOwner.set(binding.owner, [
            ...(byOwner.get(binding.owner) ?? []),
            binding,
        ]);
    for (const entry of cases)
        for (const target of entry.targets) {
            const entries = byTarget.get(target.id) ?? [];
            entries.push(entry);
            byTarget.set(target.id, entries);
        }
    const rows = snapshot.items
        .filter(
            (item) =>
                (!filter ||
                    item.id.toLowerCase().includes(filter.toLowerCase())) &&
                (!referencedOnly || uses.has(item.id)),
        )
        .map((item) => {
            const evidence = byTarget.get(item.id) ?? [];
            const sites = uses.get(item.id) ?? [];
            const passing = evidence.filter(
                (entry) => entry.status === "passed",
            );
            const refusal = passing.some((entry) => entry.level === "refusal");
            const supported = passing.some(
                (entry) => entry.level !== "refusal",
            );
            const status =
                refusal && supported
                    ? "partial"
                    : passing.some((entry) => entry.level === "parity")
                      ? "parity-tested"
                      : passing.some((entry) => entry.level === "native")
                        ? "native-tested"
                        : passing.some((entry) => entry.level === "generation")
                          ? "generation-tested"
                          : refusal
                            ? "known-refusal"
                            : sites.length
                              ? "observed"
                              : "unassessed";
            return {
                ...item,
                status,
                supported,
                sites,
                bindings:
                    item.kind === "function"
                        ? (byOwner.get(item.owner) ?? [])
                        : [],
                cases: evidence.map((entry) => entry.id),
            };
        });
    const counts = Object.fromEntries(
        [
            "parity-tested",
            "native-tested",
            "generation-tested",
            "partial",
            "known-refusal",
            "observed",
            "unassessed",
        ].map((status) => [
            status,
            rows.filter((row) => row.status === status).length,
        ]),
    );
    const groups = {
        callables: ["function", "method", "constructor", "construct"],
        fields: ["property", "get", "set", "index"],
        constants: ["variable", "enum-member"],
        callbacks: ["call"],
    };
    const surfaceKinds = Object.values(groups).flat();
    const metric = (
        kinds: readonly string[],
        weight: (row: (typeof rows)[number]) => number = () => 1,
    ) => {
        const entries = rows.filter((row) => kinds.includes(row.kind));
        const sum = (selected: typeof entries): number =>
            selected.reduce((count, row) => count + weight(row), 0);
        const covered = sum(entries.filter((row) => row.supported));
        const total = sum(entries);
        return { covered, total, percent: total ? (100 * covered) / total : 0 };
    };
    const metrics = {
        surface: metric(surfaceKinds),
        sites: metric(surfaceKinds, (row) => row.sites.length),
        ...Object.fromEntries(
            Object.entries(groups).map(([name, kinds]) => [
                name,
                metric(kinds),
            ]),
        ),
    };
    const exercisedOwners = new Set(
        rows
            .filter((row) => row.kind === "function" && row.supported)
            .map((row) => row.owner),
    );
    // A filter or a project scopes the adapter census to the functions its rows own.
    const selectedBindings = bindings.filter(
        (binding) =>
            (!filter && !referencedOnly) ||
            rows.some((row) => row.owner === binding.owner),
    );
    const unclassified = selectedBindings.filter(
        (binding) =>
            binding.status === "no-route-observed" &&
            !exercisedOwners.has(binding.owner),
    );
    const present = selectedBindings.filter(
        (binding) =>
            binding.status === "route-found" ||
            exercisedOwners.has(binding.owner),
    ).length;
    const exercised = selectedBindings.filter((binding) =>
        exercisedOwners.has(binding.owner),
    ).length;
    const adapters = {
        scope: "Exported function entry adapters: the compiler's engine operations, or passing source forms. An operation can refuse overloads.",
        total: selectedBindings.length,
        routed: present,
        exercised,
        unclassified: unclassified.length,
        routedPercent: selectedBindings.length
            ? (100 * present) / selectedBindings.length
            : 0,
        exercisedPercent: selectedBindings.length
            ? (100 * exercised) / selectedBindings.length
            : 0,
    };
    // A project's readiness is its restricted metrics plus what no evidence can supply.
    const readiness = referencedOnly
        ? {
              scope: "The declarations one entry references, scanned against this repository's pin and credited by its collected receipts. Supported means compile or scoped native/parity evidence, not proof for the project's own forms; a use site inside a dead branch still counts.",
              evidence: cases.every((entry) => entry.status === "passed")
                  ? ("current" as const)
                  : ("stale" as const),
              unrouted: unclassified.map((binding) => binding.name).sort(),
              pinGap: usage.unresolved,
          }
        : undefined;
    return {
        schemaVersion: 2,
        pin: snapshot.pin,
        scope: "Implementation and validation are separate. Pinned source translation supplies Babylon behavior; entry and member adapters connect supported forms to native/PAL storage and services. Exercise percentages are validation coverage, not the amount of PAL implementation completed.",
        adapters,
        metrics,
        counts,
        total: rows.length,
        exports: snapshot.exports,
        cases,
        usage: { ...usage, uses: undefined },
        rows,
        readiness,
    };
}

export function apiReportHtml(
    report: ReturnType<typeof apiCoverageReport>,
): string {
    // The page reads rows, cases and summaries; the export table and file digests are provenance for report.json.
    const data = JSON.stringify({
        ...report,
        exports: undefined,
        usage: { ...report.usage, files: undefined },
    }).replaceAll("<", "\\u003c");
    return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Babylon Lite API coverage</title>
<style>
body{font:15px system-ui;margin:40px auto;max-width:1450px;padding:0 24px;color:#182a32;background:#f6f8f9}
h1{letter-spacing:-1px}p{max-width:1000px;line-height:1.6}.counts{display:flex;gap:12px;flex-wrap:wrap}
.counts span{background:white;padding:12px 18px;border:1px solid #d3dde2;border-radius:6px}
input,select,button{font:inherit;padding:10px;border:1px solid #aabcc5;border-radius:4px;background:white}
input{min-width:350px}nav{display:flex;gap:12px;margin:24px 0;flex-wrap:wrap}
table{border-collapse:collapse;width:100%;background:white;table-layout:fixed}td,th{padding:12px;border-bottom:1px solid #dce3e7;text-align:left;vertical-align:top;overflow-wrap:anywhere}
th{background:#e7eef1}code,pre{font:12px ui-monospace,monospace;overflow-wrap:anywhere;white-space:pre-wrap}
summary{cursor:pointer}small{color:#476170}details p{margin:8px 0}.tag{white-space:nowrap}button{cursor:pointer}
</style>
<h1>Babylon Lite API integration</h1><p id="pin"></p>
<p>Pinned source translation supplies Babylon behavior. Adapters connect public calls and fields to native
storage and PAL services. The report tracks implementation routes separately from validation coverage.
An existing routing hook can still refuse overloads; source translation can still require adapter bindings.</p>
<h2>Entry adapters and source translation</h2><p id="implementation"></p>
<h2>Declarations exercised by tests and scenes</h2>
<p>These percentages measure exercised forms. They do not measure completed PAL work. Type containers are excluded.</p>
<div class="counts" id="metrics"></div>
<div class="counts" id="counts"></div>
<nav><input id="query" type="search" placeholder="Search API, type, declaration, or source file" aria-label="Search API">
<select id="status" aria-label="Coverage status"><option value="">All statuses</option></select>
<button id="previous">Previous</button><button id="next">Next</button><span id="page"></span></nav>
<p id="evidence"></p><table><thead><tr><th>API / declaration</th><th>Implementation and evidence</th><th>Source references</th></tr></thead><tbody id="rows"></tbody></table>
<script type="application/json" id="data">${data}</script>
<script>
const data=JSON.parse(document.getElementById('data').textContent);
const search=data.rows.map(row=>({row,text:(row.id+' '+row.declaration+' '+row.bindings.map(b=>b.status).join(' ')+' '+row.sites.map(s=>s.file).join(' ')).toLowerCase()}));
const cases=new Map(data.cases.map(c=>[c.id,c]));
const el=id=>document.getElementById(id), make=(tag,text)=>{const n=document.createElement(tag);n.textContent=text;return n};
el('pin').textContent=data.pin.package+' '+data.pin.version+' · '+data.pin.sourceVersion;
el('implementation').textContent=data.adapters.routed+'/'+data.adapters.total+' exported function names have identified routing hooks ('+data.adapters.routedPercent.toFixed(2)+'%); '+data.adapters.exercised+' have passing source-form evidence; '+data.adapters.unclassified+' need classification. Method and field adapters remain visible by declaration; there is no combined PAL completion percentage.';
if(data.readiness){const r=data.readiness;el('implementation').insertAdjacentElement('afterend',make('p','Project readiness ('+r.evidence+' evidence): '+data.metrics.sites.covered+'/'+data.metrics.sites.total+' use sites ('+data.metrics.sites.percent.toFixed(2)+'%) and '+data.metrics.surface.covered+'/'+data.metrics.surface.total+' referenced declarations are supported; unrouted functions: '+(r.unrouted.join(', ')||'none')+'; pin gap: '+(r.pinGap.join(', ')||'none')+'. '+r.scope))}
for(const [name,m] of Object.entries(data.metrics))el('metrics').append(make('span',name+': '+m.percent.toFixed(2)+'% ('+m.covered+'/'+m.total+')'));
for(const [status,count] of Object.entries(data.counts)){el('counts').append(make('span',status+': '+count));const o=make('option',status);o.value=status;el('status').append(o)}
el('evidence').textContent=data.cases.filter(c=>c.status==='passed').length+'/'+data.cases.length+' scoped semantic cases passed with current inputs. '+data.usage.diagnostics.length+' TypeScript diagnostics in the discovery scan (includes negative fixtures).';
let page=0;const size=100;
function render(){const q=el('query').value.toLowerCase(), status=el('status').value;
const rows=search.filter(entry=>(!status||entry.row.status===status)&&(!q||entry.text.includes(q))).map(entry=>entry.row);
page=Math.max(0,Math.min(page,Math.ceil(rows.length/size)-1));el('rows').replaceChildren();
el('page').textContent=rows.length+' entries · page '+(page+1)+' / '+Math.max(1,Math.ceil(rows.length/size));
for(const row of rows.slice(page*size,(page+1)*size)){const tr=make('tr',''), api=make('td',''), evidence=make('td',''), sites=make('td','');
const details=make('details','');details.append(make('summary',row.id),make('pre',row.declaration));api.append(details);
for(const binding of row.bindings)evidence.append(make('p',binding.name+' '+binding.status));
evidence.append(make('strong',row.status));for(const id of row.cases){const c=cases.get(id);const d=make('details','');d.append(make('summary',c.id+' · '+c.level+' · '+c.status),make('p',c.scope),make('p','Limits: '+c.limitations),make('code',c.test.file+' — '+c.test.name));evidence.append(d)}
sites.append(make('small',row.sites.length+' references'));for(const s of row.sites.slice(0,12)){const d=make('details','');d.append(make('summary',s.file+':'+s.line+' · '+s.operation),make('code',s.shape));sites.append(d)}
if(row.sites.length>12)sites.append(make('p','All locations are in report.json.'));tr.append(api,evidence,sites);el('rows').append(tr)}}
el('query').oninput=el('status').onchange=()=>{page=0;render()};el('previous').onclick=()=>{page--;render()};el('next').onclick=()=>{page++;render()};render();
</script></html>`;
}
